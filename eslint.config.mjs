import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "react/no-unescaped-entities": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/static-components": "warn",
      "prefer-const": "warn",
    },
  },
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "docs-site/**",
      "next-env.d.ts",
      "public/**",
    ],
  },
];

export default eslintConfig;
