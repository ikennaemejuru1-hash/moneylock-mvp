export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost';
export type ButtonSize = 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition ' +
  'duration-150 disabled:cursor-not-allowed disabled:opacity-50 active:translate-y-px';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-ink-950 text-white shadow-card hover:bg-ink-800',
  accent: 'bg-brand-400 text-ink-950 shadow-card hover:bg-brand-500',
  secondary: 'bg-white text-ink-900 ring-1 ring-ink-100 shadow-card hover:ring-ink-300',
  ghost: 'text-ink-700 hover:bg-ink-100',
};

const sizes: Record<ButtonSize, string> = {
  md: 'h-10 px-4 text-sm',
  lg: 'h-12 px-6 text-base',
};

/** Shared button styling, also used to style react-router <Link> elements as buttons. */
export function buttonClasses(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  extra = '',
): string {
  return [base, variants[variant], sizes[size], extra].filter(Boolean).join(' ');
}
