/** Defines TypeScript linting and generated/vendor exclusions for the repository. */

const typescriptEslint = require('@typescript-eslint/eslint-plugin');

module.exports = [
    {
        ignores: ['build/**', 'dist/**', 'node_modules/**'],
    },
    ...typescriptEslint.configs['flat/recommended'],
    {
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-require-imports': 'off',
        },
    },
    {
        files: ['**/*.tsx'],
        rules: {
            '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^h$' }],
        },
    },
];
