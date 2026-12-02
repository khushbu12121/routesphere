import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // API payloads are validated server-side (zod); the UI consumes them loosely-typed on purpose to stay compact.
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  { ignores: [".next/**", "next-env.d.ts"] },
];
export default config;
