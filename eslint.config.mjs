import tseslint from "typescript-eslint";

// Correctness-only baseline. No formatting rewrite and no disabled build lint
// masquerading as validation. TS semantic checks remain in tsc --noEmit.
export default [
  { ignores: ["**/node_modules/**", ".next/**", "next-env.d.ts"] },
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } } },
    rules: {
      "no-async-promise-executor": "error",
      "no-constant-binary-expression": "error",
      "no-dupe-keys": "error",
      "no-unsafe-finally": "error",
      "no-unreachable": "error",
      "constructor-super": "error",
      "valid-typeof": "error",
    },
  },
];
