import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// No dev server of its own: in development the Infill server runs Vite in middleware mode (apps/server/src/main.ts).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // three.js dominates the main bundle and Monaco its own lazy chunk (~4 MB); it is a local app, so big chunks are fine.
  build: {
    chunkSizeWarningLimit: 4500,
    // Two pages: the app, and the headless render page the server drives for agent renders.
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        render: fileURLToPath(new URL("./render.html", import.meta.url)),
      },
    },
  },
});
