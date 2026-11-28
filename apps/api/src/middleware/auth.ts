import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { DataLayer, Profile } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';

export interface AuthContext {
  userId: string;
  profile: Profile;
  emailVerified: boolean;
}

const AUTH_KEY = 'auth';

export function getAuth(res: Response): AuthContext {
  const auth = res.locals[AUTH_KEY] as AuthContext | undefined;
  if (!auth) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  return auth;
}

export interface RequireAuthOptions {
  data: DataLayer;
  requireEmailVerified: boolean;
  /** Endpoints such as GET /me must work for unverified users so the UI can prompt them. */
  allowUnverified?: boolean;
}

function bearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const match = /^Bearer ([A-Za-z0-9._~+/=-]+)$/.exec(header);
  return match?.[1];
}

/** Verifies the bearer token, loads the profile and attaches it to res.locals. */
export function requireAuth(options: RequireAuthOptions): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    void (async () => {
      const token = bearerToken(req);
      if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');

      const user = await options.data.verifyAccessToken(token);
      if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Your session is invalid or expired.');

      const profile = await options.data.getProfile(user.id);
      if (!profile)
        throw new AppError(401, 'UNAUTHENTICATED', 'Your session is invalid or expired.');

      if (options.requireEmailVerified && !options.allowUnverified && !user.emailVerified) {
        throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email address to continue.');
      }

      res.locals[AUTH_KEY] = {
        userId: user.id,
        profile,
        emailVerified: user.emailVerified,
      } satisfies AuthContext;
      next();
    })().catch(next);
  };
}

/** Must run after requireAuth. The role comes from the database profile, never from the token. */
export const requireAdmin: RequestHandler = (_req, res, next) => {
  try {
    if (getAuth(res).profile.role !== 'admin') {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this resource.');
    }
    next();
  } catch (error) {
    next(error);
  }
};
