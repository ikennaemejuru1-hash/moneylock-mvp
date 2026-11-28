/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

// Port of the local API (apps/api, PORT in apps/api/.env).
const API_DEV_TARGET = process.env.API_DEV_TARGET ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Use @moneylock/shared TypeScript source directly during dev, test and build.
    conditions: ['@moneylock/source', ...defaultClientConditions],
  },
  server: {
    port: 5173,
    // Same-origin API calls in development, matching production on Vercel.
    proxy: { '/api': { target: API_DEV_TARGET, changeOrigin: false } },
  },
  build: {
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
});
