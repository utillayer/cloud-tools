// Site header and footer, rendered into every page at build time
// through `<!--@render header ...-->` and `<!--@render footer-->` markers.

import { BRAND_URL, CONTACT_EMAIL } from "../../site.config.ts";

const NAV = [
  { href: "/", label: "Tools", key: "home" },
  { href: "/about/", label: "About", key: "about" },
  { href: "/privacy/", label: "Privacy", key: "privacy" },
];

/** The UtilLayer mark (brand/utillayer-org-icon.svg without its background). Colors come from CSS. */
const MARK = `<svg class="mark" viewBox="106 110 300 300" width="22" height="22" aria-hidden="true" focusable="false"><g fill="none" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"><path class="mark-top" d="M256 128 380 196 256 264 132 196z"/><path class="mark-mid" d="M132 260 256 328 380 260"/><path class="mark-low" d="M132 324 256 392 380 324"/></g></svg>`;

const BRAND_HOME = `${BRAND_URL}/`;

export function header(active: string): string {
  const links = NAV.map(
    (n) => `<li><a href="${n.href}"${n.key === active ? ' aria-current="page"' : ""}>${n.label}</a></li>`,
  ).join("");
  return `<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap site-header-inner">
    <div class="lockup">
      <a class="lockup-brand" href="${BRAND_HOME}">${MARK}<span>UtilLayer</span></a>
      <span class="lockup-divider" aria-hidden="true"></span>
      <a class="lockup-product" href="/">Cloud tools</a>
    </div>
    <nav aria-label="Main"><ul class="nav">${links}</ul></nav>
  </div>
</header>`;
}

export function footer(): string {
  return `<footer class="site-footer">
  <div class="wrap site-footer-inner">
    <div class="footer-credit">
      <a class="credit" href="${BRAND_HOME}">${MARK}<span>A UtilLayer product</span></a>
      <p class="footer-lead">Free AWS fix-it tools. Everything runs in your browser and nothing you paste is sent anywhere.</p>
    </div>
    <nav aria-label="Footer">
      <ul class="footer-links">
        <li><a href="/">All tools</a></li>
        <li><a href="/about/">About</a></li>
        <li><a href="/privacy/">Privacy</a></li>
        <li><a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></li>
      </ul>
    </nav>
  </div>
</footer>`;
}
