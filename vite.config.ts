import { defineConfig, loadEnv } from "vite";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    define: {
      "import.meta.env.MARKET": JSON.stringify(env.MARKET_ID || ""),
      "import.meta.env.ORACLE": JSON.stringify(env.REFLECTOR_ID || ""),
    },
    server: {
      proxy: { "/api/": "http://127.0.0.1:8787" },
      fs: {
        deny: [
          ".env",
          ".env.*",
          "**/.git/**",
          "**/.keeper-*",
          "**/.index-*.sqlite*",
          "**/*.{crt,pem}",
        ],
      },
    },
  };
});
