import { defineConfig, loadEnv } from "vite";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    define: {
      "import.meta.env.MARKET": JSON.stringify(env.MARKET_ID || ""),
      "import.meta.env.ORACLE": JSON.stringify(env.REFLECTOR_ID || ""),
    },
    server: {
      fs: {
        deny: [
          ".env",
          ".env.*",
          "**/.git/**",
          "**/.keeper-*",
          "**/*.{crt,pem}",
        ],
      },
    },
  };
});
