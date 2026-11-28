import {
  EVIDENCE_MIME_TYPES,
  EVIDENCE_VIEW_URL_SECONDS,
  evidenceRequestBodySchema,
  type EvidenceItem,
  type EvidenceUpload,
  type EvidenceView,
} from '@moneylock/shared';
import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import type { DataLayer } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';
import { getAuth, requireAuth } from '../middleware/auth.js';

/** Supabase signed upload URLs stay valid for two hours. */
const UPLOAD_URL_SECONDS = 7200;

const idSchema = z.uuid();

function uuid(raw: string | string[] | undefined): string {
  const parsed = idSchema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
  return parsed.data;
}

/**
 * Evidence uploads (design 7). Files go straight from the browser to a private bucket through a
 * signed URL. Type and size are checked before the URL is issued and again on the stored object.
 */
export function evidenceRouter(deps: { data: DataLayer; env: Env }): Router {
  const { data } = deps;
  const router = Router();
  const auth: RequestHandler = requireAuth({
    data,
    requireEmailVerified: deps.env.REQUIRE_EMAIL_VERIFIED,
  });

  router.post('/transactions/:id/evidence', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const txn = uuid(req.params.id);
    const body = evidenceRequestBodySchema.parse(req.body ?? {});
    const evidenceId = randomUUID();
    const ext = EVIDENCE_MIME_TYPES[body.mimeType].ext;
    const storagePath = `${txn}/${evidenceId}.${ext}`;
    // Party, role, state, type, size and count are all enforced here, before any URL exists.
    await data.registerEvidence(txn, userId, {
      evidenceId,
      context: body.context,
      fileName: body.fileName,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
      storagePath,
    });
    const out: EvidenceUpload = {
      evidenceId,
      uploadUrl: await data.createEvidenceUploadUrl(storagePath),
      expiresInSeconds: UPLOAD_URL_SECONDS,
    };
    res.status(201).json(out);
  });

  router.post('/evidence/:id/complete', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const id = uuid(req.params.id);
    z.strictObject({}).parse(req.body ?? {});
    const access = await data.getEvidenceAccess(id, userId, 'COMPLETE');
    const stored = await data.statEvidenceObject(access.storagePath);
    const matches =
      stored !== null &&
      stored.sizeBytes === access.sizeBytes &&
      stored.mimeType.toLowerCase() === access.mimeType;
    if (!matches) {
      if (stored) await data.removeEvidenceObject(access.storagePath);
      await data.markEvidenceAvailable(id, userId, false);
      throw new AppError(
        422,
        'VALIDATION_FAILED',
        stored
          ? 'The uploaded file did not match its declared type and size, so it was rejected.'
          : 'No file was uploaded. Please try again.',
      );
    }
    const done = await data.markEvidenceAvailable(id, userId, true);
    const item: EvidenceItem = {
      id: done.id,
      context: done.context,
      fileName: done.fileName,
      mimeType: done.mimeType,
      sizeBytes: done.sizeBytes,
      uploaderRole: done.uploaderRole,
      createdAt: done.createdAt,
    };
    res.json(item);
  });

  router.get('/evidence/:id/url', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const access = await data.getEvidenceAccess(uuid(req.params.id), userId, 'VIEW');
    const out: EvidenceView = {
      url: await data.createEvidenceViewUrl(access.storagePath, EVIDENCE_VIEW_URL_SECONDS),
      expiresInSeconds: EVIDENCE_VIEW_URL_SECONDS,
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json(out);
  });

  return router;
}
