import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/.next-*/**',
      '**/.vite/**',
      '**/out/**',
      '**/node_modules/**',
      '**/payload-types.ts',
      '**/importMap.js',
      '**/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mjs,js}'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        window: 'readonly',
        document: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  // The CommonJS packaging entry loads local build helpers synchronously.
  {
    files: ['apps/electron/electron-builder.config.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': ['error', { allow: ['^\\./'] }],
    },
  },
  // Product surfaces share the workspace UI primitives.
  {
    files: ['apps/cloud/src/app/(frontend)/**/*.tsx', 'apps/cloud/src/components/**/*.tsx'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "JSXOpeningElement[name.type='JSXIdentifier'][name.name=/^(button|input|select|textarea)$/]",
        message: 'Use @solipaw/ui primitives instead of native controls.',
      }],
    },
  },
)
