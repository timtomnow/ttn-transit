import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'node_modules', 'public/data', 'sample-files', '.wrangler', 'worker/.wrangler'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
  {
    files: ['worker/**/*.ts'],
    languageOptions: {
      globals: { ...globals.serviceworker, ...globals.node },
    },
  },
  {
    files: ['vite.config.ts', 'vitest.config.ts', 'eslint.config.js', '*.config.{js,ts}', 'scripts/**/*.ts'],
    languageOptions: {
      globals: globals.node,
    },
  },
);
