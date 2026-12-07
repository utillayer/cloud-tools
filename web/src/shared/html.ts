// Tiny HTML string helpers shared by build-time prerendering and browser code.
// Everything that comes from user input goes through `esc`.

export function esc(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escapes text and turns `backtick spans` into <code translate="no"> elements. */
export function richText(text: string): string {
  return text
    .split(/(`[^`]+`)/g)
    .map((part) => (part.startsWith("`") && part.endsWith("`") && part.length > 1 ? `<code translate="no">${esc(part.slice(1, -1))}</code>` : esc(part)))
    .join("");
}

let counter = 0;
/** Stable-enough unique IDs for code blocks rendered on one page. */
// Build-time and browser IDs use different prefixes so they never collide.
const scope = typeof window === "undefined" ? "b" : "r";
export const uid = (prefix: string): string => `${prefix}-${scope}${(++counter).toString(36)}`;

export interface CodeBlockOptions {
  label: string;
  code: string;
  id?: string;
  /** Language hint for screen readers and styling. */
  lang?: string;
  note?: string;
}

/** A labelled code block with a copy button. The button is shown once JS runs. */
export function codeBlock({ label, code, id, lang, note }: CodeBlockOptions): string {
  const preId = id ?? uid("code");
  const wrap = code.includes("\n") ? "" : " code-wrap";
  return `<figure class="code${wrap}"${lang ? ` data-lang="${esc(lang)}"` : ""}>
  <figcaption class="code-head"><span class="code-label">${esc(label)}</span><button type="button" class="copy" data-copy="${esc(preId)}" aria-label="Copy ${esc(label)}">Copy</button></figcaption>
  <pre translate="no" id="${esc(preId)}" tabindex="0"><code translate="no">${esc(code)}</code></pre>${note ? `\n  <p class="code-note">${richText(note)}</p>` : ""}
</figure>`;
}

/**
 * Small links from a finding to the explainer section that states the rule.
 * `anchorFor` maps a fact ID (like "RT-8") to an element ID on the page.
 */
export function factRefs(ids: string[], anchorFor: (id: string) => string | undefined): string {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return "";
  const links = unique.map((id) => {
    const anchor = anchorFor(id);
    return anchor ? `<a class="fact" href="#${esc(anchor)}">${esc(id)}</a>` : `<span class="fact">${esc(id)}</span>`;
  });
  return `<span class="facts"><span class="sr-only">Rules: </span>${links.join("")}</span>`;
}
