import { render, screen, waitFor, within } from '@testing-library/react';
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
const session = (u: FakeApiUser): AuthSession => ({
  accessToken: u.token,
  userId: u.id,
  email: `${u.id}@example.com`,
});

function renderAs(path: string, user: FakeApiUser) {
  const auth = createFakeAuthService({ initial: session(user) });
  render(<App router={createTestRouter(path)} authService={auth} />);
}

async function call(user: FakeApiUser, path: string, body: unknown = {}) {
  const res = await fetch(`/api/v1${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${user.token}` },
    body: JSON.stringify(body),
  });
  return (await res.json()) as { id: string; shareToken: string };
}

/** A deal driven to the given step through the fake API. */
async function deal(to: 'PAYMENT_SECURED' | 'DISPATCHED' | 'DELIVERED') {
  const api = installFakeApi([sam, bola]);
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
  if (to !== 'PAYMENT_SECURED') await call(sam, `/transactions/${t.id}/dispatch`, {});
  if (to === 'DELIVERED')
    await call(sam, `/transactions/${t.id}/delivery/verify`, { otp: '482913' });
  return { api, t };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const LONG = 'The screen is cracked and it was not in the listing photos.';

describe('raising a dispute', () => {
  it('offers the button to the buyer once payment is secured, and to the seller only after dispatch', async () => {
    const { t } = await deal('PAYMENT_SECURED');
    renderAs(`/app/transactions/${t.id}`, bola);
    expect(await screen.findByRole('button', { name: 'Raise a Dispute' })).toBeInTheDocument();
  });

  it('does not offer it to the seller before dispatch', async () => {
    const { t } = await deal('PAYMENT_SECURED');
    renderAs(`/app/transactions/${t.id}`, sam);
    expect(await screen.findByRole('button', { name: 'Mark dispatched' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Raise a Dispute' })).not.toBeInTheDocument();
  });

  it('offers it to the seller once dispatched', async () => {
    const { t } = await deal('DISPATCHED');
    renderAs(`/app/transactions/${t.id}`, sam);
    expect(await screen.findByRole('button', { name: 'Raise a Dispute' })).toBeInTheDocument();
  });

  it('replaces the inspection placeholder: "No" leads to Raise a Dispute', async () => {
    const { t } = await deal('DELIVERED');
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, bola);
    await user.click(await screen.findByRole('button', { name: "No, there's a problem." }));
    expect(await screen.findByRole('button', { name: 'Raise a Dispute' })).toBeInTheDocument();
    expect(screen.queryByText(/next release/i)).not.toBeInTheDocument();
    // One button only: the inspection card carries it for this case.
    expect(screen.getAllByRole('button', { name: 'Raise a Dispute' })).toHaveLength(1);
  });

  it('validates the description before sending, then submits and shows the reference', async () => {
    const { api, t } = await deal('DELIVERED');
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, bola);
    await user.click(await screen.findByRole('button', { name: 'Raise a Dispute' }));
    await user.type(screen.getByLabelText('Describe the problem'), 'too short');
    await user.click(screen.getByRole('button', { name: 'Submit dispute' }));
    expect(
      await screen.findByText(/at least 20 characters/i, { selector: 'p' }),
    ).toBeInTheDocument();
    expect(api.requests.some((r) => r.path.endsWith('/disputes'))).toBe(false);

    await user.clear(screen.getByLabelText('Describe the problem'));
    await user.type(screen.getByLabelText('Describe the problem'), LONG);
    await user.selectOptions(screen.getByLabelText('What went wrong?'), 'DAMAGED');
    await user.click(screen.getByRole('button', { name: 'Submit dispute' }));

    expect(await screen.findByText(/your dispute was submitted/i)).toBeInTheDocument();
    expect(screen.getAllByText(/DSP-ABC234/).length).toBeGreaterThan(0);
    const post = api.requests.find((r) => r.path.endsWith('/disputes'));
    expect(post?.body).toEqual({ category: 'DAMAGED', description: LONG });
    expect(post?.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByRole('list', { name: 'Dispute progress' })).toBeInTheDocument();
  });

  it('puts the transaction on hold: banner, no dispatch, delivery or acceptance controls', async () => {
    const { t } = await deal('DELIVERED');
    await call(bola, `/transactions/${t.id}/disputes`, {
      category: 'DAMAGED',
      description: LONG,
    });
    renderAs(`/app/transactions/${t.id}`, bola);
    const banner = await screen.findByTestId('dispute-banner');
    expect(within(banner).getByText(/on hold/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Raise a Dispute/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Final acceptance', { selector: 'h2' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open dispute DSP-ABC234/ })).toBeInTheDocument();
  });
});

describe('dispute page', () => {
  async function disputed() {
    const { api, t } = await deal('DELIVERED');
    const d = await call(bola, `/transactions/${t.id}/disputes`, {
      category: 'DAMAGED',
      description: LONG,
    });
    return { api, t, d };
  }

  it('shows the complaint to the other party, who can add a statement', async () => {
    const { d } = await disputed();
    const user = userEvent.setup();
    renderAs(`/app/disputes/${d.id}`, sam);
    expect(await screen.findByText(LONG)).toBeInTheDocument();
    expect(screen.getByText('Damaged')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Add a statement'), 'It was fine when I packed it.');
    await user.click(screen.getByRole('button', { name: 'Add statement' }));
    expect(await screen.findByText('It was fine when I packed it.')).toBeInTheDocument();
    expect(screen.getByLabelText('Add a statement')).toHaveValue('');
  });

  it('uploads a dispute photo through a signed URL', async () => {
    const { api, d } = await disputed();
    const user = userEvent.setup();
    renderAs(`/app/disputes/${d.id}`, bola);
    const file = new File(['x'.repeat(1024)], 'crack.jpg', { type: 'image/jpeg' });
    await user.upload(await screen.findByLabelText('Add a photo or video'), file);
    expect(await screen.findByText(/crack\.jpg/)).toBeInTheDocument();
    expect(api.requests.find((r) => r.path.endsWith('/evidence'))?.body).toMatchObject({
      context: 'DISPUTE',
      fileName: 'crack.jpg',
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'View crack.jpg' })).toBeInTheDocument();
    });
  });

  it('shows not found to someone who is not a party', async () => {
    const { d } = await disputed();
    installFakeApi([sam, bola, { id: 'x', name: 'Eve', token: 'tok-eve' }]);
    renderAs(`/app/disputes/${d.id}`, { id: 'x', name: 'Eve', token: 'tok-eve' });
    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });
});
