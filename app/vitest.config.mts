import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const UI_TESTS = ['tests/unit/ui/**/*.test.{ts,tsx}', 'src/ui/**/*.test.{ts,tsx}'];

export default defineConfig({
  resolve: {
    alias: {
      '@core': resolve(import.meta.dirname, 'src/core'),
      '@shared': resolve(import.meta.dirname, 'src/shared'),
      '@ui': resolve(import.meta.dirname, 'src/ui'),
    },
  },
  test: {
    pool: 'forks',
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['tests/unit/**/*.test.ts', 'src/**/*.test.ts'],
          exclude: UI_TESTS,
          environment: 'node',
        },
      },
      {
        // Renderer components (UI kit, reports): jsdom + Testing Library.
        extends: true,
        test: {
          name: 'ui',
          include: UI_TESTS,
          environment: 'jsdom',
          setupFiles: ['tests/unit/ui/setup.ts'],
          css: false,
        },
      },
    ],
  },
});
