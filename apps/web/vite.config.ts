import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// No dev server of its own: in development the Infill server runs Vite in middleware mode (apps/server/src/main.ts)
// and Start's request handler renders the pages inside it.
export default defineConfig({
  plugins: [tanstackStart({ vite: { installDevServerMiddleware: true } }), react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // three.js dominates the main bundle and Monaco its own lazy chunk (~4 MB); big chunks are fine here.
  build: { chunkSizeWarningLimit: 4500 },
});
