import {
  adminDisputeStatusBodySchema,
  adminDisputesQuerySchema,
  adminNoteBodySchema,
  resolveDisputeBodySchema,
  type AdminDisputeList,
} from '@moneylock/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { decodeCursor, encodeCursor } from '../data/cursor.js';
import type { DataLayer } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';
import { getAuth, requireAdmin, requireAuth } from '../middleware/auth.js';
import { idempotent } from '../middleware/idempotency.js';
import { toDisputeView } from './dto.js';

const idSchema = z.uuid();

function uuid(raw: string | string[] | undefined): string {
  const parsed = idSchema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
  return parsed.data;
}

/**
 * Admin dispute management (design 8.1). The role is loaded from the database for every request
 * (requireAdmin) and checked again inside each SQL function, so a bypassed route is still safe.
 */
export function adminRouter(deps: { data: DataLayer; env: Env }): Router {
  const { data } = deps;
  const router = Router();
  const auth: RequestHandler = requireAuth({
    data,
    requireEmailVerified: deps.env.REQUIRE_EMAIL_VERIFIED,
  });
  const once = idempotent(data);
  router.use('/admin', auth, requireAdmin);

  router.get('/admin/disputes', async (req, res) => {
    const { userId } = getAuth(res);
    const query = adminDisputesQuerySchema.parse(req.query);
    const page = await data.adminListDisputes(userId, {
      status: query.status,
      category: query.category,
      cursor: query.cursor ? decodeCursor(query.cursor) : undefined,
      limit: query.limit,
    });
    const last = page.items.at(-1);
    const out: AdminDisputeList = {
      items: page.items,
      nextCursor: page.hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
    res.json(out);
  });

  router.get('/admin/disputes/:id', async (req, res) => {
    const { userId } = getAuth(res);
    res.json(await data.adminGetCaseFile(uuid(req.params.id), userId));
  });

  router.patch('/admin/disputes/:id/status', async (req, res) => {
    const { userId } = getAuth(res);
    const id = uuid(req.params.id);
    const body = adminDisputeStatusBodySchema.parse(req.body ?? {});
    res.json(toDisputeView(await data.adminUpdateDisputeStatus(id, userId, body.status)));
  });

  router.post('/admin/disputes/:id/notes', async (req, res) => {
    const { userId } = getAuth(res);
    const id = uuid(req.params.id);
    const body = adminNoteBodySchema.parse(req.body ?? {});
    res.status(201).json(await data.adminAddNote(id, userId, body.body));
  });

  router.post('/admin/disputes/:id/resolve', once, async (req, res) => {
    const { userId } = getAuth(res);
    const id = uuid(req.params.id);
    const body = resolveDisputeBodySchema.parse(req.body ?? {});
    const resolved = await data.adminResolveDispute(id, userId, {
      outcome: body.outcome,
      resolutionSummary: body.resolutionSummary,
      internalNote: body.internalNote ? body.internalNote : undefined,
    });
    res.json(toDisputeView(resolved));
  });

  return router;
}
