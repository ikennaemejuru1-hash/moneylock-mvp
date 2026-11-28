import { APP_NAME } from '@moneylock/shared';
import { Link } from 'react-router';

export function Logo() {
  return (
    <Link
      to="/"
      className="inline-flex items-center gap-2 rounded-lg font-display text-lg font-bold text-ink-950"
    >
      <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8">
        <rect width="32" height="32" rx="8" fill="#0b1220" />
        <path
          d="M11 14v-3a5 5 0 0 1 10 0v3"
          fill="none"
          stroke="#34d399"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <rect x="8" y="14" width="16" height="11" rx="3" fill="#34d399" />
        <circle cx="16" cy="19.5" r="1.8" fill="#0b1220" />
      </svg>
      {APP_NAME}
    </Link>
  );
}
