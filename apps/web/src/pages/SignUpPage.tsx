import { signUpSchema } from '@moneylock/shared';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { useAuth } from '../auth/authContext';
import { AuthFailure } from '../auth/authService';
import { returnPath } from '../auth/returnPath';
import { Button } from '../components/ui/Button';
import { TextField } from '../components/ui/TextField';

export function SignUpPage() {
  const { service, session } = useAuth();
  const location = useLocation();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(false);

  if (session) return <Navigate to={returnPath(location.state)} replace />;

  if (confirmEmail) {
    return (
      <section className="mx-auto max-w-md px-4 py-16">
        <h1 className="text-2xl font-bold text-ink-950">Check your email</h1>
        <p role="status" className="mt-3 text-ink-500">
          We sent you a confirmation link. Open it, then sign in to continue.
        </p>
        <Link
          to="/sign-in"
          state={location.state}
          className="mt-6 inline-block font-semibold text-brand-700"
        >
          Go to sign in
        </Link>
      </section>
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const parsed = signUpSchema.safeParse({
      fullName: form.get('fullName'),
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
      setFormError('Sign-up is not available because the app is not configured.');
      return;
    }
    setPending(true);
    try {
      const result = await service.signUp(parsed.data);
      if (result.status === 'confirm_email') setConfirmEmail(true);
      // 'signed_in': the auth listener sets the session and this page redirects.
    } catch (error) {
      setFormError(
        error instanceof AuthFailure ? error.message : 'Could not create your account. Try again.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-2xl font-bold text-ink-950">Create your account</h1>
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="mt-6 space-y-4">
        <TextField label="Full name" name="fullName" autoComplete="name" error={errors.fullName} />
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
          autoComplete="new-password"
          error={errors.password}
        />
        {formError ? (
          <p role="alert" className="text-sm text-red-700">
            {formError}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
      <p className="mt-6 text-sm text-ink-500">
        Already have an account?{' '}
        <Link to="/sign-in" state={location.state} className="font-semibold text-brand-700">
          Sign in
        </Link>
      </p>
    </section>
  );
}
