// Browser wiring for /s3-access-denied/. Logic lives in the pure modules; this
// reads the forms and writes HTML. Nothing pasted leaves the page.

import "../../shared/main.ts";
import { wireShare } from "../../shared/share.ts";
import { EXAMPLE_ERROR, EXAMPLE_EVAL, renderDecode, renderEval, type EvalFormState } from "./render.ts";

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

// Part A
const errorBox = $<HTMLTextAreaElement>("#s3-error");
const decodeOut = $("#s3-decode-output");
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
$("#s3-error-example")?.addEventListener("click", () => {
  if (errorBox) errorBox.value = EXAMPLE_ERROR;
  updateDecode();
});
updateDecode();

// Part B
const form = $<HTMLFormElement>("#s3-eval-form");
const evalOut = $("#s3-eval-output");
const val = (id: string) => ($<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`#${id}`)?.value ?? "");
const checked = (id: string) => $<HTMLInputElement>(`#${id}`)?.checked ?? false;

function read(): EvalFormState {
  return {
    action: val("s3-action"),
    resource: val("s3-resource"),
    principalArn: val("s3-principal"),
    bucketOwnerAccount: val("s3-owner"),
    identityPolicy: val("s3-identity"),
    bucketPolicy: val("s3-bucket"),
    kmsKeyPolicy: val("s3-kms-policy"),
    sse: val("s3-sse") as EvalFormState["sse"],
    restrictPublicBuckets: checked("s3-bpa-restrict"),
    anonymous: checked("s3-anon"),
  };
}

function write(s: EvalFormState): void {
  const set = (id: string, v: string) => {
    const el = $<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`#${id}`);
    if (el) el.value = v;
  };
  set("s3-action", s.action);
  set("s3-resource", s.resource);
  set("s3-principal", s.principalArn);
  set("s3-owner", s.bucketOwnerAccount);
  set("s3-identity", s.identityPolicy);
  set("s3-bucket", s.bucketPolicy);
  set("s3-kms-policy", s.kmsKeyPolicy);
  set("s3-sse", s.sse);
  const r = $<HTMLInputElement>("#s3-bpa-restrict");
  if (r) r.checked = s.restrictPublicBuckets;
  const a = $<HTMLInputElement>("#s3-anon");
  if (a) a.checked = s.anonymous;
}

let lastEval = "";
function updateEval(): void {
  if (!form || !evalOut) return;
  const s = read();
  const kms = $("#s3-kms-field");
  if (kms) kms.hidden = s.sse !== "kms";
  const principal = $<HTMLInputElement>("#s3-principal");
  if (principal) principal.disabled = s.anonymous;
  const html = renderEval(s);
  if (html !== lastEval) {
    evalOut.innerHTML = html;
    lastEval = html;
  }
}

if (form && evalOut) {
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("input", updateEval);
  form.addEventListener("change", updateEval);
  $("#s3-eval-example")?.addEventListener("click", () => {
    write(EXAMPLE_EVAL);
    updateEval();
  });
  updateEval();
}

const sel = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
void wireShare([
  { id: "decode", form: sel<HTMLFormElement>("#s3-decode-form"), section: sel("#decode"), apply: updateDecode },
  { id: "evaluate", form: sel<HTMLFormElement>("#s3-eval-form"), section: sel("#evaluate"), apply: updateEval },
]);
