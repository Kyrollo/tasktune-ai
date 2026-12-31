import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

// Zero-dependency static guard that catches missing PascalCase JSX component/icon imports.
const tasktuneJsxPlugin = {
  rules: {
    'no-undef-jsx': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow undefined PascalCase JSX component identifiers.' },
        schema: [],
      },
      create(context) {
        function isDefinedInScope(node, name) {
          let scope = context.sourceCode?.getScope
            ? context.sourceCode.getScope(node)
            : context.getScope()
          while (scope) {
            if (scope.set && scope.set.has(name)) return true
            scope = scope.upper
          }
          return false
        }
        return {
          JSXOpeningElement(node) {
            if (node.name?.type !== 'JSXIdentifier') return
            const name = node.name.name
            if (!/^[A-Z]/.test(name)) return
            if (!isDefinedInScope(node, name)) {
              context.report({
                node: node.name,
                message: `'${name}' is not defined (missing JSX component/icon import).`,
              })
            }
          },
        }
      },
    },
  },
}

export default [
  { ignores: ['dist'] },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      'tasktune-jsx': tasktuneJsxPlugin,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      'tasktune-jsx/no-undef-jsx': 'error',
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: ['src/test/**/*.{js,jsx}', 'vite.config.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
]
