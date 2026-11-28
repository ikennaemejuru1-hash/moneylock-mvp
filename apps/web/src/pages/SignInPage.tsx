import { signInSchema } from '@moneylock/shared';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { useAuth } from '../auth/authContext';
import { AuthFailure, GENERIC_SIGN_IN_ERROR } from '../auth/authService';
import { Button } from '../components/ui/Button';
import { TextField } from '../components/ui/TextField';

function returnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//')
    ? from
    : '/dashboard';
}

export function SignInPage() {
  const { service, session } = useAuth();
  const location = useLocation();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (session) return <Navigate to={returnPath(location.state)} replace />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const parsed = signInSchema.safeParse({
      email: form.get('email'),
      password: form.get('password'),
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0]);
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    if (!service) {
      setFormError('Sign-in is not available because the app is not configured.');
      return;
    }
    setPending(true);
    try {
      await service.signIn(parsed.data);
    } catch (error) {
      setFormError(error instanceof AuthFailure ? error.message : GENERIC_SIGN_IN_ERROR);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-2xl font-bold text-ink-950">Sign in</h1>
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="mt-6 space-y-4">
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          error={errors.email}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          error={errors.password}
        />
        {formError ? (
          <p role="alert" className="text-sm text-red-700">
            {formError}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-6 text-sm text-ink-500">
        New to MoneyLock?{' '}
        <Link to="/sign-up" className="font-semibold text-brand-700">
          Create an account
        </Link>
      </p>
    </section>
  );
}
