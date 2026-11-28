import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@moneylock/source'],
  },
  ssr: {
    resolve: {
      conditions: ['@moneylock/source'],
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
