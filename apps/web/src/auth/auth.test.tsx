import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app/App';
import { createTestRouter } from '../app/router';
import { createFakeAuthService } from './fakeAuthService';
import type { AuthSession } from './authService';

const signedIn: AuthSession = { accessToken: 'tok', userId: 'u1', email: 'a@example.com' };

function renderAt(path: string, auth = createFakeAuthService()) {
  render(<App router={createTestRouter(path)} authService={auth} />);
  return auth;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('protected routes', () => {
  it('redirects signed-out visitors to sign in', async () => {
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('shows the dashboard to signed-in users and calls /me with the token', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: '11111111-1111-4111-8111-111111111111',
          fullName: 'Ada Buyer',
          email: 'a@example.com',
          role: 'user',
          emailVerified: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderAt('/dashboard', createFakeAuthService({ initial: signedIn }));
    expect(await screen.findByText(/welcome, ada buyer/i)).toBeInTheDocument();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });
});

describe('sign in', () => {
  it('shows a generic error for bad credentials', async () => {
    const user = userEvent.setup();
    renderAt('/sign-in');
    await user.type(screen.getByLabelText('Email'), 'nobody@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.');
  });

  it('signs in and reaches the dashboard', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')));
    const user = userEvent.setup();
    renderAt('/sign-in');
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });
});

describe('sign up', () => {
  it('shows field-level errors and does not create an account', async () => {
    const user = userEvent.setup();
    const auth = renderAt('/sign-up');
    await user.type(screen.getByLabelText('Full name'), 'A');
    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/at least 2 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
    expect(screen.getByText(/at least 8 characters/i)).toBeInTheDocument();
    expect(auth.current).toBeNull();
  });

  it('lands on the dashboard when a session starts immediately', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')));
    const user = userEvent.setup();
    renderAt('/sign-up');
    await user.type(screen.getByLabelText('Full name'), 'Ada Buyer');
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'long-enough-pass');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  });

  it('shows the check-your-email state when confirmation is required', async () => {
    const user = userEvent.setup();
    renderAt('/sign-up', createFakeAuthService({ confirmEmail: true }));
    await user.type(screen.getByLabelText('Full name'), 'Ada Buyer');
    await user.type(screen.getByLabelText('Email'), 'a@example.com');
    await user.type(screen.getByLabelText('Password'), 'long-enough-pass');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
  });
});

describe('sign out', () => {
  it('ends the session and protects the dashboard again', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')));
    const user = userEvent.setup();
    renderAt('/dashboard', createFakeAuthService({ initial: signedIn }));
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    });
  });
});
