// Browser wiring for /eks-unauthorized/. Logic lives in the pure modules; this reads the
// forms and writes HTML. Nothing pasted leaves the page.

import "../../shared/main.ts";
import { wireShare } from "../../shared/share.ts";
import { redactSecrets } from "./kubeconfig.ts";
import {
  EXAMPLE_ERROR,
  EXAMPLE_FORBIDDEN,
  EXAMPLE_KUBECONFIG,
  EXAMPLE_MAPPING,
  renderDecode,
  renderKubeconfig,
  renderMapping,
  type MappingFormState,
} from "./render.ts";

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const val = (id: string) => $<Control>(`#${id}`)?.value ?? "";
const set = (id: string, v: string) => {
  const el = $<Control>(`#${id}`);
  if (el) el.value = v;
};

// Part A
const errorBox = $<HTMLTextAreaElement>("#eks-error");
const decodeOut = $("#eks-decode-output");
let lastDecode = "";
function updateDecode(): void {
  if (!errorBox || !decodeOut) return;
  const html = renderDecode(errorBox.value);
  if (html !== lastDecode) {
    decodeOut.innerHTML = html;
    lastDecode = html;
  }
}
errorBox?.addEventListener("input", updateDecode);
$("#eks-error-example")?.addEventListener("click", () => {
  if (errorBox) errorBox.value = EXAMPLE_ERROR;
  updateDecode();
});
$("#eks-error-forbidden")?.addEventListener("click", () => {
  if (errorBox) errorBox.value = EXAMPLE_FORBIDDEN;
  updateDecode();
});
updateDecode();

// Part B
const mapForm = $<HTMLFormElement>("#eks-mapping-form");
const mapOut = $("#eks-mapping-output");
const readMap = (): MappingFormState => ({
  caller: val("eks-caller"),
  mode: val("eks-mode") as MappingFormState["mode"],
  cluster: val("eks-cluster"),
  region: val("eks-region"),
  access: val("eks-access") as MappingFormState["access"],
  namespaces: val("eks-namespaces"),
  accessEntries: val("eks-entries"),
  awsAuth: val("eks-awsauth"),
});
let lastMap = "";
function updateMapping(): void {
  if (!mapOut) return;
  const html = renderMapping(readMap());
  if (html !== lastMap) {
    mapOut.innerHTML = html;
    lastMap = html;
  }
}

// Part C
const kubeForm = $<HTMLFormElement>("#eks-kube-form");
const kubeOut = $("#eks-kube-output");
let lastKube = "";
function updateKube(): void {
  if (!kubeOut) return;
  const html = renderKubeconfig(
    { text: val("eks-kube-text"), cluster: val("eks-kube-cluster"), region: val("eks-kube-region") },
    { cluster: val("eks-cluster"), region: val("eks-region") },
  );
  if (html !== lastKube) {
    kubeOut.innerHTML = html;
    lastKube = html;
  }
}

function updateAll(): void {
  const mode = val("eks-access");
  const ns = $<HTMLInputElement>("#eks-namespaces");
  if (ns) ns.disabled = mode === "cluster-admin";
  updateMapping();
  updateKube();
}

if (mapForm) {
  mapForm.addEventListener("submit", (e) => e.preventDefault());
  mapForm.addEventListener("input", updateAll);
  mapForm.addEventListener("change", updateAll);
  $("#eks-mapping-example")?.addEventListener("click", () => {
    const s = EXAMPLE_MAPPING;
    set("eks-caller", s.caller);
    set("eks-mode", s.mode);
    set("eks-cluster", s.cluster);
    set("eks-region", s.region);
    set("eks-access", s.access);
    set("eks-namespaces", s.namespaces);
    set("eks-entries", s.accessEntries);
    set("eks-awsauth", s.awsAuth);
    updateAll();
  });
}
if (kubeForm) {
  kubeForm.addEventListener("submit", (e) => e.preventDefault());
  kubeForm.addEventListener("input", updateKube);
  $("#eks-kube-example")?.addEventListener("click", () => {
    set("eks-kube-text", EXAMPLE_KUBECONFIG.text);
    set("eks-kube-cluster", EXAMPLE_KUBECONFIG.cluster);
    set("eks-kube-region", EXAMPLE_KUBECONFIG.region);
    updateKube();
  });
}
updateAll();

const sel = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const kubeText = $<HTMLTextAreaElement>("#eks-kube-text");
void wireShare([
  { id: "decode", form: sel<HTMLFormElement>("#eks-decode-form"), section: sel("#decode"), apply: updateDecode },
  { id: "mapping", form: sel<HTMLFormElement>("#eks-mapping-form"), section: sel("#mapping"), apply: updateAll },
  {
    id: "kubeconfig",
    form: sel<HTMLFormElement>("#eks-kube-form"),
    section: sel("#kubeconfig"),
    // The pasted kubeconfig goes into the link with secret values removed.
    skip: "#eks-kube-text",
    extra: {
      get: () => redactSecrets(kubeText?.value ?? ""),
      set: (v) => {
        if (kubeText && typeof v === "string") kubeText.value = v;
      },
    },
    apply: updateKube,
  },
]);
