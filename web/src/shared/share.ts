// "Copy link to this result": puts one part's form state into the URL fragment so a
// result can be sent to someone else. The fragment is never sent to the server.
// Nothing is written to the address bar unless the person copies a link; pasted
// policies don't end up in browser history by accident.

import { announce, writeClipboard } from "./main.ts";
import { decodeShare, encodeShare, splitShare, type FieldValue, type ShareState } from "./share-codec.ts";

export interface SharePart {
  /** Short name used in the link, e.g. "check". Lowercase letters, digits and dashes. */
  id: string;
  /** The form whose controls are shared. The share bar goes at its end. */
  form: HTMLFormElement;
  /** Scrolled into view when a shared link for this part opens. */
  section: HTMLElement;
  /** Controls matching (or inside) this selector are left out, usually rows handled by `extra`. */
  skip?: string;
  /** State the plain fields can't hold. */
  extra?: { get(): unknown; set(value: unknown): void };
  /** Re-runs the tool after a shared state is applied. */
  apply(): void;
}

/** Links longer than this get a warning: some chat apps and issue trackers cut them. */
const LONG_LINK = 8000;

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function controls(part: SharePart): Control[] {
  return [...part.form.querySelectorAll<Control>("input, textarea, select")].filter((el) => {
    if (el instanceof HTMLInputElement && ["button", "submit", "reset", "file", "hidden"].includes(el.type)) return false;
    if (!(el.name || el.id)) return false;
    return !(part.skip && el.closest(part.skip));
  });
}

const keyOf = (el: Control): string => el.name || el.id;

function isDefault(el: Control): boolean {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.checked === el.defaultChecked;
  if (el instanceof HTMLSelectElement) {
    const def = [...el.options].find((o) => o.defaultSelected) ?? el.options[0];
    return el.value === (def?.value ?? "");
  }
  return el.value === el.defaultValue;
}

/** Reads the controls that differ from the page's defaults. */
export function collect(part: SharePart): ShareState {
  const f: Record<string, FieldValue> = {};
  for (const el of controls(part)) {
    if (isDefault(el)) continue;
    if (el instanceof HTMLInputElement && el.type === "radio") {
      if (el.checked) f[keyOf(el)] = el.value;
    } else if (el instanceof HTMLInputElement && el.type === "checkbox") f[keyOf(el)] = el.checked;
    else f[keyOf(el)] = el.value;
  }
  const x = part.extra?.get();
  return x === undefined ? { f } : { f, x };
}

/** Writes a shared state into the form. Unknown keys and impossible values are ignored. */
export function restore(part: SharePart, state: ShareState): void {
  const all = controls(part);
  for (const [key, value] of Object.entries(state.f)) {
    const matches = all.filter((el) => keyOf(el) === key);
    for (const el of matches) {
      if (el instanceof HTMLInputElement && el.type === "radio") el.checked = el.value === value;
      else if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = value === true;
      else if (typeof value !== "string") continue;
      else if (el instanceof HTMLSelectElement) {
        if ([...el.options].some((o) => o.value === value)) el.value = value;
      } else el.value = value;
    }
  }
  if (state.x !== undefined) {
    try {
      part.extra?.set(state.x);
    } catch {
      // A damaged extra block leaves the defaults in place.
    }
  }
}

function linkFor(fragment: string): string {
  const url = new URL(window.location.href);
  url.hash = fragment;
  return url.toString();
}

function shareBar(part: SharePart): HTMLElement {
  const bar = document.createElement("div");
  bar.className = "share";
  bar.innerHTML = `<button type="button" class="link-btn share-copy">Copy link to this result</button>
<p class="hint share-note">The link holds what you entered, after the <code translate="no">#</code>, which browsers never send to a server. Anyone with the link can read it, so remove secrets and anything private first.</p>
<p class="hint share-status" role="status"></p>`;
  const button = bar.querySelector<HTMLButtonElement>(".share-copy")!;
  const status = bar.querySelector<HTMLElement>(".share-status")!;
  let timer = 0;
  button.addEventListener("click", async () => {
    const fragment = await encodeShare(part.id, collect(part));
    const link = linkFor(fragment);
    const ok = await writeClipboard(link);
    window.clearTimeout(timer);
    status.textContent = "";
    if (ok) {
      button.textContent = "Link copied";
      if (link.length > LONG_LINK) {
        status.textContent = `This link is long (${link.length.toLocaleString()} characters). Some chat apps cut long links, so check it opens before you rely on it.`;
      }
      announce("Link copied");
      timer = window.setTimeout(() => (button.textContent = "Copy link to this result"), 1800);
    } else {
      // No clipboard: show the link so it can be copied by hand.
      const input = document.createElement("input");
      input.type = "text";
      input.readOnly = true;
      input.value = link;
      input.className = "share-fallback";
      input.setAttribute("aria-label", "Link to this result");
      status.append("Copy this link: ", input);
      input.select();
    }
  });
  return bar;
}

/** Adds share bars and, when the page was opened from a shared link, restores that part. */
export async function wireShare(parts: SharePart[]): Promise<void> {
  const usable = parts.filter((p) => p.form && p.section);
  const bars = new Map<SharePart, HTMLElement>();
  for (const part of usable) {
    const bar = shareBar(part);
    part.form.append(bar);
    bars.set(part, bar);
  }

  const found = splitShare(window.location.hash);
  if (!found) return;
  const part = usable.find((p) => p.id === found.part);
  if (!part) return;
  try {
    restore(part, await decodeShare(found.payload));
    part.apply();
    part.section.scrollIntoView({ block: "start" });
    announce("Opened a shared result");
  } catch {
    const status = bars.get(part)?.querySelector(".share-status");
    if (status) status.textContent = "This shared link is damaged or cut short, so the form shows the defaults. Ask for the link again.";
  }
}
