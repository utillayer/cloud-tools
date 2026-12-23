// Site header and footer, rendered into every page at build time
// through `<!--@render header ...-->` and `<!--@render footer-->` markers.

import { BRAND_URL, CONTACT_EMAIL } from "../../site.config.ts";
import { icon } from "./icons.ts";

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
      <a class="lockup-brand" href="${BRAND_HOME}" translate="no">${MARK}<span>UtilLayer</span></a>
      <span class="lockup-divider" aria-hidden="true"></span>
      <a class="lockup-product" href="/" translate="no">Cloud tools</a>
    </div>
    <nav aria-label="Main"><ul class="nav">${links}</ul></nav>
  </div>
</header>`;
}

export function footer(): string {
  return `<footer class="site-footer">
  <div class="wrap site-footer-inner">
    <div class="footer-about">
      <a class="lockup-brand" href="${BRAND_HOME}" translate="no">${MARK}<span>UtilLayer</span></a>
      <p class="footer-lead">Free tools for AWS errors. They run in your browser, and nothing you paste is sent anywhere.</p>
    </div>
    <nav class="footer-nav" aria-label="Footer">
      <div class="footer-group">
        <h2 class="footer-heading">Cloud tools</h2>
        <ul>
          <li><a href="/">All tools</a></li>
          <li><a href="/about/">About</a></li>
          <li><a href="/privacy/">Privacy</a></li>
          <li><a href="https://github.com/utillayer/cloud-tools">Source code${icon("arrow-up-right")}</a></li>
        </ul>
      </div>
      <div class="footer-group">
        <h2 class="footer-heading">Contact</h2>
        <ul>
          <li><a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></li>
          <li><a href="${BRAND_HOME}" translate="no">utillayer.com${icon("arrow-up-right")}</a></li>
        </ul>
      </div>
    </nav>
    <p class="footer-legal"><a href="${BRAND_HOME}">A <span translate="no">UtilLayer</span> product</a>. No accounts, cookies or analytics.</p>
  </div>
</footer>`;
}
