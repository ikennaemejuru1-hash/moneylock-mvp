import { z } from 'zod';
import { AppError } from '../lib/errors.js';

const cursorSchema = z.tuple([
  z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/),
  z.uuid(),
]);

/** Opaque keyset cursor over (updatedAt, id). */
export function encodeCursor(updatedAt: string, id: string): string {
  return Buffer.from(JSON.stringify([updatedAt, id])).toString('base64url');
}

export function decodeCursor(raw: string): { updatedAt: string; id: string } {
  const invalid = () =>
    new AppError(422, 'VALIDATION_FAILED', 'Some fields are invalid.', {
      cursor: ['Invalid cursor'],
    });
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString()));
    if (!parsed.success) throw invalid();
    return { updatedAt: parsed.data[0], id: parsed.data[1] };
  } catch {
    throw invalid();
  }
}
