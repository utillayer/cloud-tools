// Browser wiring for /sigv4-signature-mismatch/. Logic lives in the pure modules;
// this reads the forms and writes HTML. Nothing pasted leaves the page.

import "../../shared/main.ts";
import { wireShare } from "../../shared/share.ts";
import { parseError } from "./error.ts";
import { EXAMPLE_ERROR, EXAMPLE_URL, EXAMPLE_YOURS, renderCompare, renderDecode, renderPresigned } from "./render.ts";

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function bind(inputSel: string, outSel: string, render: () => string, exampleSel?: string, example?: () => void): () => void {
  const input = $<HTMLTextAreaElement>(inputSel);
  const out = $(outSel);
  let last = "";
  const update = () => {
    if (!input || !out) return;
    const html = render();
    if (html !== last) {
      out.innerHTML = html;
      last = html;
    }
  };
  input?.addEventListener("input", update);
  if (exampleSel) $(exampleSel)?.addEventListener("click", () => { example?.(); update(); });
  update();
  return update;
}

const errorBox = $<HTMLTextAreaElement>("#sig-error");
const urlBox = $<HTMLTextAreaElement>("#sig-url");
const yoursBox = $<HTMLTextAreaElement>("#sig-yours");

const updateCompare = bind("#sig-yours", "#sig-compare-output", () => renderCompare(parseError(errorBox?.value ?? "").canonicalRequest, yoursBox?.value ?? ""), "#sig-yours-example", () => {
  if (yoursBox) yoursBox.value = EXAMPLE_YOURS;
});
const updateDecode = bind("#sig-error", "#sig-decode-output", () => renderDecode(errorBox?.value ?? ""), "#sig-error-example", () => {
  if (errorBox) errorBox.value = EXAMPLE_ERROR;
});
errorBox?.addEventListener("input", updateCompare);
$("#sig-error-example")?.addEventListener("click", updateCompare);
const updateUrl = bind("#sig-url", "#sig-url-output", () => renderPresigned(urlBox?.value ?? ""), "#sig-url-example", () => {
  if (urlBox) urlBox.value = EXAMPLE_URL;
});

const sel = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
void wireShare([
  { id: "decode", form: sel<HTMLFormElement>("#sig-decode-form"), section: sel("#decode"), apply: () => { updateDecode(); updateCompare(); } },
  { id: "presigned", form: sel<HTMLFormElement>("#sig-url-form"), section: sel("#presigned"), apply: updateUrl },
  {
    id: "compare",
    form: sel<HTMLFormElement>("#sig-compare-form"),
   
    section: sel("#compare"),
    // The comparison also reads the error pasted in the first part.
    extra: {
      get: () => errorBox?.value || undefined,
      set: (v) => { if (typeof v === "string" && errorBox) errorBox.value = v; },
    },
    apply: () => { updateDecode(); updateCompare(); },
  },
]);
