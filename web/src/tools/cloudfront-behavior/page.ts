// Browser wiring for /cloudfront-behavior/. Logic lives in the pure modules;
// this reads the forms and writes HTML. Nothing pasted leaves the page.

import { announce } from "../../shared/main.ts";
import { wireShare } from "../../shared/share.ts";
import { parseDistributionConfig, type ParsedDistribution } from "./distribution-config.ts";
import { findManagedCachePolicy, findManagedOriginRequestPolicy } from "./policies.ts";
import {
  behaviorRowsHtml,
  isOacType,
  renderConfigSummary,
  renderPaths,
  renderPolicy,
  type BehaviorRow,
  type PolicyState,
} from "./render.ts";
import type { OacSigning, OriginHeaderBehavior, OriginType, ValueBehavior } from "./types.ts";

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];

// ---------------------------------------------------------------------------
// Part A

const pathsForm = $<HTMLFormElement>("#cf-paths-form");
const pathsOut = $("#cf-paths-output");
const rowsList = $("#cf-rows");

function readRows(): BehaviorRow[] {
  return $$("[data-brow]", rowsList!).map((li) => ({
    pattern: $<HTMLInputElement>("[data-brow-pattern]", li)!.value,
    origin: $<HTMLInputElement>("[data-brow-origin]", li)!.value,
  }));
}

function writeRows(rows: BehaviorRow[], focus?: string): void {
  rowsList!.innerHTML = behaviorRowsHtml(rows);
  if (focus) $<HTMLElement>(focus)?.focus();
}

/** Keeps keyboard focus on the moved row: the same button if still usable, else its pattern field. */
function focusMoved(index: number, kind: "up" | "down"): void {
  const li = $$("[data-brow]", rowsList!)[index];
  if (!li) return;
  const button = $<HTMLButtonElement>(`[data-brow-${kind}]`, li);
  (button && !button.disabled ? button : $<HTMLInputElement>("[data-brow-pattern]", li))?.focus();
}

let lastPaths = "";
function updatePaths(): void {
  if (!pathsForm || !pathsOut) return;
  const html = renderPaths({
    behaviors: readRows(),
    defaultOrigin: $<HTMLInputElement>("#cf-default-origin")!.value,
    paths: $<HTMLTextAreaElement>("#cf-test-paths")!.value,
  });
  if (html !== lastPaths) {
    pathsOut.innerHTML = html;
    lastPaths = html;
  }
}

let loaded: ParsedDistribution | null = null;

if (pathsForm && pathsOut && rowsList) {
  pathsForm.addEventListener("submit", (e) => e.preventDefault());
  pathsForm.addEventListener("input", (e) => {
    if ((e.target as Element).closest("#cf-config")) return;
    updatePaths();
  });
  pathsForm.addEventListener("click", (e) => {
    const t = e.target as Element;
    const li = t.closest<HTMLElement>("[data-brow]");
    const rows = readRows();
    const index = li ? $$("[data-brow]", rowsList).indexOf(li) : -1;
    if (t.closest("[data-brow-remove]") && index >= 0) {
      rows.splice(index, 1);
      writeRows(rows);
      const next = $$<HTMLButtonElement>("[data-brow-remove]", rowsList)[Math.min(index, rows.length - 1)];
      (next ?? $<HTMLButtonElement>("#cf-add-row"))?.focus();
      announce(`Behavior ${index + 1} removed`);
      updatePaths();
    } else if (t.closest("[data-brow-up]") && index > 0) {
      [rows[index - 1], rows[index]] = [rows[index]!, rows[index - 1]!];
      writeRows(rows);
      focusMoved(index - 1, "up");
      announce(`Moved to position ${index}`);
      updatePaths();
    } else if (t.closest("[data-brow-down]") && index >= 0 && index < rows.length - 1) {
      [rows[index + 1], rows[index]] = [rows[index]!, rows[index + 1]!];
      writeRows(rows);
      focusMoved(index + 1, "down");
      announce(`Moved to position ${index + 2}`);
      updatePaths();
    }
  });
  $("#cf-add-row")?.addEventListener("click", () => {
    const rows = readRows();
    rows.push({ pattern: "", origin: "" });
    writeRows(rows, `#b-pattern-${rows.length - 1}`);
    updatePaths();
  });
  $("#cf-load")?.addEventListener("click", () => {
    const status = $("#cf-config-status")!;
    const result = parseDistributionConfig($<HTMLTextAreaElement>("#cf-config-json")!.value);
    if (!result.ok) {
      loaded = null;
      status.innerHTML = "";
      const p = document.createElement("p");
      p.className = "fetch-status";
      p.dataset.state = "error";
      p.textContent = result.error;
      status.append(p);
      return;
    }
    loaded = result.value;
    writeRows(loaded.behaviors.map((b) => ({ pattern: b.pathPattern, origin: b.origin ?? "" })));
    $<HTMLInputElement>("#cf-default-origin")!.value = loaded.defaultBehavior.origin ?? "";
    status.innerHTML = renderConfigSummary(loaded);
    announce(`Loaded ${loaded.behaviors.length} behaviors`);
    updatePaths();
  });
  $("#cf-config-status")?.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("[data-use-behavior]");
    if (!b || !loaded) return;
    const all = [...loaded.behaviors, loaded.defaultBehavior];
    const beh = all[Number(b.dataset.useBehavior)];
    if (!beh) return;
    const cache = beh.cachePolicyId ? findManagedCachePolicy(beh.cachePolicyId)?.name : undefined;
    const orp = beh.originRequestPolicyId ? findManagedOriginRequestPolicy(beh.originRequestPolicyId)?.name : undefined;
    setValue("cachePolicy", cache ?? "custom");
    setValue("originRequestPolicy", orp ?? (beh.originRequestPolicyId ? "custom" : "none"));
    if (beh.originType) setValue("originType", beh.originType);
    updatePolicy();
    $("#origin")?.scrollIntoView({ block: "start" });
    $<HTMLSelectElement>('[name="cachePolicy"]')?.focus({ preventScroll: true });
    announce(`Part B now shows ${beh.isDefault ? "the default behavior" : beh.pathPattern}`);
  });
  updatePaths();
}

// ---------------------------------------------------------------------------
// Part B

const policyForm = $<HTMLFormElement>("#cf-policy-form");
const policyOut = $("#cf-policy-output");

const get = (name: string) => $<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`, policyForm!)!;
function setValue(name: string, value: string): void {
  const el = policyForm ? $<HTMLSelectElement>(`[name="${name}"]`, policyForm) : null;
  if (el && [...el.options].some((o) => o.value === value)) el.value = value;
}

function readPolicy(): PolicyState {
  const checked = (n: string) => (get(n) as HTMLInputElement).checked;
  return {
    cachePolicy: get("cachePolicy").value,
    cacheHeaders: get("cacheHeaders").value,
    cacheCookiesBehavior: get("cacheCookiesBehavior").value as ValueBehavior,
    cacheCookies: get("cacheCookies").value,
    cacheQueryBehavior: get("cacheQueryBehavior").value as ValueBehavior,
    cacheQuery: get("cacheQuery").value,
    minTTL: get("minTTL").value,
    defaultTTL: get("defaultTTL").value,
    maxTTL: get("maxTTL").value,
    gzip: checked("gzip"),
    brotli: checked("brotli"),
    originRequestPolicy: get("originRequestPolicy").value,
    orpHeadersBehavior: get("orpHeadersBehavior").value as OriginHeaderBehavior,
    orpHeaders: get("orpHeaders").value,
    orpCookiesBehavior: get("orpCookiesBehavior").value as ValueBehavior,
    orpCookies: get("orpCookies").value,
    orpQueryBehavior: get("orpQueryBehavior").value as ValueBehavior,
    orpQuery: get("orpQuery").value,
    originType: get("originType").value as OriginType,
    oacSigning: get("oacSigning").value as OacSigning,
    method: get("method").value,
    viewerHeaders: get("viewerHeaders").value,
  };
}

let lastPolicy = "";
function updatePolicy(): void {
  if (!policyForm || !policyOut) return;
  const s = readPolicy();
  $("#cf-custom-cache")!.hidden = s.cachePolicy !== "custom";
  $("#cf-custom-orp")!.hidden = s.originRequestPolicy !== "custom";
  $("#cf-oac-field")!.hidden = !isOacType(s.originType);
  const html = renderPolicy(s);
  if (html !== lastPolicy) {
    policyOut.innerHTML = html;
    lastPolicy = html;
  }
}

if (policyForm && policyOut) {
  policyForm.addEventListener("submit", (e) => e.preventDefault());
  policyForm.addEventListener("input", updatePolicy);
  policyForm.addEventListener("change", updatePolicy);
  updatePolicy();
}

// ---------------------------------------------------------------------------
// Share links

const str = (v: unknown): string => (typeof v === "string" ? v : "");
if (pathsForm && pathsOut && rowsList && policyForm && policyOut) {
  void wireShare([
    {
      id: "paths",
      form: pathsForm,
     
      section: $("#paths")!,
      // Rows are shared through `extra`; the pasted distribution config is left out.
      skip: "[data-brow], #cf-config",
      extra: {
        get: () => readRows(),
        set: (v) => {
          if (!Array.isArray(v)) return;
          writeRows(v.slice(0, 100).map((r: { pattern?: unknown; origin?: unknown }) => ({ pattern: str(r?.pattern), origin: str(r?.origin) })));
        },
      },
      apply: updatePaths,
    },
    { id: "origin", form: policyForm, section: $("#origin")!, apply: updatePolicy },
  ]);
}
