// Shared browser code for every page: copy buttons, the live region and the section nav.

import { wireSubnav } from "./subnav.ts";

document.documentElement.classList.add("js");
wireSubnav();
wireStickyResults();
wireScrollOnPaste();
wireFolds();

/**
 * Result columns stay in view beside a long form on wide screens (CSS: [data-fits]),
 * but only while the whole result fits in the viewport, so nothing is ever cut off.
 */
function wireStickyResults(): void {
  const outs = [...document.querySelectorAll<HTMLElement>(".gen-out, .check-out")];
  if (outs.length === 0 || !("ResizeObserver" in window)) return;
  const update = (): void => {
    const room = window.innerHeight - 96; // section nav plus breathing room above and below
    for (const out of outs) out.toggleAttribute("data-fits", out.offsetHeight <= room);
  };
  const observer = new ResizeObserver(update);
  for (const out of outs) observer.observe(out);
  window.addEventListener("resize", update, { passive: true });
}

/**
 * On narrow screens the result sits below the form. After a paste into a form
 * marked [data-scroll-on-paste], bring the result into view so the answer is the
 * next thing you see. Typing never scrolls, and wide screens show both side by side.
 */
function wireScrollOnPaste(): void {
  const narrow = window.matchMedia("(max-width: 959px)");
  document.addEventListener("paste", (event) => {
    if (!narrow.matches) return;
    const form = (event.target as Element | null)?.closest<HTMLFormElement>("form[data-scroll-on-paste]");
    const out = form?.parentElement?.querySelector<HTMLElement>(".gen-out, .check-out");
    if (!out) return;
    // Wait for the tool to render the result from the pasted text.
    window.setTimeout(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      out.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }, 120);
  });
}

/**
 * Explainer sections fold (details.fold). A link to a heading inside one, from the
 * guide menu or a shared URL, opens it first so the jump lands on visible text.
 */
function wireFolds(): void {
  const open = (): void => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    const target = document.getElementById(id);
    const fold = target?.closest<HTMLDetailsElement>("details.fold");
    if (fold && !fold.open) {
      fold.open = true;
      target?.scrollIntoView({ block: "start" });
    }
  };
  window.addEventListener("hashchange", open);
  open();
}

let live: HTMLElement | null = null;

/** Announces a short message to screen readers. */
export function announce(message: string): void {
  if (!live) {
    live = document.createElement("div");
    live.className = "sr-only";
    live.setAttribute("aria-live", "polite");
    live.setAttribute("role", "status");
    document.body.append(live);
  }
  live.textContent = "";
  // A fresh text node makes repeated identical messages get announced again.
  window.setTimeout(() => {
    if (live) live.textContent = message;
  }, 30);
}

export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers or contexts without the async clipboard API.
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.className = "sr-only";
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

const timers = new WeakMap<HTMLButtonElement, number>();

document.addEventListener("click", async (event) => {
  const button = (event.target as Element | null)?.closest<HTMLButtonElement>("button.copy");
  if (!button) return;
  const figure = button.closest("figure.code");
  const source = figure?.querySelector("pre") ?? document.getElementById(button.dataset.copy ?? "");
  if (!source) return;
  const ok = await writeClipboard(source.textContent ?? "");
  const original = button.dataset.label ?? button.textContent ?? "Copy";
  button.dataset.label = original;
  button.textContent = ok ? "Copied" : "Press Ctrl+C";
  button.classList.toggle("is-copied", ok);
  announce(ok ? "Copied to clipboard" : "Copy failed. Select the text and copy it manually.");
  if (!ok && source instanceof HTMLElement) {
    const range = document.createRange();
    range.selectNodeContents(source);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }
  window.clearTimeout(timers.get(button));
  timers.set(
    button,
    window.setTimeout(() => {
      button.textContent = original;
      button.classList.remove("is-copied");
    }, 1800),
  );
});
