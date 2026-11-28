import { useRef } from 'react';

/**
 * One Idempotency-Key per user intent. Keep using the same key while a request is being retried
 * (network error or failure); call `renew()` after it succeeded so the next action gets a new key.
 */
export function useIdempotencyKey(): { key: () => string; renew: () => void } {
  const ref = useRef<string | null>(null);
  return {
    key: () => (ref.current ??= crypto.randomUUID()),
    renew: () => {
      ref.current = null;
    },
  };
}
