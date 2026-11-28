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

/** Evidence uploads (Req 13). Types and sizes are checked before a URL is issued and again after upload. */
export const EVIDENCE_MIME_TYPES = {
  'image/jpeg': { ext: 'jpg', kind: 'image' },
  'image/png': { ext: 'png', kind: 'image' },
  'image/webp': { ext: 'webp', kind: 'image' },
  'image/heic': { ext: 'heic', kind: 'image' },
  'video/mp4': { ext: 'mp4', kind: 'video' },
  'video/quicktime': { ext: 'mov', kind: 'video' },
  'video/webm': { ext: 'webm', kind: 'video' },
} as const;
export type EvidenceMimeType = keyof typeof EVIDENCE_MIME_TYPES;
export const EVIDENCE_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const EVIDENCE_MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const EVIDENCE_MAX_FILES_PER_INSPECTION = 10;
export const EVIDENCE_VIEW_URL_SECONDS = 300;
