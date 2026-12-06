/// <reference types="vitest/config" />
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { SITE_URL } from "./site.config.ts";
import { renderers } from "./src/prerender.ts";

const root = resolve(import.meta.dirname);
const SKIP = new Set(["node_modules", "dist", "src", "public"]);

/**
 * Every `index.html` in a folder under web/ is a page, plus 404.html.
 * Adding a tool page means adding `web/<slug>/index.html`, nothing else.
 */
function discoverPages(dir = root): string[] {
  const pages: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) pages.push(...discoverPages(full));
    else if (entry.name === "index.html" || (dir === root && entry.name === "404.html")) pages.push(full);
  }
  return pages.sort();
}

/** URL path for a page file: web/about/index.html -> /about/ */
const urlPath = (file: string): string => {
  const rel = relative(root, file).split(sep).join("/");
  return "/" + rel.replace(/index\.html$/, "");
};

/**
 * Replaces `<!--@render name arg-->` markers with HTML from src/prerender.ts,
 * so the static HTML carries the same output the browser code produces.
 */
function prerender(): Plugin {
  return {
    name: "cloud-tools-prerender",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html.replace(/<!--@render\s+([\w-]+)(?:\s+([^>]*?))?\s*-->/g, (_m, name: string, arg?: string) => {
          const fn = renderers[name];
          if (!fn) throw new Error(`Unknown prerender marker: ${name}`);
          return fn(arg?.trim() ?? "");
        });
      },
    },
  };
}

/** Writes sitemap.xml from the discovered pages, skipping 404 and noindex pages. */
function sitemap(pages: string[]): Plugin {
  return {
    name: "cloud-tools-sitemap",
    apply: "build",
    generateBundle() {
      const urls = pages
        .filter((p) => !p.endsWith("404.html"))
        .filter((p) => !/<meta\s+name="robots"\s+content="[^"]*noindex/i.test(readFileSync(p, "utf8")))
        .map((p) => `  <url><loc>${SITE_URL}${urlPath(p)}</loc></url>`);
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`,
      });
    },
  };
}

const pages = discoverPages();
if (!existsSync(join(root, "404.html"))) throw new Error("web/404.html is missing");

export default defineConfig({
  root,
  appType: "mpa",
  plugins: [prerender(), sitemap(pages)],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsDir: "assets",
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    rollupOptions: {
      input: Object.fromEntries(pages.map((p) => [urlPath(p).replace(/^\/|\/$/g, "") || "home", p])),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
