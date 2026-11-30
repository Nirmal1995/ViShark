// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '.logs/**',
    ],
  },
  js.configs.recommended,
  // Type-aware rules catch real bugs in async Express code
  // (floating promises, promises passed where callbacks are expected).
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: {
          allowDefaultProject: ['*.js'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'always'],
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // The WordPress theme's editor script runs in the browser, on
    // WordPress's globals (ADR-056).
    files: ['wordpress/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // The web app runs in the browser; the hooks rules catch stale closures
    // and hooks called conditionally.
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // Supertest response bodies are untyped JSON; asserting on them is the point of the test.
    files: ['**/*.test.ts', '**/tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
    },
  },
  {
    // Executed by mongosh inside the MongoDB container, not by Node.
    files: ['docker/infra/mongo-*.js'],
    languageOptions: {
      globals: { db: 'readonly', print: 'readonly' },
    },
  },
  // Must be last: turns off rules that conflict with Prettier formatting.
  prettier,
);
