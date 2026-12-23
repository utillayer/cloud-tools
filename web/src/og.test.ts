import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TOOLS } from "./tools.ts";

// Link preview images are drawn by `npm run og` into public/og/ and committed.
const web = fileURLToPath(new URL("..", import.meta.url));

describe("link preview images", () => {
  for (const tool of TOOLS.filter((t) => t.live)) {
    it(`${tool.slug} has its image and tags`, () => {
      const html = readFileSync(`${web}${tool.slug}/index.html`, "utf8");
      expect(html).toContain(`<meta property="og:image" content="https://cloud.utillayer.com/og/${tool.slug}.png">`);
      expect(html).toContain(`<meta name="twitter:card" content="summary_large_image">`);
      expect(existsSync(`${web}public/og/${tool.slug}.png`)).toBe(true);
    });
  }

  it("home page has its image", () => {
    expect(readFileSync(`${web}index.html`, "utf8")).toContain("https://cloud.utillayer.com/og/home.png");
    expect(existsSync(`${web}public/og/home.png`)).toBe(true);
  });
});
