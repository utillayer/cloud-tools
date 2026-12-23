// Home page: "Paste any AWS error". Recognizes the error and links to the tool
// with the error already filled in, through the URL fragment (never sent anywhere).

import { routeError } from "./shared/error-router.ts";
import { encodeShare } from "./shared/share-codec.ts";

const input = document.querySelector<HTMLTextAreaElement>("#router-input");
const result = document.querySelector<HTMLElement>("#router-result");
const form = document.querySelector<HTMLFormElement>("#router-form");

let current: string | null = null;
let seq = 0;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

async function update(): Promise<void> {
  if (!input || !result) return;
  const mine = ++seq;
  const text = input.value;
  const route = routeError(text);
  if (!route) {
    current = null;
    result.replaceChildren();
    if (text.trim().length >= 8) {
      const p = el("p", "router-none", "No tool covers this error yet. ");
      const a = el("a", "", "Ask for one on GitHub");
      a.href = "https://github.com/utillayer/cloud-tools/issues/new/choose";
      p.append(a, ".");
      result.append(p);
    }
    return;
  }
  const fragment = route.prefill ? await encodeShare(route.prefill.part, { f: { [route.prefill.field]: route.value ?? text } }) : route.anchor ?? "";
  if (mine !== seq) return; // a newer keystroke won
  current = `/${route.slug}/${fragment ? `#${fragment}` : ""}`;
  const go = el("a", "router-go");
  go.href = current;
  // The arrow sits inside the name with a no-break space, so it never wraps onto a line alone.
  const name = el("span", "router-go-name", `${route.name}\u00a0`);
  const arrow = el("span", "router-go-arrow", "→");
  arrow.setAttribute("aria-hidden", "true");
  name.append(arrow);
  go.append(el("span", "router-go-lead", "Open the "), name);
  const why = el("p", "router-why", route.reason);
  const how = el("p", "hint", route.prefill ? "Your error goes along inside the link, after the #, and fills in the tool. It isn't sent to any server." : "This tool works from your policy or config, not the error text. Paste those on the next page.");
  result.replaceChildren(go, why, how);
}

if (input && result && form) {
  input.addEventListener("input", () => void update());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (current) window.location.assign(current);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (current) window.location.assign(current);
    }
  });
  void update();
}
