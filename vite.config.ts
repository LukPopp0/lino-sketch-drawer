import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  base: '/lino-sketch-drawer/',
  plugins: [svelte()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@techstark/opencv-js'] },
  test: {
    environment: 'node',
    testTimeout: 30000,
    include: ['tests/**/*.test.ts'],
    passWithNoTests: true,
  },
});
