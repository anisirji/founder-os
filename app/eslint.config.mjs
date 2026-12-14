import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';

const restrict = (patterns) => [
  'error',
  { patterns: patterns.map(([group, message]) => ({ group, message, allowTypeImports: true })) },
];

export default tseslint.config(
  { ignores: ['out/**', 'dist/**', '.tmp/**', 'node_modules/**', 'src/ui/components/ui/**', 'scripts/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  // Renderer: React rules + no main-process code at runtime (type imports are fine).
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': 'off',
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': restrict([
        [
          ['@core/*', '**/core/**'],
          'Renderer must not import main-process code. Call a command via lib/ani or a query hook.',
        ],
        [
          ['electron', 'node:*', 'better-sqlite3', 'drizzle-orm', 'drizzle-orm/*'],
          'Renderer is sandboxed: no Node/Electron/DB.',
        ],
      ]),
    },
  },
  // Live demo backend (GitHub Pages build only): the real core runs IN the page over SQLite wasm, so this one
  // folder may import core at runtime. Nothing else in the renderer imports it (install.ts loads it lazily, and
  // only in the VITE_DEMO build). No Node/Electron built-ins: those resolve to src/ui/demo/shims.
  {
    files: ['src/ui/demo/backend/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': restrict([
        [['electron', 'node:*'], 'The demo backend runs in the browser: no Node/Electron.'],
      ]),
    },
  },
  // Core: plain Node, testable without Electron.
  {
    files: ['src/core/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': restrict([
        [['electron'], "src/core must not import 'electron'. Use getPlatform() (src/core/platform)."],
        [['react', 'react-dom', '@ui/*', '**/ui/**'], 'src/core must not import UI code.'],
      ]),
    },
  },
  // Shared: types and plain data only.
  {
    files: ['src/shared/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': restrict([
        [
          ['@core/*', '@ui/*', 'electron', 'node:*', '**/core/**', '**/ui/**'],
          'src/shared is type-only glue.',
        ],
      ]),
    },
  },
);
