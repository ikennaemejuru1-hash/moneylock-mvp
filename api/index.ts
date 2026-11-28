/**
 * Vercel Node.js function entry. Vercel routes /api/* here (see vercel.json) and calls the
 * exported Express app as the request handler.
 *
 * Environment variables come from the Vercel project settings. If any are missing or invalid,
 * createAppFromProcessEnv() throws at cold start with the variable names (never values).
 */
import { createAppFromProcessEnv } from '@moneylock/api';

export default createAppFromProcessEnv();
