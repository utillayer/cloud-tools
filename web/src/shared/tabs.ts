// Accessible tabs for output panels rendered as HTML strings.
// Markup: a [data-tabs="key"] container with role="tablist" buttons (id "tab-X",
// aria-controls "panel-X") and role="tabpanel" sections. The selected tab per key
// survives re-renders of the container's HTML.

import { esc } from "./html.ts";

export interface TabSpec {
  id: string;
  label: string;
  body: string;
}

/** Tabs markup. Without JS every panel shows with its own heading. */
export function tabsHtml(key: string, label: string, tabs: TabSpec[]): string {
  const buttons = tabs
    .map(
      (t, i) =>
        `<button type="button" role="tab" id="tab-${esc(t.id)}" aria-controls="panel-${esc(t.id)}" aria-selected="${i === 0}"${i === 0 ? "" : ' tabindex="-1"'}>${esc(t.label)}</button>`,
    )
    .join("");
  const panels = tabs
    .map(
      (t) => `<section class="tabpanel" role="tabpanel" id="panel-${esc(t.id)}" aria-labelledby="tab-${esc(t.id)}">
  <h4 class="panel-title">${esc(t.label)}</h4>
  ${t.body}
</section>`,
    )
    .join("");
  return `<div class="out-block tabs" data-tabs="${esc(key)}">
  <div class="tablist" role="tablist" aria-label="${esc(label)}">${buttons}</div>
  ${panels}
</div>`;
}

const active = new Map<string, string>();

function apply(container: HTMLElement): void {
  const key = container.dataset.tabs ?? "";
  const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  if (tabs.length === 0) return;
  let current = active.get(key);
  if (!current || !tabs.some((t) => t.id === current)) current = tabs[0]!.id;
  active.set(key, current);
  for (const tab of tabs) {
    const selected = tab.id === current;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
    if (panel) panel.hidden = !selected;
  }
}

/** Call after (re)rendering HTML that contains tabs. */
export function refreshTabs(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-tabs]").forEach(apply);
}

let wired = false;
/** Installs one delegated click and keyboard handler for every tab set on the page. */
export function wireTabs(): void {
  if (wired) return;
  wired = true;
  document.addEventListener("click", (e) => {
    const tab = (e.target as Element | null)?.closest<HTMLButtonElement>('[role="tab"]');
    const container = tab?.closest<HTMLElement>("[data-tabs]");
    if (!tab || !container) return;
    active.set(container.dataset.tabs ?? "", tab.id);
    apply(container);
  });
  document.addEventListener("keydown", (e) => {
    const tab = (e.target as Element | null)?.closest<HTMLButtonElement>('[role="tab"]');
    const container = tab?.closest<HTMLElement>("[data-tabs]");
    if (!tab || !container) return;
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    let i = tabs.indexOf(tab);
    if (e.key === "ArrowRight") i = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") i = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") i = 0;
    else if (e.key === "End") i = tabs.length - 1;
    else return;
    e.preventDefault();
    active.set(container.dataset.tabs ?? "", tabs[i]!.id);
    apply(container);
    tabs[i]!.focus();
  });
  refreshTabs();
}

/** The selected tab of one tab set, for share links. */
export function selectedTab(key: string): string | undefined {
  return active.get(key);
}

/** Selects a tab by id (applied on the next refreshTabs). */
export function selectTab(key: string, id: string): void {
  if (/^tab-[a-z0-9-]+$/.test(id)) active.set(key, id);
}
