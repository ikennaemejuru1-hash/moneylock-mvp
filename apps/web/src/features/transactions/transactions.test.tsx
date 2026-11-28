import { screen, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { createTestRouter } from '../../app/router';
import { createFakeAuthService } from '../../auth/fakeAuthService';
import type { AuthSession } from '../../auth/authService';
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
const eve: FakeApiUser = {
  id: '00000000-0000-4000-8000-0000000000c3',
  name: 'Eve',
  token: 'tok-eve',
};
const session = (u: FakeApiUser): AuthSession => ({
  accessToken: u.token,
  userId: u.id,
  email: `${u.id}@example.com`,
});

function renderAs(path: string, user: FakeApiUser | null) {
  const auth = createFakeAuthService({ initial: user ? session(user) : null });
  render(<App router={createTestRouter(path)} authService={auth} />);
  return auth;
}

const TERMS = {
  creatorRole: 'SELLER',
  title: 'Used phone',
  description: 'Good condition',
  amountKobo: 500_000,
  deliveryMethod: 'COURIER',
  estDeliveryDays: 3,
};

/** Seeds a transaction through the fake API, as the creator, and returns its share token. */
async function seed(creator: FakeApiUser, body: Record<string, unknown> = TERMS) {
  const res = await fetch('/api/v1/transactions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${creator.token}` },
    body: JSON.stringify(body),
  });
  const t = (await res.json()) as { id: string; shareToken: string };
  return t;
}

async function call(user: FakeApiUser, path: string, body: unknown = {}) {
  await fetch(`/api/v1${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${user.token}` },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dashboards', () => {
  it('shows buying and selling lists separately and highlights actions', async () => {
    installFakeApi([sam, bola]);
    const t = await seed(sam);
    await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
    const user = userEvent.setup();

    renderAs('/app/buying', bola);
    const item = await screen.findByRole('link', { name: /used phone/i });
    expect(within(item).getByText('₦5,000.00')).toBeInTheDocument();
    expect(within(item).getByText('Pay now')).toBeInTheDocument();
    expect(within(item).getByText(/with sam seller/i)).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Selling' }));
    expect(await screen.findByText(/not selling anything yet/i)).toBeInTheDocument();
  });

  it('filters by status and shows an empty state', async () => {
    installFakeApi([sam, bola]);
    await seed(sam);
    const user = userEvent.setup();
    renderAs('/app/selling', sam);
    expect(await screen.findByRole('link', { name: /used phone/i })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Status'), 'ACCEPTED');
    expect(await screen.findByText(/no transactions with this status/i)).toBeInTheDocument();
  });
});

describe('create transaction', () => {
  it('shows field errors and sends nothing when the form is invalid', async () => {
    const api = installFakeApi([sam]);
    const user = userEvent.setup();
    renderAs('/app/transactions/new', sam);
    await user.type(await screen.findByLabelText('Title'), 'ab');
    await user.type(screen.getByLabelText('Price (NGN)'), '12.345');
    await user.click(screen.getByRole('button', { name: 'Create transaction' }));
    expect(await screen.findByText(/at least 3 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/enter an amount in naira/i)).toBeInTheDocument();
    expect(api.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('rejects prices outside the allowed range', async () => {
    installFakeApi([sam]);
    const user = userEvent.setup();
    renderAs('/app/transactions/new', sam);
    await user.type(await screen.findByLabelText('Title'), 'Cheap thing');
    await user.type(screen.getByLabelText('Price (NGN)'), '50');
    await user.click(screen.getByRole('button', { name: 'Create transaction' }));
    expect(
      await screen.findByText(/must be between ₦100\.00 and ₦10,000,000\.00/),
    ).toBeInTheDocument();
  });

  it('creates with integer kobo and an idempotency key, then shows the share link', async () => {
    const api = installFakeApi([sam]);
    const user = userEvent.setup();
    renderAs('/app/transactions/new', sam);
    await user.type(await screen.findByLabelText('Title'), 'Used phone');
    await user.type(screen.getByLabelText('Description'), 'Good condition');
    await user.type(screen.getByLabelText('Price (NGN)'), '25,000.50');
    await user.click(screen.getByRole('button', { name: 'Create transaction' }));

    expect(await screen.findByRole('heading', { name: 'Used phone' })).toBeInTheDocument();
    const post = api.requests.find((r) => r.method === 'POST' && r.path === '/transactions');
    expect(post?.body).toMatchObject({
      creatorRole: 'SELLER',
      title: 'Used phone',
      amountKobo: 2_500_050,
      deliveryMethod: 'COURIER',
      estDeliveryDays: 3,
    });
    expect(post?.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText('Waiting for the other party')).toBeInTheDocument();
    expect((screen.getByLabelText('Share link') as HTMLInputElement).value).toMatch(/\/t\/.{43}$/);
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('lets the creator choose to be the buyer', async () => {
    const api = installFakeApi([bola]);
    const user = userEvent.setup();
    renderAs('/app/transactions/new', bola);
    await user.type(await screen.findByLabelText('Title'), 'Sneakers');
    await user.type(screen.getByLabelText('Price (NGN)'), '15000');
    await user.click(screen.getByLabelText("I'm buying"));
    await user.click(screen.getByRole('button', { name: 'Create transaction' }));
    await screen.findByRole('heading', { name: 'Sneakers' });
    expect(api.requests.find((r) => r.method === 'POST')?.body).toMatchObject({
      creatorRole: 'BUYER',
    });
  });
});

describe('share page', () => {
  it('shows the public summary and asks signed-out visitors to sign in, then returns them', async () => {
    installFakeApi([sam, bola]);
    const t = await seed(sam);
    const user = userEvent.setup();
    const path = `/t/${t.shareToken}`;
    const auth = createFakeAuthService();
    render(<App router={createTestRouter(path)} authService={auth} />);

    expect(await screen.findByRole('heading', { name: 'Used phone' })).toBeInTheDocument();
    expect(screen.getByText('₦5,000.00')).toBeInTheDocument();
    expect(screen.getByText(/sam seller invites you/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept terms' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Sign in to accept' }));
    await user.type(await screen.findByLabelText('Email'), 'bola@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    // Back on the same share link, now with the accept controls.
    expect(await screen.findByRole('button', { name: 'Accept terms' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Used phone' })).toBeInTheDocument();
  });

  it('requires the terms checkbox, then accepts and opens the transaction', async () => {
    const api = installFakeApi([sam, bola]);
    const t = await seed(sam);
    const user = userEvent.setup();
    renderAs(`/t/${t.shareToken}`, bola);
    await user.click(await screen.findByRole('button', { name: 'Accept terms' }));
    expect(await screen.findByText(/tick the box/i)).toBeInTheDocument();
    expect(api.requests.some((r) => r.path.endsWith('/accept'))).toBe(false);

    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Accept terms' }));
    expect(await screen.findByText('Make a simulated payment')).toBeInTheDocument();
    expect(api.requests.find((r) => r.path.endsWith('/accept'))?.body).toEqual({
      acceptTerms: true,
    });
  });

  it('shows the API error when the creator opens their own link', async () => {
    installFakeApi([sam, bola]);
    const t = await seed(sam);
    const user = userEvent.setup();
    renderAs(`/t/${t.shareToken}`, sam);
    await user.click(await screen.findByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Accept terms' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/you created this transaction/i);
  });

  it('lets a visitor decline without binding them', async () => {
    installFakeApi([sam, bola]);
    const t = await seed(sam);
    const user = userEvent.setup();
    renderAs(`/t/${t.shareToken}`, bola);
    await user.click(await screen.findByRole('button', { name: 'Decline' }));
    expect(await screen.findByText(/you declined this transaction/i)).toBeInTheDocument();
  });

  it('shows not found for an unknown link', async () => {
    installFakeApi([sam]);
    renderAs(`/t/${'z'.repeat(43)}`, null);
    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });

  it('says so when the transaction is no longer open', async () => {
    installFakeApi([sam, bola]);
    const t = await seed(sam);
    await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
    renderAs(`/t/${t.shareToken}`, null);
    expect(await screen.findByText(/no longer open for acceptance/i)).toBeInTheDocument();
  });
});

describe('transaction page', () => {
  it('shows stepper, timeline and a pending state to the creator, who can cancel', async () => {
    installFakeApi([sam, bola]);
    const t = await seed(sam);
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, sam);
    expect(await screen.findByRole('list', { name: 'Transaction progress' })).toBeInTheDocument();
    expect(screen.getByText('Transaction created')).toBeInTheDocument();
    expect(screen.queryByText('Make a simulated payment')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel transaction' }));
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(await screen.findByText(/this transaction was cancelled/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel transaction' })).not.toBeInTheDocument();
  });

  it('shows not found for someone who is not a party', async () => {
    installFakeApi([sam, bola, eve]);
    const t = await seed(sam);
    renderAs(`/app/transactions/${t.id}`, eve);
    expect(await screen.findByRole('heading', { name: /not found/i })).toBeInTheDocument();
  });

  it('buyer: simulated failure keeps ACCEPTED, then success secures payment', async () => {
    const api = installFakeApi([sam, bola]);
    const t = await seed(sam);
    await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, bola);

    expect(await screen.findByText('Make a simulated payment')).toBeInTheDocument();
    expect(screen.getAllByText(/no real money is charged/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Mark dispatched' })).not.toBeInTheDocument();

    await user.click(screen.getByLabelText(/payment fails/i));
    await user.click(screen.getByRole('button', { name: 'Make simulated payment' }));
    expect(await screen.findByText(/simulated payment failed/i)).toBeInTheDocument();
    expect(screen.getByText('Make a simulated payment')).toBeInTheDocument();

    await user.click(screen.getByLabelText(/payment succeeds/i));
    await user.click(screen.getByRole('button', { name: 'Make simulated payment' }));
    expect(await screen.findByText(/waiting for sam seller to dispatch/i)).toBeInTheDocument();

    const pays = api.requests.filter((r) => r.path.endsWith('/payment'));
    expect(pays).toHaveLength(2);
    expect(pays[0]?.body).toEqual({ outcome: 'FAILURE' });
    expect(pays[1]?.body).toEqual({ outcome: 'SUCCESS' });
    // A new attempt uses a new idempotency key.
    expect(pays[0]?.headers['Idempotency-Key']).not.toBe(pays[1]?.headers['Idempotency-Key']);
  });

  it('seller: sees no payment control and cannot dispatch before payment', async () => {
    installFakeApi([sam, bola]);
    const t = await seed(sam);
    await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
    renderAs(`/app/transactions/${t.id}`, sam);
    expect(await screen.findByText('Waiting for payment')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Make simulated payment' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark dispatched' })).not.toBeInTheDocument();
  });

  it('seller: dispatches with carrier and tracking after payment', async () => {
    const api = installFakeApi([sam, bola]);
    const t = await seed(sam);
    await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
    await call(bola, `/transactions/${t.id}/payment`, { outcome: 'SUCCESS' });
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, sam);

    await user.type(await screen.findByLabelText('Carrier (optional)'), 'GIG Logistics');
    await user.type(screen.getByLabelText('Tracking reference (optional)'), 'GIG123');
    await user.click(screen.getByRole('button', { name: 'Mark dispatched' }));
    expect(await screen.findByText(/with GIG Logistics \(tracking GIG123\)/)).toBeInTheDocument();
    expect(api.requests.find((r) => r.path.endsWith('/dispatch'))?.body).toEqual({
      carrier: 'GIG Logistics',
      trackingRef: 'GIG123',
    });
    await waitFor(() => {
      expect(screen.getAllByText('Dispatched').length).toBeGreaterThan(0);
    });
  });

  it('buyer: no dispatch control while payment is secured', async () => {
    installFakeApi([sam, bola]);
    const t = await seed(sam);
    await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
    await call(bola, `/transactions/${t.id}/payment`, { outcome: 'SUCCESS' });
    renderAs(`/app/transactions/${t.id}`, bola);
    expect(
      await screen.findByText('Payment secured (simulated)', { selector: 'h2' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark dispatched' })).not.toBeInTheDocument();
  });
});

describe('delivery code (Req 8, 9)', () => {
  async function dispatchedDeal() {
    const api = installFakeApi([sam, bola]);
    const t = await seed(sam);
    await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
    await call(bola, `/transactions/${t.id}/payment`, { outcome: 'SUCCESS' });
    await call(sam, `/transactions/${t.id}/dispatch`, {});
    return { api, t };
  }

  it('buyer: sees the handover code, can issue a new one, and is told it does not release payment', async () => {
    const { t } = await dispatchedDeal();
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, bola);

    expect(await screen.findByLabelText('Delivery code')).toHaveTextContent('482913');
    expect(screen.getByText(/does not release any payment/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Issue a new code' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Delivery code')).toHaveTextContent('739104');
    });
    expect(await screen.findByText('New delivery code issued')).toBeInTheDocument();
  });

  it('seller: never sees the code; a wrong code shows attempts left; the right code marks delivered only', async () => {
    const { t } = await dispatchedDeal();
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, sam);

    const input = await screen.findByLabelText('Delivery code');
    expect(screen.queryByText('482913')).not.toBeInTheDocument();
    await user.type(input, '111111');
    await user.click(screen.getByRole('button', { name: 'Confirm delivery' }));
    expect(await screen.findByText(/not correct\. 4 attempts left/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Delivery code'), '482913');
    await user.click(screen.getByRole('button', { name: 'Confirm delivery' }));
    expect(await screen.findByText(/buyer now inspects the product/i)).toBeInTheDocument();
    expect(screen.getByText('Delivery confirmed with the handover code')).toBeInTheDocument();
    expect(screen.queryByText('Payment released')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Completed' })).not.toBeInTheDocument();
  });

  it('seller: asks for 6 digits before sending anything', async () => {
    const { api, t } = await dispatchedDeal();
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, sam);
    await user.type(await screen.findByLabelText('Delivery code'), '123');
    await user.click(screen.getByRole('button', { name: 'Confirm delivery' }));
    expect(await screen.findByText('Enter the 6-digit code.')).toBeInTheDocument();
    expect(api.requests.some((r) => r.path.endsWith('/delivery/verify'))).toBe(false);
  });

  it('seller creates a courier link, shown once; the courier enters the code on /d/:token', async () => {
    const { t } = await dispatchedDeal();
    const user = userEvent.setup();
    const { unmount } = render(
      <App
        router={createTestRouter(`/app/transactions/${t.id}`)}
        authService={createFakeAuthService({ initial: session(sam) })}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Create courier link' }));
    const link = await screen.findByLabelText('Courier link (shown once)');
    const url = (link as HTMLInputElement).value;
    expect(url).toMatch(/\/d\/C{43}$/);
    unmount();

    renderAs(new URL(url).pathname, null);
    expect(await screen.findByText('Used phone')).toBeInTheDocument();
    expect(screen.getByText('Bola')).toBeInTheDocument();
    expect(screen.queryByText(/5,000/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Delivery code'), '482913');
    await user.click(screen.getByRole('button', { name: 'Confirm delivery' }));
    expect(await screen.findByText(/delivery recorded/i)).toBeInTheDocument();
  });

  it('courier: an inactive link says so', async () => {
    installFakeApi([sam, bola]);
    renderAs(`/d/${'Z'.repeat(43)}`, null);
    expect(await screen.findByText('This link is no longer active')).toBeInTheDocument();
  });
});

describe('inspection, final acceptance and evidence (Req 10, 11, 13)', () => {
  async function deliveredDeal() {
    const api = installFakeApi([sam, bola, eve]);
    const t = await seed(sam);
    await call(bola, `/share/${t.shareToken}/accept`, { acceptTerms: true });
    await call(bola, `/transactions/${t.id}/payment`, { outcome: 'SUCCESS' });
    await call(sam, `/transactions/${t.id}/dispatch`, {});
    await call(sam, `/transactions/${t.id}/delivery/verify`, { otp: '482913' });
    return { api, t };
  }

  it('buyer: sees the exact question and options, and no final acceptance until "Yes"', async () => {
    const { t } = await deliveredDeal();
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, bola);

    expect(
      await screen.findByText('Is the product you received exactly what you ordered?'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Yes, product received as expected.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "No, there's a problem." })).toBeInTheDocument();
    expect(screen.queryByText(/Final acceptance/, { selector: 'h2' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Yes, product received as expected.' }));
    expect(await screen.findByText('Final acceptance', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByText('Inspection answer recorded')).toBeInTheDocument();
  });

  it('buyer: "No" records the problem, keeps the payment held and offers no acceptance', async () => {
    const { t } = await deliveredDeal();
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, bola);
    await user.click(await screen.findByRole('button', { name: "No, there's a problem." }));
    expect(await screen.findByText(/payment stays held/i)).toBeInTheDocument();
    expect(screen.queryByText('Final acceptance', { selector: 'h2' })).not.toBeInTheDocument();
  });

  it('buyer: the confirmation box gates final acceptance, then a completion receipt shows', async () => {
    const { api, t } = await deliveredDeal();
    const user = userEvent.setup();
    renderAs(`/app/transactions/${t.id}`, bola);
    await user.click(
      await screen.findByRole('button', { name: 'Yes, product received as expected.' }),
    );

    const submit = await screen.findByRole('button', {
      name: 'Accept and release simulated payment',
    });
    expect(submit).toBeDisabled();
    await user.click(
      screen.getByLabelText(
        'I confirm I received the product as described and I agree to release the simulated payment to the seller.',
      ),
    );
    expect(submit).toBeEnabled();
    await user.click(submit);

    expect(await screen.findByText('Completed', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByText(/simulated payment was released/i)).toBeInTheDocument();
    const req = api.requests.find((r) => r.path.endsWith('/final-acceptance'));
    expect(req?.body).toEqual({ confirm: true });
    expect(req?.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('seller: waits for the buyer, with no inspection or acceptance controls', async () => {
    const { t } = await deliveredDeal();
    renderAs(`/app/transactions/${t.id}`, sam);
    expect(await screen.findByText(/buyer now inspects the product/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Yes, product received/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Final acceptance', { selector: 'h2' })).not.toBeInTheDocument();
  });

  it('buyer: uploads a photo through a signed URL and can open it', async () => {
    const { api, t } = await deliveredDeal();
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderAs(`/app/transactions/${t.id}`, bola);
    await user.click(
      await screen.findByRole('button', { name: 'Yes, product received as expected.' }),
    );

    const file = new File(['x'.repeat(2048)], 'front.jpg', { type: 'image/jpeg' });
    await user.upload(await screen.findByLabelText('Add a photo or video'), file);
    expect(await screen.findByText(/front\.jpg/)).toBeInTheDocument();
    expect(api.requests.find((r) => r.path.endsWith('/evidence'))?.body).toMatchObject({
      context: 'INSPECTION',
      fileName: 'front.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 2048,
    });
    expect(
      api.fetchMock.mock.calls.some(
        ([u, init]) =>
          String(u).startsWith('https://storage.test/upload/') && init?.method === 'PUT',
      ),
    ).toBe(true);

    await user.click(screen.getByRole('button', { name: 'View front.jpg' }));
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith(
        expect.stringContaining('https://storage.test/view/'),
        '_blank',
        'noopener,noreferrer',
      );
    });
    open.mockRestore();
  });

  it('buyer: an unsupported or oversized file is refused before anything is sent', async () => {
    const { api, t } = await deliveredDeal();
    const user = userEvent.setup({ applyAccept: false });
    renderAs(`/app/transactions/${t.id}`, bola);
    await user.click(
      await screen.findByRole('button', { name: 'Yes, product received as expected.' }),
    );
    const input = await screen.findByLabelText('Add a photo or video');

    await user.upload(input, new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText(/Use a JPEG, PNG, WebP or HEIC photo/)).toBeInTheDocument();

    const big = new File(['x'], 'big.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    await user.upload(input, big);
    expect(await screen.findByText('Photos must be 10 MB or smaller.')).toBeInTheDocument();
    expect(api.requests.some((r) => r.path.endsWith('/evidence'))).toBe(false);
  });
});
