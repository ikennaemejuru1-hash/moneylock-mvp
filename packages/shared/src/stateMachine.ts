/**
 * Transaction state machine (design section 4.1). The database functions are authoritative;
 * this table mirrors them so the UI can decide which actions to show. A test runs every
 * combination against both (apps/api/test/stateMachineAgreement.test.ts).
 */

export const PARTY_ROLES = ['BUYER', 'SELLER'] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];

export const TXN_STATUSES = [
  'PENDING_ACCEPTANCE',
  'ACCEPTED',
  'PAYMENT_SECURED',
  'DISPATCHED',
  'DELIVERED',
  'DISPUTED',
  'COMPLETED',
  'REFUNDED',
  'CANCELLED',
] as const;
export type TxnStatus = (typeof TXN_STATUSES)[number];

export const TERMINAL_STATUSES: readonly TxnStatus[] = ['COMPLETED', 'REFUNDED', 'CANCELLED'];

export const TXN_ACTIONS = [
  'ACCEPT',
  'DECLINE',
  'CANCEL',
  'PAY_SUCCESS',
  'PAY_FAILURE',
  'DISPATCH',
  'VERIFY_OTP',
  'REISSUE_OTP',
] as const;
export type TxnAction = (typeof TXN_ACTIONS)[number];

/**
 * Who is acting. `role` is the party role they hold on the transaction, or null if they are not
 * (yet) a party. For ACCEPT and DECLINE the actor is the prospective counterparty.
 */
export interface Actor {
  role: PartyRole | null;
  isCreator: boolean;
}

export interface TransitionResult {
  ok: boolean;
  /** Status after the action. Equal to the current status for actions that do not move it. */
  next: TxnStatus;
}

const DENIED = (status: TxnStatus): TransitionResult => ({ ok: false, next: status });

/** Pure transition function: (status, action, actor) to the next status. */
export function transition(status: TxnStatus, action: TxnAction, actor: Actor): TransitionResult {
  const ok = (next: TxnStatus): TransitionResult => ({ ok: true, next });
  switch (action) {
    case 'ACCEPT':
      return status === 'PENDING_ACCEPTANCE' && !actor.isCreator && actor.role === null
        ? ok('ACCEPTED')
        : DENIED(status);
    case 'DECLINE':
      return status === 'PENDING_ACCEPTANCE' && !actor.isCreator && actor.role === null
        ? ok(status)
        : DENIED(status);
    case 'CANCEL':
      if (status === 'PENDING_ACCEPTANCE')
        return actor.isCreator ? ok('CANCELLED') : DENIED(status);
      if (status === 'ACCEPTED') return actor.role !== null ? ok('CANCELLED') : DENIED(status);
      return DENIED(status);
    case 'PAY_SUCCESS':
      return status === 'ACCEPTED' && actor.role === 'BUYER'
        ? ok('PAYMENT_SECURED')
        : DENIED(status);
    case 'PAY_FAILURE':
      return status === 'ACCEPTED' && actor.role === 'BUYER' ? ok('ACCEPTED') : DENIED(status);
    case 'DISPATCH':
      return status === 'PAYMENT_SECURED' && actor.role === 'SELLER'
        ? ok('DISPATCHED')
        : DENIED(status);
    case 'VERIFY_OTP':
      // Confirms physical delivery only. Nothing after DELIVERED happens here (Req 8.5).
      return status === 'DISPATCHED' && actor.role === 'SELLER' ? ok('DELIVERED') : DENIED(status);
    case 'REISSUE_OTP':
      return status === 'DISPATCHED' && actor.role === 'BUYER' ? ok(status) : DENIED(status);
  }
}

export function allowedActions(status: TxnStatus, actor: Actor): TxnAction[] {
  return TXN_ACTIONS.filter((a) => transition(status, a, actor).ok);
}

export interface NextAction {
  key: 'PAY' | 'DISPATCH' | 'ENTER_CODE' | 'SHARE_CODE';
  /** Short label for dashboard highlights. */
  label: string;
}

/** The single thing a party needs to do next, if anything. Drives dashboard highlights. */
export function nextActionFor(status: TxnStatus, role: PartyRole): NextAction | null {
  if (status === 'ACCEPTED' && role === 'BUYER') return { key: 'PAY', label: 'Pay now' };
  if (status === 'PAYMENT_SECURED' && role === 'SELLER') {
    return { key: 'DISPATCH', label: 'Mark dispatched' };
  }
  if (status === 'DISPATCHED' && role === 'SELLER') {
    return { key: 'ENTER_CODE', label: 'Enter delivery code' };
  }
  if (status === 'DISPATCHED' && role === 'BUYER') {
    return { key: 'SHARE_CODE', label: 'Share your delivery code' };
  }
  return null;
}

export const STEPPER_STEPS = [
  'Agreed',
  'Paid',
  'Dispatched',
  'Delivered',
  'Inspected',
  'Completed',
] as const;

/** Number of completed stepper steps for a status (0 to 6). */
export function stepsCompleted(status: TxnStatus): number {
  switch (status) {
    case 'PENDING_ACCEPTANCE':
    case 'CANCELLED':
      return 0;
    case 'ACCEPTED':
      return 1;
    case 'PAYMENT_SECURED':
      return 2;
    case 'DISPATCHED':
      return 3;
    case 'DELIVERED':
    case 'DISPUTED':
      return 4;
    case 'COMPLETED':
    case 'REFUNDED':
      return 6;
  }
}

export const STATUS_LABELS: Record<TxnStatus, string> = {
  PENDING_ACCEPTANCE: 'Awaiting acceptance',
  ACCEPTED: 'Accepted, awaiting payment',
  PAYMENT_SECURED: 'Payment secured (simulated)',
  DISPATCHED: 'Dispatched',
  DELIVERED: 'Delivered',
  DISPUTED: 'Disputed',
  COMPLETED: 'Completed',
  REFUNDED: 'Refunded (simulated)',
  CANCELLED: 'Cancelled',
};
