// Draws the link preview images (Open Graph, 1200 x 630) into web/public/og/.
// Run it again after changing a tool's name or problem in src/tools.ts:
//
//   OG_BROWSER="/path/to/chrome-or-brave" npm run og -w web
//
// It renders an HTML template with the site's own fonts and colors in a local
// Chromium browser (playwright-core downloads none) and saves a PNG per page.
// The PNGs are committed, so building and deploying don't need a browser.
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { TOOLS } from "../src/tools.ts";

const web = fileURLToPath(new URL("..", import.meta.url));
const outDir = `${web}public/og/`;
const font = (file) => readFileSync(`${web}src/fonts/${file}`).toString("base64");

const DEFAULT_BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const MARK = `<svg viewBox="132 128 248 264" width="46" height="49" aria-hidden="true"><g fill="none" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"><path d="M256 128 380 196 256 264 132 196z" fill="#2340c8" stroke="#2340c8"/><path d="M132 260 256 328 380 260" stroke="#2340c8"/><path d="M132 324 256 392 380 324" stroke="#8b9be6"/></g></svg>`;

function page({ kicker, title, mono, path }) {
  const titleClass = mono ? (title.length > 56 ? "mono long" : "mono") : "sans";
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: "Geist"; font-weight: 100 900; src: url(data:font/woff2;base64,${font("geist-latin-wght-normal.woff2")}) format("woff2"); }
@font-face { font-family: "Geist Mono"; font-weight: 100 900; src: url(data:font/woff2;base64,${font("geist-mono-latin-wght-normal.woff2")}) format("woff2"); }
* { margin: 0; box-sizing: border-box; }
html, body { width: 1200px; height: 630px; }
body { background: #f4f4f0; color: #12141a; font-family: "Geist", sans-serif; padding: 72px 80px 64px;
  display: flex; flex-direction: column; border-top: 12px solid #2340c8; }
.brand { display: flex; align-items: center; gap: 16px; font-size: 30px; font-weight: 600; letter-spacing: -0.01em; }
.brand .site { font-weight: 400; color: #3d414a; padding-left: 16px; border-left: 2px solid #c9cac4; }
main { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 22px; }
.kicker { font-size: 30px; color: #3d414a; }
h1 { text-wrap: balance; letter-spacing: -0.02em; }
h1.sans { font-size: 76px; line-height: 1.05; font-weight: 650; }
h1.mono { font-family: "Geist Mono", monospace; font-size: 54px; line-height: 1.18; font-weight: 550; letter-spacing: -0.03em; }
h1.mono.long { font-size: 46px; }
footer { display: flex; justify-content: space-between; align-items: baseline; font-size: 26px; color: #3d414a; }
footer .url { color: #2340c8; font-weight: 500; }
</style></head><body>
<div class="brand">${MARK}<span>UtilLayer</span><span class="site">Cloud tools</span></div>
<main><p class="kicker">${esc(kicker)}</p><h1 class="${titleClass}">${esc(title)}</h1></main>
<footer><span>Free. Runs in your browser.</span><span class="url">cloud.utillayer.com${esc(path)}</span></footer>
</body></html>`;
}

const images = [
  {
    file: "home.png",
    kicker: "Fix-it tools for AWS errors",
    title: "Paste an AWS error. Get the exact fix.",
    mono: false,
    path: "/",
  },
  ...TOOLS.filter((t) => t.live).map((t) => ({
    file: `${t.slug}.png`,
    kicker: t.name,
    title: `“${t.problem}”`,
    mono: true,
    path: `/${t.slug}/`,
  })),
];

const executablePath = process.env.OG_BROWSER ?? DEFAULT_BROWSERS.find((p) => existsSync(p));
if (!executablePath) {
  console.error("No Chromium browser found. Set OG_BROWSER to its executable path.");
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const img of images) {
  await tab.setContent(page(img));
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: `${outDir}${img.file}`, type: "png" });
  console.log(`og/${img.file}`);
}
await browser.close();
