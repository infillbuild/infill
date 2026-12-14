import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// No dev server of its own: in development the Infill server runs Vite in middleware mode (apps/server/src/main.ts)
// and Start's request handler renders the pages inside it.
export default defineConfig({
    plugins: [
        tanstackStart({ vite: { installDevServerMiddleware: true } }),
        react(),
        // React Compiler: memoizes components and hooks automatically. Components that break its rules are skipped (and flagged by `npm run lint`).
        babel({ presets: [reactCompilerPreset()] }),
        tailwindcss(),
    ],
    // The site's Open Graph renderer loads a native Node binary. Keep it out of the browser dependency optimizer.
    optimizeDeps: { exclude: ["@resvg/resvg-js"] },
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    // three.js dominates the main bundle and Monaco its own lazy chunk (~4 MB); big chunks are fine here.
    build: { chunkSizeWarningLimit: 4500 },
});
