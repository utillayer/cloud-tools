# Cloud tools

UtilLayer's free AWS fix-it tools at https://cloud.utillayer.com. A static site: every page is prerendered HTML, and the tools run entirely in the browser.

## Layout

- `web/`: the site (Vite + TypeScript, no framework).
  - `web/index.html`, `web/<slug>/index.html`, `web/404.html`: pages. Any `index.html` in a folder under `web/` is picked up as a page and added to `sitemap.xml` (add `<meta name="robots" content="noindex">` to leave one out).
  - `web/src/tools/<slug>/`: each tool's logic as plain TypeScript modules with tests, separate from the DOM code (`page.ts`).
  - `web/src/tools.ts`: the tool list on the home page.
  - `web/src/prerender.ts`: build-time HTML for `<!--@render name arg-->` markers in pages (header, footer, example output).
  - `web/src/shared/`: layout, HTML helpers, copy buttons.
  - `web/public/`: `robots.txt` and `favicon.svg`, copied as is.
- `docs/`: the spec and the facts files every tool rule traces to.
- `infra/`, `scripts/`: hosting and deployment.

## Commands

Run from the repository root:

```sh
npm install
npm run check   # typecheck and unit tests
npm run build   # writes web/dist
```

Inside `web/`: `npm run dev`, `npm run test`, `npm run typecheck`, `npm run preview`.

## Rules

- Nothing a user pastes is sent anywhere. The only network call is the optional GitHub API lookup for public repository IDs.
- No analytics, cookies, third-party scripts or fonts. No inline scripts or styles, so the CSP can stay strict.
- Every rule a tool applies traces to its facts file in `docs/`.
