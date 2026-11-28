import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@codeatlas/source'],
  },
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'packages/*/tests/**/*.test.ts',
      'apps/*/src/**/*.test.{ts,tsx}',
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'fixtures/**',
    ],
    environment: 'node',
  },
});
