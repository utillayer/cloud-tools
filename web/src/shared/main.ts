// Shared browser code for every page: copy buttons, the live region and the section nav.

import { wireSubnav } from "./subnav.ts";

document.documentElement.classList.add("js");
wireSubnav();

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

async function writeClipboard(text: string): Promise<boolean> {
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
