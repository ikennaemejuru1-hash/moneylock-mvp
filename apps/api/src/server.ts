import { createApp } from './app.js';
import { EnvValidationError, loadEnv, type Env } from './config/env.js';
import { createLogger } from './lib/logger.js';

let env: Env;
try {
  env = loadEnv();
} catch (error) {
  if (error instanceof EnvValidationError) {
    // Names and reasons only; values are never printed.
    console.error(error.message);
    console.error('See apps/api/.env.example for the required variables.');
    process.exit(1);
  }
  throw error;
}

const logger = createLogger(env);
const app = createApp({ env, logger });

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'MoneyLock API listening');
});

function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
