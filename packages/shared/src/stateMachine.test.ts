import { describe, expect, it } from 'vitest';
import {
  DISPUTE_STATUSES,
  canChangeDisputeStatus,
  canRaiseDispute,
  canResolveDispute,
  isDisputeActive,
  resolutionEffect,
  PARTY_ROLES,
  TERMINAL_STATUSES,
  TXN_ACTIONS,
  TXN_STATUSES,
  allowedActions,
  nextActionFor,
  stepsCompleted,
  INSPECTION_RESULTS,
  transition,
  type Actor,
  type PartyRole,
  type TxnAction,
  type TxnStatus,
} from './stateMachine.js';

const ACTORS: Actor[] = [
  { role: null, isCreator: false },
  { role: null, isCreator: true },
  ...PARTY_ROLES.flatMap((role) => [
    { role, isCreator: true },
    { role, isCreator: false },
  ]),
];

/** The complete list of allowed (status, action, actor) combinations. Everything else is denied. */
function expected(status: TxnStatus, action: TxnAction, a: Actor): TxnStatus | null {
  if (status === 'PENDING_ACCEPTANCE') {
    if ((action === 'ACCEPT' || action === 'DECLINE') && !a.isCreator && a.role === null) {
      return action === 'ACCEPT' ? 'ACCEPTED' : status;
    }
    if (action === 'CANCEL' && a.isCreator) return 'CANCELLED';
  }
  if (status === 'ACCEPTED') {
    if (action === 'CANCEL' && a.role !== null) return 'CANCELLED';
    if (action === 'PAY_SUCCESS' && a.role === 'BUYER') return 'PAYMENT_SECURED';
    if (action === 'PAY_FAILURE' && a.role === 'BUYER') return 'ACCEPTED';
  }
  if (status === 'PAYMENT_SECURED' && action === 'DISPATCH' && a.role === 'SELLER') {
    return 'DISPATCHED';
  }
  if (status === 'DISPATCHED') {
    if (action === 'VERIFY_OTP' && a.role === 'SELLER') return 'DELIVERED';
    if (action === 'REISSUE_OTP' && a.role === 'BUYER') return 'DISPATCHED';
  }
  if (status === 'DELIVERED' && action === 'RECORD_INSPECTION' && a.role === 'BUYER') {
    return 'DELIVERED';
  }
  // FINAL_ACCEPT needs an inspection result in the context: see the dedicated tests below.
  return null;
}

describe('transition (exhaustive)', () => {
  for (const status of TXN_STATUSES) {
    for (const action of TXN_ACTIONS) {
      for (const actor of ACTORS) {
        const name = `${status} + ${action} as ${JSON.stringify(actor)}`;
        it(name, () => {
          const want = expected(status, action, actor);
          const got = transition(status, action, actor);
          expect(got.ok).toBe(want !== null);
          expect(got.next).toBe(want ?? status);
        });
      }
    }
  }

  it('terminal statuses allow no actions for anyone', () => {
    for (const status of TERMINAL_STATUSES) {
      for (const actor of ACTORS) expect(allowedActions(status, actor)).toEqual([]);
    }
  });

  it('there is no path to DISPATCHED before payment', () => {
    for (const status of TXN_STATUSES.filter((s) => s !== 'PAYMENT_SECURED')) {
      for (const actor of ACTORS) expect(transition(status, 'DISPATCH', actor).ok).toBe(false);
    }
  });

  it('OTP verification only ever reaches DELIVERED, never COMPLETED', () => {
    for (const status of TXN_STATUSES) {
      for (const actor of ACTORS) {
        const r = transition(status, 'VERIFY_OTP', actor);
        if (r.ok) expect(r.next).toBe('DELIVERED');
      }
    }
  });

  it('final acceptance: only DELIVERED + buyer + AS_EXPECTED reaches COMPLETED', () => {
    for (const status of TXN_STATUSES) {
      for (const actor of ACTORS) {
        for (const inspection of [null, undefined, ...INSPECTION_RESULTS]) {
          const r = transition(status, 'FINAL_ACCEPT', actor, { inspection });
          const want =
            status === 'DELIVERED' && actor.role === 'BUYER' && inspection === 'AS_EXPECTED';
          expect(r.ok, `${status} ${JSON.stringify(actor)} ${String(inspection)}`).toBe(want);
          expect(r.next).toBe(want ? 'COMPLETED' : status);
        }
      }
    }
  });

  it('COMPLETED is reachable only through FINAL_ACCEPT', () => {
    for (const status of TXN_STATUSES.filter((st) => st !== 'COMPLETED')) {
      for (const action of TXN_ACTIONS.filter((a) => a !== 'FINAL_ACCEPT')) {
        for (const actor of ACTORS) {
          for (const inspection of [null, ...INSPECTION_RESULTS]) {
            expect(transition(status, action, actor, { inspection }).next).not.toBe('COMPLETED');
          }
        }
      }
    }
  });

  it('a failed payment never leaves ACCEPTED', () => {
    expect(transition('ACCEPTED', 'PAY_FAILURE', { role: 'BUYER', isCreator: false }).next).toBe(
      'ACCEPTED',
    );
  });
});

describe('nextActionFor', () => {
  it('highlights payment, dispatch and the delivery code step only', () => {
    const roles: PartyRole[] = ['BUYER', 'SELLER'];
    for (const status of TXN_STATUSES) {
      for (const role of roles) {
        const action = nextActionFor(status, role);
        if (status === 'ACCEPTED' && role === 'BUYER') expect(action?.label).toBe('Pay now');
        else if (status === 'DELIVERED' && role === 'BUYER') {
          expect(action?.label).toBe('Inspect the product');
          expect(nextActionFor(status, role, 'AS_EXPECTED')?.label).toBe('Give final acceptance');
          expect(nextActionFor(status, role, 'PROBLEM_REPORTED')?.label).toBe(
            'Inspect the product',
          );
        } else if (status === 'PAYMENT_SECURED' && role === 'SELLER') {
          expect(action?.label).toBe('Mark dispatched');
        } else if (status === 'DISPATCHED' && role === 'SELLER') {
          expect(action?.label).toBe('Enter delivery code');
        } else if (status === 'DISPATCHED' && role === 'BUYER') {
          expect(action?.label).toBe('Share your delivery code');
        } else expect(action).toBeNull();
      }
    }
  });
});

describe('stepsCompleted', () => {
  it('counts the inspection step once the buyer has answered', () => {
    expect(stepsCompleted('DELIVERED')).toBe(4);
    expect(stepsCompleted('DELIVERED', true)).toBe(5);
    expect(stepsCompleted('COMPLETED')).toBe(6);
  });

  it('is within 0..6 and never decreases along the happy path', () => {
    const path: TxnStatus[] = [
      'PENDING_ACCEPTANCE',
      'ACCEPTED',
      'PAYMENT_SECURED',
      'DISPATCHED',
      'DELIVERED',
      'COMPLETED',
    ];
    const values = path.map((s) => stepsCompleted(s));
    expect(values).toEqual([...values].sort((a, b) => a - b));
    for (const s of TXN_STATUSES) {
      expect(stepsCompleted(s)).toBeGreaterThanOrEqual(0);
      expect(stepsCompleted(s)).toBeLessThanOrEqual(6);
    }
  });
});

describe('dispute rules', () => {
  const STATUSES = TXN_STATUSES;

  it('lets the buyer raise from PAYMENT_SECURED, DISPATCHED, DELIVERED and the seller from DISPATCHED, DELIVERED', () => {
    for (const status of STATUSES) {
      expect(canRaiseDispute(status, 'BUYER')).toBe(
        ['PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED'].includes(status),
      );
      expect(canRaiseDispute(status, 'SELLER')).toBe(['DISPATCHED', 'DELIVERED'].includes(status));
      expect(canRaiseDispute(status, null)).toBe(false);
    }
  });

  it('never allows ordinary workflow actions while DISPUTED', () => {
    for (const action of TXN_ACTIONS) {
      for (const actor of ACTORS) {
        expect(
          transition('DISPUTED', action, actor, { inspection: 'AS_EXPECTED' }).ok,
          `${action} ${JSON.stringify(actor)}`,
        ).toBe(false);
      }
    }
  });

  it('only moves OPEN to UNDER_REVIEW and between UNDER_REVIEW and AWAITING_INFORMATION', () => {
    const allowed = new Set([
      'OPEN>UNDER_REVIEW',
      'UNDER_REVIEW>AWAITING_INFORMATION',
      'AWAITING_INFORMATION>UNDER_REVIEW',
    ]);
    for (const from of DISPUTE_STATUSES) {
      for (const to of DISPUTE_STATUSES) {
        expect(canChangeDisputeStatus(from, to), `${from} to ${to}`).toBe(
          allowed.has(`${from}>${to}`),
        );
      }
    }
  });

  it('RESOLVED is terminal and resolving works from every other status', () => {
    for (const s of DISPUTE_STATUSES) {
      expect(canResolveDispute(s)).toBe(s !== 'RESOLVED');
      expect(isDisputeActive(s)).toBe(s !== 'RESOLVED');
    }
  });

  it('maps each outcome to its transaction and payment effect', () => {
    expect(resolutionEffect('RELEASE_TO_SELLER', 'DISPATCHED')).toEqual({
      status: 'COMPLETED',
      payment: 'RELEASED',
    });
    expect(resolutionEffect('REFUND_TO_BUYER', 'DELIVERED')).toEqual({
      status: 'REFUNDED',
      payment: 'REFUNDED',
    });
    for (const pre of ['PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED'] as const) {
      expect(resolutionEffect('RESUME_TRANSACTION', pre)).toEqual({
        status: pre,
        payment: 'UNCHANGED',
      });
    }
  });
});
