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
 * Links from a finding to the explainer section that states the rule, set as a quiet
 * "Source" footnote. Rule IDs (like "RT-8") stay in the tooltip and the accessible name.
 * `anchorFor` maps a fact ID to an element ID on the page.
 */
export function factRefs(ids: string[], anchorFor: (id: string) => string | undefined): string {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return "";
  const byAnchor = new Map<string, string[]>();
  const loose: string[] = [];
  for (const id of unique) {
    const anchor = anchorFor(id);
    if (anchor) byAnchor.set(anchor, [...(byAnchor.get(anchor) ?? []), id]);
    else loose.push(id);
  }
  const list = (xs: string[]) => (xs.length === 1 ? `rule ${xs[0]}` : `rules ${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  const groups = [...byAnchor];
  const links = groups.map(([anchor, group], i) => {
    const text = groups.length === 1 ? "Source" : String(i + 1);
    // The accessible name starts with the visible text (label in name, WCAG 2.5.3).
    const name = `${groups.length === 1 ? "Source" : `Source ${text}`}: ${list(group)}, explained below`;
    return `<a class="fact" href="#${esc(anchor)}" title="${esc(name)}" aria-label="${esc(name)}">${text}</a>`;
  });
  const lead = groups.length > 1 ? `<span class="facts-lead">Sources</span>` : "";
  const rest = loose.length ? `<span class="fact fact-plain">${esc(list(loose).replace(/^r/, "R"))}</span>` : "";
  return `<span class="facts">${lead}${links.join("")}${rest}</span>`;
}
