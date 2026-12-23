// Browser wiring for /github-oidc-aws/. All the logic lives in the pure
// modules next to this file; this only reads the form and writes HTML.

import { announce } from "../../shared/main.ts";
import { wireShare } from "../../shared/share.ts";
import { checkPolicy } from "./checker.ts";
import { formatsFor, renderCheck, renderGenerator, renderRow, type GeneratorState } from "./render.ts";
import type { SubjectRow } from "./subjects.ts";
import { validateOwner, validateRepo } from "./validate.ts";

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];

// ---------------------------------------------------------------------------
// Generator

const form = $<HTMLFormElement>("#gen-form");
const output = $("#gen-output");
const rowsList = $("#rows");
let formatTouched = false;
let activeTab = "policy";
let lastHtml = "";

function input(name: string): HTMLInputElement {
  return $<HTMLInputElement>(`[name="${name}"]`, form!)!;
}

function readRows(): SubjectRow[] {
  return $$("[data-row]", rowsList!).map((li) => {
    const kind = $<HTMLSelectElement>("[data-row-kind]", li)!.value as SubjectRow["kind"];
    const name = $<HTMLInputElement>("[data-row-name]", li)!.value;
    return kind === "pull_request" ? { kind } : { kind, name };
  });
}

function readState(): GeneratorState {
  const checked = $<HTMLInputElement>('[name="format"]:checked', form!);
  return {
    owner: input("owner").value,
    repo: input("repo").value,
    ownerId: input("ownerId").value,
    repoId: input("repoId").value,
    rows: readRows(),
    format: formatTouched && checked ? (checked.value as GeneratorState["format"]) : null,
    accountId: input("accountId").value,
    roleName: input("roleName").value,
    region: input("region").value,
    providerExists: input("providerExists").checked,
  };
}

function showErrors(errors: Record<string, string>): void {
  for (const el of $$("[data-error-for]", form!)) {
    const key = el.dataset.errorFor!;
    const msg = errors[key] ?? "";
    el.textContent = msg;
    const field =
      key.startsWith("row-") ? $$<HTMLInputElement>("[data-row-name]", rowsList!)[Number(key.slice(4))] : $<HTMLInputElement>(`[name="${key}"]`, form!);
    if (field) {
      if (msg) field.setAttribute("aria-invalid", "true");
      else field.removeAttribute("aria-invalid");
    }
  }
}

function renderTabs(): void {
  const tabs = $$<HTMLButtonElement>('[role="tab"]', output!);
  if (!tabs.some((t) => t.id === `tab-${activeTab}`)) activeTab = "policy";
  for (const tab of tabs) {
    const selected = tab.id === `tab-${activeTab}`;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(tab.getAttribute("aria-controls")!);
    if (panel) panel.hidden = !selected;
  }
}

function updateGenerator(): void {
  if (!form || !output) return;
  const state = readState();
  if (!formatTouched) {
    const auto = formatsFor(state).length === 2 ? "both" : "classic";
    for (const r of $$<HTMLInputElement>('[name="format"]', form)) r.checked = r.value === auto;
  }
  const { errors, html } = renderGenerator(state);
  showErrors(errors);
  if (html !== lastHtml) {
    output.innerHTML = html;
    lastHtml = html;
    renderTabs();
  }
}

function reindexRows(): void {
  $$("[data-row]", rowsList!).forEach((li, i) => {
    const rows = readRowsFrom(li);
    li.outerHTML = renderRow(rows, i);
  });
}

function readRowsFrom(li: Element): SubjectRow {
  const kind = $<HTMLSelectElement>("[data-row-kind]", li)!.value as SubjectRow["kind"];
  const name = $<HTMLInputElement>("[data-row-name]", li)!.value;
  return kind === "pull_request" ? { kind } : { kind, name };
}

if (form && output && rowsList) {
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
    if (t instanceof HTMLInputElement && t.name === "format") formatTouched = true;
    updateGenerator();
  });
  form.addEventListener("change", (e) => {
    const t = e.target as HTMLElement;
    if (t.matches("[data-row-kind]")) {
      const li = t.closest("[data-row]")!;
      const index = $$("[data-row]", rowsList).indexOf(li as HTMLElement);
      const row = readRowsFrom(li);
      li.outerHTML = renderRow(row.kind === "pull_request" ? row : { ...row, name: "" }, index);
      $<HTMLSelectElement>(`#row-kind-${index}`)?.focus();
      updateGenerator();
    }
  });
  form.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const remove = t.closest("[data-row-remove]");
    if (remove) {
      const li = remove.closest("[data-row]")!;
      const index = $$("[data-row]", rowsList).indexOf(li as HTMLElement);
      li.remove();
      reindexRows();
      const remaining = $$<HTMLButtonElement>("[data-row-remove]", rowsList);
      (remaining[Math.min(index, remaining.length - 1)] ?? $<HTMLButtonElement>("#add-row"))?.focus();
      announce(`Row ${index + 1} removed`);
      updateGenerator();
    }
  });
  $("#add-row")?.addEventListener("click", () => {
    const index = $$("[data-row]", rowsList).length;
    const used = new Set(readRows().map((r) => r.kind));
    const kind: SubjectRow["kind"] = !used.has("environment") ? "environment" : !used.has("tag") ? "tag" : "branch";
    rowsList.insertAdjacentHTML("beforeend", renderRow({ kind, name: "" } as SubjectRow, index));
    $<HTMLSelectElement>(`#row-kind-${index}`)?.focus();
    updateGenerator();
  });

  output.addEventListener("click", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLButtonElement>('[role="tab"]');
    if (!tab) return;
    activeTab = tab.id.replace(/^tab-/, "");
    renderTabs();
  });
  output.addEventListener("keydown", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLButtonElement>('[role="tab"]');
    if (!tab) return;
    const tabs = $$<HTMLButtonElement>('[role="tab"]', output);
    let i = tabs.indexOf(tab);
    if (e.key === "ArrowRight") i = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") i = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") i = 0;
    else if (e.key === "End") i = tabs.length - 1;
    else return;
    e.preventDefault();
    activeTab = tabs[i]!.id.replace(/^tab-/, "");
    renderTabs();
    tabs[i]!.focus();
  });

  setupFetchIds();
  updateGenerator();
}

// ---------------------------------------------------------------------------
// Fetch IDs from the GitHub API (public repositories only). This is the only
// network request the site makes, and it sends only the owner and repo name.

function setupFetchIds(): void {
  const button = $<HTMLButtonElement>("#fetch-ids");
  const status = $("#fetch-status");
  if (!button || !status) return;
  button.addEventListener("click", async () => {
    const owner = input("owner").value.trim();
    const repo = input("repo").value.trim();
    const invalid = validateOwner(owner) ?? validateRepo(repo);
    if (invalid || /[*?]/.test(owner + repo)) {
      status.textContent = invalid ?? "Enter an exact owner and repository, without wildcards.";
      status.dataset.state = "error";
      return;
    }
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    status.dataset.state = "busy";
    status.textContent = "Asking GitHub…";
    try {
      const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
        headers: { Accept: "application/vnd.github+json" },
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      if (res.status === 404) {
        status.dataset.state = "error";
        status.textContent = `GitHub says ${owner}/${repo} doesn't exist or is private. For private repositories, run the gh command below.`;
        return;
      }
      if (res.status === 403 || res.status === 429) {
        const reset = Number(res.headers.get("x-ratelimit-reset"));
        const when = reset ? ` Try again after ${new Date(reset * 1000).toLocaleTimeString()}.` : " Try again later.";
        status.dataset.state = "error";
        status.textContent = `GitHub's limit for requests without a login was reached.${when} The gh command below works meanwhile.`;
        return;
      }
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const data = (await res.json()) as { id?: number; full_name?: string; owner?: { id?: number; login?: string } };
      if (typeof data.id !== "number" || typeof data.owner?.id !== "number") throw new Error("unexpected response");
      input("ownerId").value = String(data.owner.id);
      input("repoId").value = String(data.id);
      let note = `Filled in owner ID ${data.owner.id} and repository ID ${data.id}.`;
      if (data.full_name && data.full_name !== `${owner}/${repo}`) {
        const [o, r] = data.full_name.split("/");
        if (o && r) {
          input("owner").value = o;
          input("repo").value = r;
          note += ` GitHub knows this repository as ${data.full_name}, so the name was updated too.`;
        }
      }
      status.dataset.state = "ok";
      status.textContent = note;
      updateGenerator();
    } catch (err) {
      status.dataset.state = "error";
      status.textContent = `Couldn't reach GitHub (${err instanceof Error ? err.message : "network error"}). Use the gh command below instead.`;
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  });
}

// ---------------------------------------------------------------------------
// Checker

const EXAMPLES: Record<string, { policy: string; sub: string }> = {
  immutable: {
    policy: JSON.stringify(
      {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: { Federated: "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" },
            Action: "sts:AssumeRoleWithWebIdentity",
            Condition: {
              StringEquals: {
                "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                "token.actions.githubusercontent.com:sub": "repo:utillayer/human-only:ref:refs/heads/main",
              },
            },
          },
        ],
      },
      null,
      2,
    ),
    sub: "repo:utillayer@330753206/human-only@1469065836:ref:refs/heads/main",
  },
  environment: {
    policy: JSON.stringify(
      {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: { Federated: "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" },
            Action: "sts:AssumeRoleWithWebIdentity",
            Condition: {
              StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
              StringLike: { "token.actions.githubusercontent.com:sub": "repo:octo-org/octo-repo:ref:refs/heads/*" },
            },
          },
        ],
      },
      null,
      2,
    ),
    sub: "repo:octo-org/octo-repo:environment:production",
  },
};

const checkForm = $<HTMLFormElement>("#check-form");
const checkOut = $("#check-output");

function runCheck(): void {
  if (!checkForm || !checkOut) return;
  const policy = $<HTMLTextAreaElement>("#check-policy")!.value;
  const sub = $<HTMLInputElement>("#check-sub")!.value;
  const aud = $<HTMLInputElement>("#check-aud")!.value;
  const result = checkPolicy({ policy, sub, aud });
  checkOut.innerHTML = renderCheck(result);
  checkOut.focus({ preventScroll: true });
  if (window.matchMedia("(max-width: 1023px)").matches) {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    checkOut.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }
  announce(
    result.ok
      ? `${result.verdict === "allowed" ? "Allowed" : result.verdict === "refused" ? "Refused" : "Result unknown"}. ${result.diagnoses.filter((d) => d.severity === "error").length} problems found.`
      : (result.error ?? ""),
  );
}

if (checkForm && checkOut) {
  checkForm.addEventListener("submit", (e) => {
    e.preventDefault();
    runCheck();
  });
  $("#check-policy")?.addEventListener("keydown", (e) => {
    const ke = e as KeyboardEvent;
    if (ke.key === "Enter" && (ke.ctrlKey || ke.metaKey)) {
      e.preventDefault();
      runCheck();
    }
  });
  for (const b of $$<HTMLButtonElement>("[data-example]")) {
    b.addEventListener("click", () => {
      const ex = EXAMPLES[b.dataset.example!];
      if (!ex) return;
      $<HTMLTextAreaElement>("#check-policy")!.value = ex.policy;
      $<HTMLInputElement>("#check-sub")!.value = ex.sub;
      $<HTMLInputElement>("#check-aud")!.value = "sts.amazonaws.com";
      runCheck();
    });
  }
  $("#check-clear")?.addEventListener("click", () => {
    $<HTMLTextAreaElement>("#check-policy")!.value = "";
    $<HTMLInputElement>("#check-sub")!.value = "";
    $<HTMLInputElement>("#check-aud")!.value = "sts.amazonaws.com";
    checkOut.innerHTML = $("#check-empty-template")?.innerHTML ?? "";
    $<HTMLTextAreaElement>("#check-policy")!.focus();
  });
}

// ---------------------------------------------------------------------------
// Share links

const KINDS = new Set(["branch", "tag", "environment", "pull_request"]);
function toRow(v: unknown): SubjectRow | null {
  const r = v as { kind?: unknown; name?: unknown } | null;
  if (!r || typeof r.kind !== "string" || !KINDS.has(r.kind)) return null;
  if (r.kind === "pull_request") return { kind: "pull_request" };
  return { kind: r.kind as "branch" | "tag" | "environment", name: typeof r.name === "string" ? r.name : "" };
}

if (form && output && rowsList && checkForm && checkOut) {
  void wireShare([
    {
      id: "generate",
      form,
     
      section: $("#generate")!,
      skip: "[data-row]",
      extra: {
        get: () => ({ rows: readRows(), formatTouched, tab: activeTab }),
        set: (v) => {
          const x = v as { rows?: unknown; formatTouched?: unknown; tab?: unknown };
          if (Array.isArray(x.rows)) {
            const rows = x.rows.slice(0, 50).map(toRow).filter((r): r is SubjectRow => r !== null);
            rowsList.innerHTML = rows.map((r, i) => renderRow(r, i)).join("");
          }
          formatTouched = x.formatTouched === true;
          if (typeof x.tab === "string" && /^[a-z0-9-]+$/.test(x.tab)) activeTab = x.tab;
        },
      },
      apply: () => {
        lastHtml = "";
        updateGenerator();
      },
    },
    {
      id: "check",
      form: checkForm,
     
      section: $("#check")!,
      apply: () => {
        if ($<HTMLTextAreaElement>("#check-policy")!.value.trim()) runCheck();
      },
    },
  ]);
}
