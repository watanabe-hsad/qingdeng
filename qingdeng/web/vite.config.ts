import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4090",
        changeOrigin: true,
      },
      "/static": {
        target: "http://127.0.0.1:4090",
        changeOrigin: true,
      },
      "/math-data": {
        target: "http://127.0.0.1:4090",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-dom/client"],
          "vendor-rich": ["katex", "marked", "dompurify"],
        },
      },
    },
  },
});
