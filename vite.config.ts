import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  root: resolve("src/ui"),
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    fs: {
      allow: [resolve(".")],
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
  },
  build: {
    target: "esnext",
    outDir: resolve("dist"),
    emptyOutDir: true,
  },
  worker: {
    format: "es",
  },
});
