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
  'RECORD_INSPECTION',
  'FINAL_ACCEPT',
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

export const INSPECTION_RESULTS = ['AS_EXPECTED', 'PROBLEM_REPORTED'] as const;
export type InspectionResult = (typeof INSPECTION_RESULTS)[number];

/** Facts beyond status and actor that some actions depend on. */
export interface TransitionContext {
  /** The latest inspection result. FINAL_ACCEPT needs AS_EXPECTED. */
  inspection?: InspectionResult | null | undefined;
}

export interface TransitionResult {
  ok: boolean;
  /** Status after the action. Equal to the current status for actions that do not move it. */
  next: TxnStatus;
}

const DENIED = (status: TxnStatus): TransitionResult => ({ ok: false, next: status });

/** Pure transition function: (status, action, actor) to the next status. */
export function transition(
  status: TxnStatus,
  action: TxnAction,
  actor: Actor,
  context: TransitionContext = {},
): TransitionResult {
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
    case 'RECORD_INSPECTION':
      // An action inside DELIVERED, not a status (design 4.1).
      return status === 'DELIVERED' && actor.role === 'BUYER' ? ok(status) : DENIED(status);
    case 'FINAL_ACCEPT':
      // The only way to COMPLETED from DELIVERED: buyer, with an AS_EXPECTED inspection.
      return status === 'DELIVERED' &&
        actor.role === 'BUYER' &&
        context.inspection === 'AS_EXPECTED'
        ? ok('COMPLETED')
        : DENIED(status);
  }
}

export function allowedActions(
  status: TxnStatus,
  actor: Actor,
  context: TransitionContext = {},
): TxnAction[] {
  return TXN_ACTIONS.filter((a) => transition(status, a, actor, context).ok);
}

export interface NextAction {
  key: 'PAY' | 'DISPATCH' | 'ENTER_CODE' | 'SHARE_CODE' | 'INSPECT' | 'ACCEPT_FINAL';
  /** Short label for dashboard highlights. */
  label: string;
}

/** The single thing a party needs to do next, if anything. Drives dashboard highlights. */
export function nextActionFor(
  status: TxnStatus,
  role: PartyRole,
  inspection: InspectionResult | null = null,
): NextAction | null {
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
  if (status === 'DELIVERED' && role === 'BUYER') {
    return inspection === 'AS_EXPECTED'
      ? { key: 'ACCEPT_FINAL', label: 'Give final acceptance' }
      : { key: 'INSPECT', label: 'Inspect the product' };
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

/**
 * Number of completed stepper steps for a status (0 to 6). `inspected` is true once the buyer
 * has answered the inspection question while DELIVERED.
 */
export function stepsCompleted(status: TxnStatus, inspected = false): number {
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
      return inspected ? 5 : 4;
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

/* Disputes (design 4.1 and 4.3). */

export const DISPUTE_CATEGORIES = [
  'NOT_RECEIVED',
  'NOT_AS_DESCRIBED',
  'DAMAGED',
  'WRONG_ITEM',
  'INCOMPLETE',
  'OTHER',
] as const;
export type DisputeCategory = (typeof DISPUTE_CATEGORIES)[number];

export const DISPUTE_CATEGORY_LABELS: Record<DisputeCategory, string> = {
  NOT_RECEIVED: 'I have not received the item',
  NOT_AS_DESCRIBED: 'Not as described',
  DAMAGED: 'Damaged',
  WRONG_ITEM: 'Wrong item',
  INCOMPLETE: 'Incomplete order',
  OTHER: 'Something else',
};

export const DISPUTE_STATUSES = [
  'OPEN',
  'UNDER_REVIEW',
  'AWAITING_INFORMATION',
  'RESOLVED',
] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const DISPUTE_STATUS_LABELS: Record<DisputeStatus, string> = {
  OPEN: 'Open',
  UNDER_REVIEW: 'Under review',
  AWAITING_INFORMATION: 'Awaiting information',
  RESOLVED: 'Resolved',
};

export const DISPUTE_OUTCOMES = [
  'RELEASE_TO_SELLER',
  'REFUND_TO_BUYER',
  'RESUME_TRANSACTION',
] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

export const DISPUTE_OUTCOME_LABELS: Record<DisputeOutcome, string> = {
  RELEASE_TO_SELLER: 'Release the simulated payment to the seller',
  REFUND_TO_BUYER: 'Refund the simulated payment to the buyer',
  RESUME_TRANSACTION: 'Resume the transaction',
};

/** Statuses in which each party may raise a dispute (design section 3). */
export const DISPUTE_RAISE_STATUSES: Record<PartyRole, readonly TxnStatus[]> = {
  BUYER: ['PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED'],
  SELLER: ['DISPATCHED', 'DELIVERED'],
};

export function canRaiseDispute(status: TxnStatus, role: PartyRole | null): boolean {
  return role !== null && DISPUTE_RAISE_STATUSES[role].includes(status);
}

/** A dispute that still blocks the transaction. Only RESOLVED is terminal. */
export function isDisputeActive(status: DisputeStatus): boolean {
  return status !== 'RESOLVED';
}

/**
 * Status changes an admin may make with the status endpoint. RESOLVED is reached only through
 * the resolve action, which needs an outcome and a summary.
 */
const DISPUTE_STATUS_MOVES: Record<DisputeStatus, readonly DisputeStatus[]> = {
  OPEN: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['AWAITING_INFORMATION'],
  AWAITING_INFORMATION: ['UNDER_REVIEW'],
  RESOLVED: [],
};

export function canChangeDisputeStatus(from: DisputeStatus, to: DisputeStatus): boolean {
  return DISPUTE_STATUS_MOVES[from].includes(to);
}

/** Resolving is possible from every non-resolved status. */
export function canResolveDispute(status: DisputeStatus): boolean {
  return isDisputeActive(status);
}

export type PaymentEffect = 'RELEASED' | 'REFUNDED' | 'UNCHANGED';

/**
 * What resolving does to the transaction and the simulated payment. `preDisputeStatus` is the
 * status the transaction had when the dispute was raised.
 */
export function resolutionEffect(
  outcome: DisputeOutcome,
  preDisputeStatus: TxnStatus,
): { status: TxnStatus; payment: PaymentEffect } {
  switch (outcome) {
    case 'RELEASE_TO_SELLER':
      return { status: 'COMPLETED', payment: 'RELEASED' };
    case 'REFUND_TO_BUYER':
      return { status: 'REFUNDED', payment: 'REFUNDED' };
    case 'RESUME_TRANSACTION':
      return { status: preDisputeStatus, payment: 'UNCHANGED' };
  }
}
