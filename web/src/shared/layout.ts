// Site header and footer, rendered into every page at build time
// through `<!--@render header ...-->` and `<!--@render footer-->` markers.

import { BRAND_URL, CONTACT_EMAIL } from "../../site.config.ts";

const NAV = [
  { href: "/", label: "Tools", key: "home" },
  { href: "/about/", label: "About", key: "about" },
  { href: "/privacy/", label: "Privacy", key: "privacy" },
];

export function header(active: string): string {
  const links = NAV.map(
    (n) => `<li><a href="${n.href}"${n.key === active ? ' aria-current="page"' : ""}>${n.label}</a></li>`,
  ).join("");
  return `<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap site-header-inner">
    <div class="brand">
      <a class="brand-name" href="/"><img src="/favicon.svg" alt="" width="22" height="22">Cloud tools</a>
      <a class="brand-by" href="${BRAND_URL}">by UtilLayer</a>
    </div>
    <nav aria-label="Main"><ul class="nav">${links}</ul></nav>
  </div>
</header>`;
}

export function footer(): string {
  return `<footer class="site-footer">
  <div class="wrap site-footer-inner">
    <p class="footer-lead">Free AWS fix-it tools <a href="${BRAND_URL}">by UtilLayer</a>. Everything runs in your browser. Nothing you paste is sent anywhere.</p>
    <ul class="footer-links">
      <li><a href="/about/">About</a></li>
      <li><a href="/privacy/">Privacy</a></li>
      <li><a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></li>
    </ul>
  </div>
</footer>`;
}
