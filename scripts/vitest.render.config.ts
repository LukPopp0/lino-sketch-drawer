import { defineConfig } from 'vitest/config';

// Separate config for the reference-render scripts: not part of `npm test`.
export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 600000,
    include: ['scripts/**/*.render.ts'],
  },
});
