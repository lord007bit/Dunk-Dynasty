import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '.github-resources/**', 'docs/**', 'assets/**', 'logs/**', 'public/**', '**/*.mjs'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/sim/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['node:*', 'fs', 'path', 'os', 'perf_hooks', 'worker_threads'], message: 'packages/sim must stay isomorphic & pure (no platform APIs)' }] }],
      'no-restricted-properties': ['error', { object: 'Math', property: 'random', message: 'packages/sim must be deterministic — use the seeded Rng from quant.ts, never Math.random()' }],
    },
  },
  {
    files: ['packages/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['node:*', 'fs', 'path', 'perf_hooks', '@dd/client', '@dd/server', '@dd/sim', '@dd/tools'], message: 'engine must stay platform-pure & game-agnostic (dependency law)' }] }],
    },
  },
  {
    files: ['packages/client/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@dd/server', 'node:*'], message: 'client must not import server or node APIs' }] }],
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      'prefer-const': 'warn',
    },
  },
);
