import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    chunkSizeWarningLimit: 3200
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    hmr: false
  },
  preview: {
    host: "127.0.0.1",
    port: 4173
  }
});
