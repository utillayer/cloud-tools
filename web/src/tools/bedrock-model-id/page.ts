// Browser wiring for /bedrock-model-id/. The catalog is bundled into this page
// only. Logic lives in the pure modules; this reads the form and writes HTML.

import "../../shared/main.ts";
import { wireShare } from "../../shared/share.ts";
import { refreshTabs, selectTab, selectedTab, wireTabs } from "../../shared/tabs.ts";
import { EXAMPLES, renderBedrock, type BedrockState } from "./render.ts";
import type { Sdk } from "./index.ts";

const form = document.querySelector<HTMLFormElement>("#bedrock-form");
const output = document.querySelector<HTMLElement>("#bedrock-output");

const field = <T extends HTMLElement>(name: string) => form!.querySelector<T>(`[name="${name}"]`)!;

function readState(): BedrockState {
  return {
    input: field<HTMLTextAreaElement>("input").value,
    region: field<HTMLSelectElement>("region").value,
    sdk: field<HTMLSelectElement>("sdk").value as Sdk,
    accountId: field<HTMLInputElement>("accountId").value,
    streaming: field<HTMLInputElement>("streaming").checked,
    projectArn: field<HTMLInputElement>("projectArn").value,
    applicationSource: field<HTMLInputElement>("applicationSource").value,
  };
}

let last = "";
function update(): void {
  if (!form || !output) return;
  const { html, needsApplicationSource, errors } = renderBedrock(readState());
  const appField = form.querySelector<HTMLElement>("#app-source-field");
  if (appField) appField.hidden = !needsApplicationSource;
  for (const el of form.querySelectorAll<HTMLElement>("[data-error-for]")) {
    const key = el.dataset.errorFor!;
    el.textContent = errors[key] ?? "";
    const input = form.querySelector<HTMLInputElement>(`[name="${key}"]`);
    if (input) {
      if (errors[key]) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
  }
  if (html !== last) {
    output.innerHTML = html;
    last = html;
    refreshTabs(output);
  }
}

if (form && output) {
  wireTabs();
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("input", update);
  form.addEventListener("change", update);

  document.addEventListener("click", (e) => {
    const target = e.target as Element;
    const suggestion = target.closest<HTMLButtonElement>("[data-suggest]");
    if (suggestion) {
      field<HTMLTextAreaElement>("input").value = suggestion.dataset.suggest!;
      update();
      field<HTMLTextAreaElement>("input").focus();
      return;
    }
    const example = target.closest<HTMLButtonElement>("[data-example]");
    if (example) {
      const ex = EXAMPLES[Number(example.dataset.example)];
      if (!ex) return;
      field<HTMLTextAreaElement>("input").value = ex.input;
      field<HTMLSelectElement>("region").value = ex.region;
      update();
    }
  });
  update();
}

if (form && output) {
  void wireShare([
    {
      id: "resolve",
      form,
     
      section: document.querySelector<HTMLElement>("#resolve")!,
      extra: {
        get: () => selectedTab("bedrock-out"),
        set: (v) => { if (typeof v === "string") selectTab("bedrock-out", v); },
      },
      apply: () => {
        last = "";
        update();
      },
    },
  ]);
}
