import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['out/**', 'node_modules/**', '.vscode-test/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-debugger': 'error',
      eqeqeq: 'error',
      curly: ['error', 'multi-line'],
      '@typescript-eslint/no-floating-promises': 'off',
      // AGENTS.md rule 3: log through the Logger; no non-null assertions.
      'no-console': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
    },
  },
  {
    // The test launcher runs outside the extension host, before any Logger exists.
    files: ['src/test/runTest.ts'],
    rules: { 'no-console': 'off' },
  },
);
