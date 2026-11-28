import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@codeatlas/source'],
  },
  test: {
    environment: 'node',
  },
});
