import type { InputHTMLAttributes } from 'react';

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | undefined;
}

export function TextField({ label, error, id, ...props }: TextFieldProps) {
  const inputId = id ?? props.name;
  const errorId = `${inputId}-error`;
  return (
    <div>
      <label htmlFor={inputId} className="block text-sm font-medium text-ink-800">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="mt-1 h-11 w-full rounded-xl border border-ink-200 bg-white px-3 text-ink-950 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
        {...props}
      />
      {error ? (
        <p id={errorId} role="alert" className="mt-1 text-sm text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
