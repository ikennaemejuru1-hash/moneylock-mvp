import {
  canRaiseDispute,
  nextActionFor,
  transition,
  type DisputeCategory,
  type DisputeStatus,
  type DisputeView,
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
  role?: 'admin';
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
  payments: { reference: string; status: 'FAILED' | 'SECURED' | 'RELEASED'; createdAt: string }[];
  evidence: TransactionDetail['evidence'];
  pending: Map<
    string,
    { fileName: string; mimeType: string; sizeBytes: number; context: 'INSPECTION' | 'DISPUTE' }
  >;
  dispute: {
    id: string;
    reference: string;
    raisedBy: string;
    status: DisputeStatus;
    category: DisputeCategory;
    description: string;
    createdAt: string;
    statements: DisputeView['statements'];
    evidence: DisputeView['evidence'];
    adminNotes: { id: string; authorName: string; body: string; createdAt: string }[];
    outcome: DisputeView['outcome'];
    resolutionSummary: string | null;
  } | null;
  preDisputeStatus: TxnStatus | null;
  completedAt: string | null;
  carrier: string | null;
  trackingRef: string | null;
  otp: { code: string; issuedAt: string; failed: number } | null;
  inspection: 'AS_EXPECTED' | 'PROBLEM_REPORTED' | null;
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
    const payment =
      t.payments.find((p) => p.status === 'SECURED' || p.status === 'RELEASED') ??
      t.payments.at(-1);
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
      inspectionResult: t.inspection,
      inspectedAt: null,
      completedAt: t.completedAt,
      evidence: t.evidence,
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
      dispute: t.dispute
        ? {
            id: t.dispute.id,
            reference: t.dispute.reference,
            status: t.dispute.status,
            category: t.dispute.category,
            outcome: t.dispute.outcome,
            raisedByRole: t.buyerId === t.dispute.raisedBy ? 'BUYER' : 'SELLER',
            createdAt: t.dispute.createdAt,
          }
        : null,
      timeline: t.timeline,
    };
  }

  function disputeView(t: Txn, userId: string): DisputeView {
    const d = t.dispute!;
    return {
      id: d.id,
      reference: d.reference,
      transactionId: t.id,
      transactionReference: `ML-${t.id.toUpperCase().padEnd(8, 'X').slice(0, 8)}`,
      transactionTitle: String(t.body.title),
      amountKobo: Number(t.body.amountKobo),
      currency: 'NGN',
      transactionStatus: t.status,
      raisedByRole: t.buyerId === d.raisedBy ? 'BUYER' : 'SELLER',
      myRole: t.buyerId === userId ? 'BUYER' : t.sellerId === userId ? 'SELLER' : null,
      category: d.category,
      description: d.description,
      status: d.status,
      outcome: d.outcome,
      resolutionSummary: d.resolutionSummary,
      resolvedAt: d.status === 'RESOLVED' ? d.createdAt : null,
      createdAt: d.createdAt,
      updatedAt: d.createdAt,
      statements: d.statements,
      evidence: d.evidence,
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
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ method, path: path + url.search, headers, body });

    if (method === 'PUT' && url.hostname === 'storage.test') {
      return Promise.resolve(json(200, { Key: 'ok' }));
    }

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
          role: u.role ?? 'user',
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
        evidence: [],
        pending: new Map(),
        dispute: null,
        preDisputeStatus: null,
        completedAt: null,
        carrier: null,
        trackingRef: null,
        otp: null,
        inspection: null,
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
    if (path.startsWith('/admin/')) {
      if (u.role !== 'admin') return Promise.resolve(error(403, 'FORBIDDEN', 'No access.'));
      const all = [...txns.values()].filter((x) => x.dispute);
      if (method === 'GET' && path === '/admin/disputes') {
        const status = url.searchParams.get('status');
        const category = url.searchParams.get('category');
        const items = all
          .filter((x) => !status || x.dispute!.status === status)
          .filter((x) => !category || x.dispute!.category === category)
          .map((x) => ({
            id: x.dispute!.id,
            reference: x.dispute!.reference,
            transactionId: x.id,
            transactionReference: `ML-${x.id.toUpperCase().padEnd(8, 'X').slice(0, 8)}`,
            title: String(x.body.title),
            amountKobo: Number(x.body.amountKobo),
            category: x.dispute!.category,
            status: x.dispute!.status,
            raisedByRole: x.buyerId === x.dispute!.raisedBy ? 'BUYER' : 'SELLER',
            createdAt: x.dispute!.createdAt,
            updatedAt: x.dispute!.createdAt,
          }));
        return Promise.resolve(json(200, { items, nextCursor: null }));
      }
      const am = /^\/admin\/disputes\/([^/]+)(?:\/(status|notes|resolve))?$/.exec(path);
      const t = all.find((x) => x.dispute!.id === am?.[1]);
      if (!am || !t) return Promise.resolve(error(404, 'NOT_FOUND', 'Not found.'));
      const d = t.dispute!;
      if (!am[2]) {
        return Promise.resolve(
          json(200, {
            dispute: disputeView(t, u.id),
            transaction: {
              id: t.id,
              reference: `ML-${t.id.toUpperCase().padEnd(8, 'X').slice(0, 8)}`,
              title: String(t.body.title),
              description: String(t.body.description ?? ''),
              amountKobo: Number(t.body.amountKobo),
              status: t.status,
              preDisputeStatus: t.preDisputeStatus,
              deliveryMethod: t.body.deliveryMethod,
              carrier: t.carrier,
              trackingRef: t.trackingRef,
              inspectionResult: t.inspection,
              payment: detail(t, t.buyerId ?? u.id).payment,
              createdAt: d.createdAt,
            },
            buyer: { name: nameOf(t.buyerId), email: 'bola@example.com' },
            seller: { name: nameOf(t.sellerId), email: 'sam@example.com' },
            evidence: [...t.evidence, ...d.evidence],
            adminNotes: d.adminNotes,
            timeline: t.timeline.map((e) => ({
              ...e,
              actorType: 'USER',
              visibility: 'PARTIES',
            })),
          }),
        );
      }
      if (am[2] === 'status') {
        d.status = (body as { status: DisputeStatus }).status;
        return Promise.resolve(json(200, disputeView(t, u.id)));
      }
      if (am[2] === 'notes') {
        const note = {
          id: crypto.randomUUID(),
          authorName: u.name,
          body: (body as { body: string }).body,
          createdAt: now(),
        };
        d.adminNotes.push(note);
        return Promise.resolve(json(201, note));
      }
      if (d.status === 'RESOLVED') {
        return Promise.resolve(error(409, 'INVALID_TRANSITION', 'Already resolved.'));
      }
      const b = body as { outcome: NonNullable<DisputeView['outcome']>; resolutionSummary: string };
      d.status = 'RESOLVED';
      d.outcome = b.outcome;
      d.resolutionSummary = b.resolutionSummary;
      const from = t.status;
      t.status =
        b.outcome === 'RELEASE_TO_SELLER'
          ? 'COMPLETED'
          : b.outcome === 'REFUND_TO_BUYER'
            ? 'REFUNDED'
            : (t.preDisputeStatus ?? 'DELIVERED');
      log(t, 'DISPUTE_RESOLVED', from, null);
      return Promise.resolve(json(200, disputeView(t, u.id)));
    }
    if (method === 'POST' && (m = /^\/transactions\/([^/]+)\/disputes$/.exec(path))) {
      const t = txns.get(m[1]!);
      if (!t || (t.buyerId !== u.id && t.sellerId !== u.id)) {
        return Promise.resolve(error(404, 'NOT_FOUND', 'The requested resource was not found.'));
      }
      const role: PartyRole = t.buyerId === u.id ? 'BUYER' : 'SELLER';
      if (t.dispute) return Promise.resolve(error(409, 'ACTIVE_DISPUTE', 'A dispute is open.'));
      if (!canRaiseDispute(t.status, role)) {
        return Promise.resolve(error(409, 'INVALID_TRANSITION', 'Not available.'));
      }
      const b = body as { category: DisputeCategory; description: string };
      const from = t.status;
      t.preDisputeStatus = from;
      t.status = 'DISPUTED';
      t.dispute = {
        id: crypto.randomUUID(),
        reference: 'DSP-ABC234',
        raisedBy: u.id,
        status: 'OPEN',
        category: b.category,
        description: b.description,
        createdAt: now(),
        statements: [],
        evidence: [],
        adminNotes: [],
        outcome: null,
        resolutionSummary: null,
      };
      log(t, 'DISPUTE_RAISED', from, role);
      return Promise.resolve(json(201, disputeView(t, u.id)));
    }
    if ((m = /^\/disputes\/([^/]+)(?:\/(statements))?$/.exec(path))) {
      const t = [...txns.values()].find((x) => x.dispute?.id === m![1]);
      if (!t || (t.buyerId !== u.id && t.sellerId !== u.id)) {
        return Promise.resolve(error(404, 'NOT_FOUND', 'The requested resource was not found.'));
      }
      if (m[2] === 'statements') {
        t.dispute!.statements.push({
          id: crypto.randomUUID(),
          authorRole: t.buyerId === u.id ? 'BUYER' : 'SELLER',
          body: (body as { body: string }).body,
          createdAt: now(),
        });
        return Promise.resolve(json(201, disputeView(t, u.id)));
      }
      return Promise.resolve(json(200, disputeView(t, u.id)));
    }
    if ((m = /^\/transactions\/([^/]+)\/(inspection|final-acceptance|evidence)$/.exec(path))) {
      const t = txns.get(m[1]!);
      if (!t || (t.buyerId !== u.id && t.sellerId !== u.id)) {
        return Promise.resolve(error(404, 'NOT_FOUND', 'The requested resource was not found.'));
      }
      if (m[2] === 'evidence' && (body as { context?: string }).context === 'DISPUTE') {
        if (!t.dispute) return Promise.resolve(error(409, 'INVALID_TRANSITION', 'Not available.'));
        const b = body as { fileName: string; mimeType: string; sizeBytes: number };
        const evidenceId = crypto.randomUUID();
        t.pending.set(evidenceId, { ...b, context: 'DISPUTE' });
        return Promise.resolve(
          json(201, {
            evidenceId,
            uploadUrl: `https://storage.test/upload/${t.id}/${evidenceId}`,
            expiresInSeconds: 7200,
          }),
        );
      }
      if (t.buyerId !== u.id) return Promise.resolve(error(403, 'FORBIDDEN', 'Not allowed.'));
      if (t.status !== 'DELIVERED') {
        return Promise.resolve(error(409, 'INVALID_TRANSITION', 'Not available.'));
      }
      if (m[2] === 'inspection') {
        t.inspection = (body as { result: 'AS_EXPECTED' | 'PROBLEM_REPORTED' }).result;
        log(t, 'INSPECTION_RECORDED', 'DELIVERED', 'BUYER');
        return Promise.resolve(json(200, detail(t, u.id)));
      }
      if (m[2] === 'evidence') {
        const b = body as { fileName: string; mimeType: string; sizeBytes: number };
        const evidenceId = crypto.randomUUID();
        t.pending.set(evidenceId, { ...b, context: 'INSPECTION' });
        return Promise.resolve(
          json(201, {
            evidenceId,
            uploadUrl: `https://storage.test/upload/${t.id}/${evidenceId}`,
            expiresInSeconds: 7200,
          }),
        );
      }
      if (t.inspection !== 'AS_EXPECTED') {
        return Promise.resolve(error(409, 'INSPECTION_REQUIRED', 'Inspection answer needed.'));
      }
      const r = transition(
        t.status,
        'FINAL_ACCEPT',
        { role: 'BUYER', isCreator: false },
        { inspection: t.inspection },
      );
      t.status = r.next;
      for (const p of t.payments) if (p.status === 'SECURED') p.status = 'RELEASED';
      t.completedAt = now();
      log(t, 'FINAL_ACCEPTANCE', 'DELIVERED', 'BUYER');
      return Promise.resolve(json(200, detail(t, u.id)));
    }
    if ((m = /^\/evidence\/([^/]+)\/(complete|url)$/.exec(path))) {
      const all = [...txns.values()];
      if (m[2] === 'url') {
        const owner = all.find(
          (x) =>
            x.evidence.some((e) => e.id === m![1]) ||
            x.dispute?.evidence.some((e) => e.id === m![1]),
        );
        if (!owner || (owner.buyerId !== u.id && owner.sellerId !== u.id)) {
          return Promise.resolve(error(404, 'NOT_FOUND', 'The requested resource was not found.'));
        }
        return Promise.resolve(
          json(200, { url: `https://storage.test/view/${m[1]}?token=x`, expiresInSeconds: 300 }),
        );
      }
      const owner = all.find((x) => x.pending.has(m![1]!));
      const meta = owner?.pending.get(m[1]!);
      if (!owner || !meta) return Promise.resolve(error(404, 'NOT_FOUND', 'Not found.'));
      owner.pending.delete(m[1]!);
      const item = {
        id: m[1]!,
        context: meta.context,
        fileName: meta.fileName,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
        uploaderRole: 'BUYER' as const,
        createdAt: now(),
      };
      if (meta.context === 'DISPUTE') owner.dispute?.evidence.push(item);
      else owner.evidence.push(item);
      return Promise.resolve(json(200, item));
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
        t.updatedAt = now();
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
