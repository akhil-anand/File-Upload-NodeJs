import js from '@eslint/js'
import globals from 'globals'
import prettier from 'eslint-config-prettier'
export default [
  { ignores: ['coverage/**', 'dist/**'] },
  js.configs.recommended,
  { languageOptions: { globals: globals.nodeBuiltin } },
  prettier,
]
