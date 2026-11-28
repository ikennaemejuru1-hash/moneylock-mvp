import {
  EVIDENCE_MAX_IMAGE_BYTES,
  EVIDENCE_MAX_VIDEO_BYTES,
  EVIDENCE_MIME_TYPES,
  type EvidenceMimeType,
} from '@moneylock/shared';

export const INSPECTION_QUESTION = 'Is the product you received exactly what you ordered?';
export const OPTION_YES = 'Yes, product received as expected.';
export const OPTION_NO = "No, there's a problem.";
export const ACCEPTANCE_TEXT =
  'I confirm I received the product as described and I agree to release the simulated payment to the seller.';

/** Checks a chosen file against the same limits the API enforces, for a friendlier message. */
export function checkEvidenceFile(file: { type: string; size: number }): string | null {
  const info = EVIDENCE_MIME_TYPES[file.type as EvidenceMimeType] as
    { kind: 'image' | 'video' } | undefined;
  if (!info) return 'Use a JPEG, PNG, WebP or HEIC photo, or an MP4, MOV or WebM video.';
  if (file.size < 1) return 'That file is empty.';
  if (info.kind === 'image' && file.size > EVIDENCE_MAX_IMAGE_BYTES) {
    return 'Photos must be 10 MB or smaller.';
  }
  if (info.kind === 'video' && file.size > EVIDENCE_MAX_VIDEO_BYTES) {
    return 'Videos must be 50 MB or smaller.';
  }
  return null;
}
