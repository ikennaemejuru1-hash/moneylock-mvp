import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { createTestRouter } from '../../app/router';
import type { AuthSession } from '../../auth/authService';
import { createFakeAuthService } from '../../auth/fakeAuthService';
import { installFakeApi, type FakeApiUser } from '../../test/fakeApi';

const sam: FakeApiUser = {
  id: '00000000-0000-4000-8000-0000000000a1',
  name: 'Sam Seller',
  token: 'tok-sam',
};
const bola: FakeApiUser = {
  id: '00000000-0000-4000-8000-0000000000b2',
  name: 'Bola Buyer',
  token: 'tok-bola',
};
const ada: FakeApiUser = {
  id: '00000000-0000-4000-8000-0000000000d4',
  name: 'Ada Admin',
  token: 'tok-ada',
  role: 'admin',
};
const session = (u: FakeApiUser): AuthSession => ({
  accessToken: u.token,
  userId: u.id,
  email: `${u.id}@example.com`,
});

function renderAs(path: string, user: FakeApiUser) {
  render(
    <App
      router={createTestRouter(path)}
      authService={createFakeAuthService({ initial: session(user) })}
    />,
  );
}

async function call(user: FakeApiUser, path: string, body: unknown = {}) {
  const res = await fetch(`/api/v1${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${user.token}` },
    body: JSON.stringify(body),
  });
  return (await res.json()) as { id: string; shareToken: string };
}

const COMPLAINT = 'The screen is cracked and it was not in the listing photos.';

async function disputedDeal() {
  const api = installFakeApi([sam, bola, ada]);
  const t = await call(sam, '/transactions', {
    creatorRole: 'SELLER',
    title: 'Used phone',
    description: 'Good condition',
    amountKobo: 500_000,
    deliveryMethod: 'COURIER',
    estDeliveryDays: 3,
  });
  await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
  await call(bola, `/transactions/${t.id}/payment`, { outcome: 'SUCCESS' });
  await call(sam, `/transactions/${t.id}/dispatch`, {});
  const d = await call(bola, `/transactions/${t.id}/disputes`, {
    category: 'NOT_AS_DESCRIBED',
    description: COMPLAINT,
  });
  return { api, t, d };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('admin access', () => {
  it('shows an access message to a signed-in non-admin', async () => {
    await disputedDeal();
    renderAs('/admin/disputes', bola);
    expect(await screen.findByText(/do not have access to this page/i)).toBeInTheDocument();
    expect(screen.queryByText('Disputes', { selector: 'h1' })).not.toBeInTheDocument();
  });

  it('offers admins a link from the dashboard', async () => {
    await disputedDeal();
    renderAs('/dashboard', ada);
    expect(await screen.findByRole('link', { name: 'Review disputes' })).toHaveAttribute(
      'href',
      '/admin/disputes',
    );
  });

  it('does not offer it to other users', async () => {
    await disputedDeal();
    renderAs('/dashboard', bola);
    expect(await screen.findByText(/welcome, bola buyer/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review disputes' })).not.toBeInTheDocument();
  });
});

describe('admin queue', () => {
  it('lists disputes and filters by status', async () => {
    const { api } = await disputedDeal();
    const user = userEvent.setup();
    renderAs('/admin/disputes', ada);
    const row = await screen.findByRole('link', { name: /DSP-ABC234/ });
    expect(within(row).getByText('₦5,000.00')).toBeInTheDocument();
    expect(within(row).getByText('Open')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Status'), 'RESOLVED');
    expect(await screen.findByText(/no disputes match/i)).toBeInTheDocument();
    expect(api.requests.some((r) => r.path.includes('status=RESOLVED'))).toBe(true);
  });
});

describe('admin case file', () => {
  it('shows party details, the complaint and moves the status', async () => {
    const { api, d } = await disputedDeal();
    const user = userEvent.setup();
    renderAs(`/admin/disputes/${d.id}`, ada);
    expect(await screen.findByText('Case DSP-ABC234')).toBeInTheDocument();
    expect(screen.getByText(COMPLAINT)).toBeInTheDocument();
    expect(screen.getByText(/Bola Buyer \(bola@example\.com\)/)).toBeInTheDocument();
    expect(screen.getByText(/Sam Seller \(sam@example\.com\)/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Move to under review' }));
    await screen.findByText('Case DSP-ABC234');
    expect(api.requests.find((r) => r.method === 'PATCH')?.body).toEqual({
      status: 'UNDER_REVIEW',
    });
  });

  it('adds an internal note', async () => {
    const { d } = await disputedDeal();
    const user = userEvent.setup();
    renderAs(`/admin/disputes/${d.id}`, ada);
    await user.type(await screen.findByLabelText('Add an internal note'), 'Called the courier.');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Called the courier.')).toBeInTheDocument();
  });

  it('asks for an outcome, a summary and a confirmation before resolving', async () => {
    const { api, d } = await disputedDeal();
    const user = userEvent.setup();
    renderAs(`/admin/disputes/${d.id}`, ada);
    await screen.findByText('Case DSP-ABC234');
    const resolve = screen.getByRole('button', { name: 'Resolve dispute' });
    expect(
      within(screen.getByRole('region', { name: 'Resolve this dispute' })).getByText(
        /payments on moneylock are simulated/i,
      ),
    ).toBeInTheDocument();

    await user.click(resolve);
    expect(await screen.findByText('Choose an outcome.')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Refund the simulated payment to the buyer'));
    await user.click(resolve);
    expect(await screen.findByText(/write the summary/i)).toBeInTheDocument();
    await user.type(
      screen.getByLabelText('Summary for both parties'),
      'Refund agreed after review.',
    );
    await user.click(resolve);
    expect(await screen.findByText(/confirm that you understand/i)).toBeInTheDocument();
    expect(api.requests.some((r) => r.path.endsWith('/resolve'))).toBe(false);

    await user.click(screen.getByRole('checkbox'));
    await user.click(resolve);
    expect(await screen.findByText('Decision')).toBeInTheDocument();
    const post = api.requests.find((r) => r.path.endsWith('/resolve'));
    expect(post?.body).toEqual({
      outcome: 'REFUND_TO_BUYER',
      resolutionSummary: 'Refund agreed after review.',
    });
    expect(post?.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.queryByRole('button', { name: 'Resolve dispute' })).not.toBeInTheDocument();
  });

  it('shows the decision to the buyer afterwards', async () => {
    const { d } = await disputedDeal();
    await fetch(`/api/v1/admin/disputes/${d.id}/resolve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ada.token}`, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        outcome: 'RELEASE_TO_SELLER',
        resolutionSummary: 'Seller proved it.',
      }),
    });
    renderAs(`/app/disputes/${d.id}`, bola);
    expect(await screen.findByText('Decision')).toBeInTheDocument();
    expect(screen.getByText('Release the simulated payment to the seller')).toBeInTheDocument();
    expect(screen.getByText('Seller proved it.')).toBeInTheDocument();
  });
});
