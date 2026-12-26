import type { NextConfig } from "next";
export default {
  agentRules: false,
  serverExternalPackages: ["highs"],
  outputFileTracingIncludes: { "/api/**": ["./node_modules/highs/build/highs.wasm"] },
} satisfies NextConfig;
