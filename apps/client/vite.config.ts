import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig, loadEnv, type Plugin } from "vite";

/** Where the app is served when VITE_CLIENT_URL isn't set for the build. */
const PRODUCTION_URL = "https://prism-ai-app.onrender.com";

/**
 * Fills `%SITE_URL%` in index.html with the app's address: link previews (og:image) need
 * absolute URLs.
 */
function siteUrl(url: string): Plugin {
  return {
    name: "prism:site-url",
    transformIndexHtml: (html) => html.replaceAll("%SITE_URL%", url),
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    // Must come before react(): generates src/routeTree.gen.ts from src/routes/
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    siteUrl(
      (loadEnv(mode, process.cwd(), "VITE_")["VITE_CLIENT_URL"] || PRODUCTION_URL).replace(
        /\/+$/,
        "",
      ),
    ),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
    // Resolve workspace packages (e.g. @prism/shared) to their TypeScript source
    conditions: ["source", ...defaultClientConditions],
  },
  optimizeDeps: {
    // Pre-bundling lucide-react/dynamic (one lazy import per icon) alongside lucide-react splits
    // every icon into its own chunk, and the main lucide-react entry then pulls in all ~1,900 of
    // them on every page load. Served unbundled, its icons load only when a board shows one.
    exclude: ["lucide-react/dynamic"],
  },
  build: {
    // Fonts are never inlined. Small ones would otherwise land in the board's font stylesheet as
    // data URIs (36 files, ~87 kB gzipped), downloaded whether or not the board uses them; as
    // files, each @font-face fetches its own only when text on the board needs it.
    assetsInlineLimit: (filePath) => (/\.woff2?$/.test(filePath) ? false : undefined),
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 4173,
  },
}));
