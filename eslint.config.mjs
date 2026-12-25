import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "web/public/**",
      "**/generated/**",
    ],
  },
  {
    files: ["backend/src/**/*.{js,cjs,mjs}", "backend/test/**/*.{js,cjs,mjs}"],
    ...js.configs.recommended,
    languageOptions: { globals: globals.node },
    rules: {
      ...js.configs.recommended.rules,
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ["web/src/**/*.{ts,tsx}", "app/{api,shared,web}/**/*.{ts,tsx}"],
  })),
  {
    files: ["web/src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["app/{api,shared,web}/**/*.{ts,tsx}", "app/{scripts,e2e}/**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ["app/{api,shared,web}/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    /* Database rows and foreign JSON enter here and are checked by hand; tests read answers loosely. */
    files: ["app/api/**/*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
];
