import type { Express } from 'express';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';

export { createApp, type AppOptions } from './app.js';
export { loadEnv, EnvValidationError, type Env } from './config/env.js';

/** Builds the app from process.env. Throws EnvValidationError if configuration is invalid. */
export function createAppFromProcessEnv(): Express {
  return createApp({ env: loadEnv() });
}
