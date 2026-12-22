import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Creates a strict flat ESLint configuration for FUN CODE packages and apps.
 * Prohibits untyped `any` across all TypeScript files.
 */
export function createEslintConfig({
  tsconfigRootDir,
  environment = 'node',
  ignores = ['dist/**', 'build/**', 'node_modules/**', 'coverage/**', '.git/**'],
} = {}) {
  return tseslint.config(
    { ignores },
    js.configs.recommended,
    ...tseslint.configs.strictTypeChecked,
    {
      files: ['**/*.ts', '**/*.tsx'],
      languageOptions: {
        globals: environment === 'browser' ? globals.browser : globals.node,
        parserOptions: {
          projectService: true,
          tsconfigRootDir,
        },
      },
      rules: {
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-unsafe-assignment': 'error',
        '@typescript-eslint/no-unsafe-call': 'error',
        '@typescript-eslint/no-unsafe-member-access': 'error',
        '@typescript-eslint/no-unsafe-return': 'error',
        '@typescript-eslint/no-extraneous-class': [
          'error',
          { allowWithDecorator: true },
        ],
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        '@typescript-eslint/restrict-template-expressions': [
          'error',
          { allowNumber: true, allowBoolean: true },
        ],
      },
    },
    {
      files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
      ...tseslint.configs.disableTypeChecked,
      languageOptions: {
        globals: globals.node,
      },
    },
  );
}

export default createEslintConfig({
  tsconfigRootDir: import.meta.dirname,
});
