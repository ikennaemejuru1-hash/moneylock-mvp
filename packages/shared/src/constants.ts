export const APP_NAME = 'MoneyLock';

/** The MVP supports Nigerian Naira only. All amounts are stored and transmitted as integer kobo. */
export const CURRENCY = 'NGN' as const;
export type Currency = typeof CURRENCY;
export const KOBO_PER_NAIRA = 100;

export const API_BASE_PATH = '/api/v1';
export const API_SERVICE_NAME = 'moneylock-api';

/**
 * Shown wherever payment status appears. MoneyLock does not process, hold or transfer
 * real money and is not a licensed escrow service.
 */
export const SIMULATION_NOTICE =
  'Payments on MoneyLock are simulated. No real money is charged, held or transferred.';

export const PRODUCT_DISCLAIMER =
  'MoneyLock is an escrow-style transaction-protection workflow. It is not a licensed escrow service and does not hold customer funds.';

/** Delivery handover code (design section 6). */
export const OTP_LENGTH = 6;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_TTL_DAYS = 7;
