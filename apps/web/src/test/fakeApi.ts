import {
  nextActionFor,
  transition,
  type PartyRole,
  type TransactionDetail,
  type TxnAction,
  type TxnStatus,
} from '@moneylock/shared';
import { vi } from 'vitest';

export interface FakeApiUser {
  id: string;
  name: string;
  token: string;
}

interface Txn {
  id: string;
  token: string;
  creatorId: string;
  creatorRole: PartyRole;
  buyerId: string | null;
  sellerId: string | null;
  status: TxnStatus;
  body: Record<string, unknown>;
  payments: { reference: string; status: 'FAILED' | 'SECURED'; createdAt: string }[];
  carrier: string | null;
  trackingRef: string | null;
  otp: { code: string; issuedAt: string; failed: number } | null;
  courierToken: string | null;
  timeline: TransactionDetail['timeline'];
  updatedAt: string;
}

export interface RecordedRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * A tiny stateful stand-in for the API, enough to drive the UI end to end in tests. The rules
 * come from the shared state machine, so the UI and this fake cannot disagree about it.
 */
export function installFakeApi(users: FakeApiUser[]) {
  const txns = new Map<string, Txn>();
  const requests: RecordedRequest[] = [];
  let seq = 0;
  const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, (seq += 1))).toISOString();
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const error = (status: number, code: string, message: string) =>
    json(status, { error: { code, message } });
  const nameOf = (id: string | null) => users.find((u) => u.id === id)?.name ?? null;

  function detail(t: Txn, userId: string): TransactionDetail {
    const myRole: PartyRole = t.buyerId === userId ? 'BUYER' : 'SELLER';
    const payment = t.payments.find((p) => p.status === 'SECURED') ?? t.payments.at(-1);
    return {
      id: t.id,
      reference: `ML-${t.id.toUpperCase().padEnd(8, 'X').slice(0, 8)}`,
      title: String(t.body.title),
      amountKobo: Number(t.body.amountKobo),
      currency: 'NGN',
      status: t.status,
      myRole,
      counterpartyName: nameOf(myRole === 'BUYER' ? t.sellerId : t.buyerId),
      actionNeeded: nextActionFor(t.status, myRole)?.label ?? null,
      updatedAt: t.updatedAt,
      description: String(t.body.description ?? ''),
      deliveryMethod: t.body.deliveryMethod as TransactionDetail['deliveryMethod'],
      deliveryNotes: (t.body.deliveryNotes as string | undefined) ?? null,
      estDeliveryDays: Number(t.body.estDeliveryDays),
      creatorRole: t.creatorRole,
      isCreator: t.creatorId === userId,
      buyerName: nameOf(t.buyerId),
      sellerName: nameOf(t.sellerId),
      shareToken: t.creatorId === userId ? t.token : null,
      carrier: t.carrier,
      trackingRef: t.trackingRef,
      createdAt: t.updatedAt,
      acceptedAt: null,
      paidAt: null,
      dispatchedAt: null,
      deliveredAt: null,
      deliveryCode: t.otp
        ? {
            issuedAt: t.otp.issuedAt,
            expiresAt: '2026-02-01T00:00:00.000Z',
            failedAttempts: t.otp.failed,
            attemptsRemaining: 5 - t.otp.failed,
            locked: t.otp.failed >= 5,
            expired: false,
          }
        : null,
      courierLink:
        t.sellerId === userId && t.courierToken ? { expiresAt: '2026-02-01T00:00:00.000Z' } : null,
      cancelledAt: null,
      payment: payment
        ? {
            reference: payment.reference,
            status: payment.status,
            amountKobo: Number(t.body.amountKobo),
            createdAt: payment.createdAt,
          }
        : null,
      failedPaymentAttempts: t.payments.filter((p) => p.status === 'FAILED').length,
      timeline: t.timeline,
    };
  }

  function log(t: Txn, action: string, from: TxnStatus | null, role: PartyRole | null) {
    t.timeline.push({
      action,
      fromStatus: from,
      toStatus: t.status,
      actorPartyRole: role,
      createdAt: now(),
    });
    t.updatedAt = now();
  }

  function act(t: Txn, userId: string, action: TxnAction) {
    const role: PartyRole | null =
      t.buyerId === userId ? 'BUYER' : t.sellerId === userId ? 'SELLER' : null;
    return transition(t.status, action, { role, isCreator: t.creatorId === userId });
  }

  const handler = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://localhost');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, path: path + url.search, headers, body });

    const bearer = headers.Authorization?.replace('Bearer ', '');
    const user = users.find((u) => u.token === bearer);
    const need = () => user ?? null;

    let m: RegExpExecArray | null;
    if (method === 'GET' && (m = /^\/share\/([^/]+)$/.exec(path))) {
      const t = [...txns.values()].find((x) => x.token === m![1]);
      if (!t) return Promise.resolve(error(404, 'NOT_FOUND', 'This link was not found.'));
      return Promise.resolve(
        json(200, {
          title: t.body.title,
          description: t.body.description,
          amountKobo: t.body.amountKobo,
          currency: 'NGN',
          deliveryMethod: t.body.deliveryMethod,
          deliveryNotes: t.body.deliveryNotes ?? null,
          estDeliveryDays: t.body.estDeliveryDays,
          status: t.status,
          creatorName: nameOf(t.creatorId),
          creatorRole: t.creatorRole,
        }),
      );
    }

    if (method === 'GET' && (m = /^\/courier\/([^/]+)$/.exec(path))) {
      const t = [...txns.values()].find(
        (x) => x.courierToken === m![1] && x.status === 'DISPATCHED',
      );
      if (!t) return Promise.resolve(error(410, 'LINK_EXPIRED', 'This link is no longer active.'));
      return Promise.resolve(
        json(200, { title: t.body.title, buyerFirstName: (nameOf(t.buyerId) ?? '').split(' ')[0] }),
      );
    }
    if (method === 'POST' && (m = /^\/courier\/([^/]+)\/verify$/.exec(path))) {
      const t = [...txns.values()].find(
        (x) => x.courierToken === m![1] && x.status === 'DISPATCHED',
      );
      if (!t?.otp)
        return Promise.resolve(error(410, 'LINK_EXPIRED', 'This link is no longer active.'));
      if ((body as { otp: string }).otp !== t.otp.code) {
        t.otp.failed += 1;
        return Promise.resolve(
          error(
            422,
            'OTP_INCORRECT',
            `That code is not correct. ${String(5 - t.otp.failed)} attempts left.`,
          ),
        );
      }
      const from = t.status;
      t.status = 'DELIVERED';
      t.otp = null;
      t.courierToken = null;
      log(t, 'DELIVERY_VERIFIED', from, null);
      return Promise.resolve(json(200, { delivered: true }));
    }

    const u = need();
    if (!u) return Promise.resolve(error(401, 'UNAUTHENTICATED', 'Sign in to continue.'));

    if (method === 'GET' && path === '/me') {
      return Promise.resolve(
        json(200, {
          id: u.id,
          fullName: u.name,
          email: `${u.id}@example.com`,
          role: 'user',
          emailVerified: true,
        }),
      );
    }
    if (method === 'POST' && path === '/transactions') {
      const b = body as Record<string, unknown>;
      const id = crypto.randomUUID();
      const role = b.creatorRole as PartyRole;
      const t: Txn = {
        id,
        token: id.replaceAll('-', '').padEnd(43, 'x'),
        creatorId: u.id,
        creatorRole: role,
        buyerId: role === 'BUYER' ? u.id : null,
        sellerId: role === 'SELLER' ? u.id : null,
        status: 'PENDING_ACCEPTANCE',
        body: b,
        payments: [],
        carrier: null,
        trackingRef: null,
        otp: null,
        courierToken: null,
        timeline: [],
        updatedAt: now(),
      };
      txns.set(id, t);
      log(t, 'TRANSACTION_CREATED', null, role);
      return Promise.resolve(json(201, detail(t, u.id)));
    }
    if (method === 'GET' && path === '/transactions') {
      const as = url.searchParams.get('as') as PartyRole;
      const status = url.searchParams.get('status');
      const items = [...txns.values()]
        .filter((t) => (as === 'BUYER' ? t.buyerId === u.id : t.sellerId === u.id))
        .filter((t) => !status || t.status === status)
        .map((t) => detail(t, u.id));
      return Promise.resolve(json(200, { items, nextCursor: null }));
    }
    if (
      (m =
        /^\/transactions\/([^/]+)\/(delivery\/otp\/reissue|delivery\/otp|delivery\/verify|courier-link)$/.exec(
          path,
        ))
    ) {
      const t = txns.get(m[1]!);
      if (!t || (t.buyerId !== u.id && t.sellerId !== u.id)) {
        return Promise.resolve(error(404, 'NOT_FOUND', 'The requested resource was not found.'));
      }
      const op = m[2]!;
      const isBuyer = t.buyerId === u.id;
      if (t.status !== 'DISPATCHED' || !t.otp) {
        return Promise.resolve(error(409, 'INVALID_TRANSITION', 'Not available.'));
      }
      if (op === 'delivery/otp' && method === 'GET') {
        if (!isBuyer) return Promise.resolve(error(403, 'FORBIDDEN', 'Not allowed.'));
        return Promise.resolve(
          json(200, {
            code: t.otp.code,
            issuedAt: t.otp.issuedAt,
            expiresAt: '2026-02-01T00:00:00.000Z',
            attemptsRemaining: 5 - t.otp.failed,
            locked: t.otp.failed >= 5,
            expired: false,
          }),
        );
      }
      if (op === 'delivery/otp/reissue') {
        t.otp = { code: '739104', issuedAt: now(), failed: 0 };
        log(t, 'OTP_REISSUED', t.status, 'BUYER');
        return Promise.resolve(json(200, detail(t, u.id)));
      }
      if (op === 'delivery/verify') {
        if (t.otp.failed >= 5) {
          return Promise.resolve(error(422, 'OTP_LOCKED', 'Too many incorrect attempts.'));
        }
        if ((body as { otp: string }).otp !== t.otp.code) {
          t.otp.failed += 1;
          const left = 5 - t.otp.failed;
          return Promise.resolve(
            left === 0
              ? error(422, 'OTP_LOCKED', 'Too many incorrect attempts.')
              : error(
                  422,
                  'OTP_INCORRECT',
                  `That code is not correct. ${String(left)} attempts left.`,
                ),
          );
        }
        const r = act(t, u.id, 'VERIFY_OTP');
        if (!r.ok) return Promise.resolve(error(403, 'FORBIDDEN', 'Not allowed.'));
        const from = t.status;
        t.status = r.next;
        t.otp = null;
        t.courierToken = null;
        log(t, 'DELIVERY_VERIFIED', from, 'SELLER');
        return Promise.resolve(json(200, detail(t, u.id)));
      }
      if (op === 'courier-link') {
        if (isBuyer) return Promise.resolve(error(403, 'FORBIDDEN', 'Not allowed.'));
        if (method === 'DELETE') {
          t.courierToken = null;
          return Promise.resolve(json(200, detail(t, u.id)));
        }
        t.courierToken = 'C'.repeat(43);
        return Promise.resolve(
          json(201, { token: t.courierToken, expiresAt: '2026-02-01T00:00:00.000Z' }),
        );
      }
    }
    if ((m = /^\/transactions\/([^/]+)(?:\/(cancel|payment|dispatch))?$/.exec(path))) {
      const t = txns.get(m[1]!);
      if (!t || (t.buyerId !== u.id && t.sellerId !== u.id)) {
        return Promise.resolve(error(404, 'NOT_FOUND', 'The requested resource was not found.'));
      }
      const op = m[2];
      if (method === 'GET' && !op) return Promise.resolve(json(200, detail(t, u.id)));
      const role: PartyRole = t.buyerId === u.id ? 'BUYER' : 'SELLER';
      if (op === 'cancel') {
        const r = act(t, u.id, 'CANCEL');
        if (!r.ok) return Promise.resolve(error(409, 'INVALID_TRANSITION', 'Not available.'));
        const from = t.status;
        t.status = r.next;
        log(t, 'TRANSACTION_CANCELLED', from, role);
      } else if (op === 'payment') {
        const outcome = (body as { outcome: string }).outcome;
        const r = act(t, u.id, outcome === 'SUCCESS' ? 'PAY_SUCCESS' : 'PAY_FAILURE');
        if (!r.ok) return Promise.resolve(error(409, 'INVALID_TRANSITION', 'Not available.'));
        const from = t.status;
        t.status = r.next;
        t.payments.push({
          reference: `SIM-${String(seq).padStart(8, '0')}`,
          status: outcome === 'SUCCESS' ? 'SECURED' : 'FAILED',
          createdAt: now(),
        });
        log(t, outcome === 'SUCCESS' ? 'PAYMENT_SECURED' : 'PAYMENT_ATTEMPT_FAILED', from, 'BUYER');
      } else if (op === 'dispatch') {
        const r = act(t, u.id, 'DISPATCH');
        if (!r.ok) return Promise.resolve(error(409, 'INVALID_TRANSITION', 'Not available.'));
        const from = t.status;
        t.status = r.next;
        const b = body as { carrier?: string; trackingRef?: string };
        t.carrier = b.carrier ?? null;
        t.trackingRef = b.trackingRef ?? null;
        t.otp = { code: '482913', issuedAt: now(), failed: 0 };
        log(t, 'DISPATCHED', from, 'SELLER');
      }
      return Promise.resolve(json(200, detail(t, u.id)));
    }
    if (method === 'POST' && (m = /^\/share\/([^/]+)\/(accept|decline)$/.exec(path))) {
      const t = [...txns.values()].find((x) => x.token === m![1]);
      if (!t) return Promise.resolve(error(404, 'NOT_FOUND', 'This link was not found.'));
      const r = act(t, u.id, m[2] === 'accept' ? 'ACCEPT' : 'DECLINE');
      if (!r.ok) {
        return Promise.resolve(
          t.creatorId === u.id
            ? error(403, 'FORBIDDEN', 'You created this transaction, so you cannot accept it.')
            : error(409, 'ALREADY_ACCEPTED', 'This transaction has already been accepted.'),
        );
      }
      if (m[2] === 'decline') return Promise.resolve(json(200, { status: t.status }));
      const from = t.status;
      if (t.creatorRole === 'SELLER') t.buyerId = u.id;
      else t.sellerId = u.id;
      t.status = r.next;
      log(t, 'TRANSACTION_ACCEPTED', from, t.buyerId === u.id ? 'BUYER' : 'SELLER');
      return Promise.resolve(json(200, detail(t, u.id)));
    }
    return Promise.resolve(error(404, 'NOT_FOUND', 'The requested resource was not found.'));
  };

  const fetchMock = vi.fn<typeof fetch>(handler);
  vi.stubGlobal('fetch', fetchMock);
  return { txns, requests, fetchMock };
}
