// Shared by the measuring tools: analyse every page of a PDF in Node.
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { loadCore } from "./load-core.mjs";

const pdfjs = createRequire(import.meta.url)("pdfjs-dist/legacy/build/pdf.js");
export const SC = loadCore();
vm.runInThisContext(fs.readFileSync(new URL("../build/glyphs.js", import.meta.url), "utf8"));
const lib = new SC.TemplateLibrary(globalThis.SC_GLYPHS);

export async function loadPages(file) {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), isEvalSupported: false, disableFontFace: true }).promise;
  const pages = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1);
    pages.push(SC.analysePage(await SC.pageSource(page, i, pdfjs.OPS), lib, { bom: false }));
    page.cleanup();
  }
  return pages;
}

/** Every reference the check looks at: {kind, tag, terminals, xref, page}. */
export function references(pages) {
  const out = [];
  const plain = (t) => t.replace(/^\d+\./, "");
  const terms = (list) => [...new Set(list.map(plain))].sort().join("-");
  for (const p of pages) {
    for (const c of p.coils) for (const r of c.rows) out.push({ kind: "row", tag: c.tag, terminals: terms(r.terminals), xref: r.xref, page: p });
    for (const c of p.contacts) out.push({ kind: "contact", tag: c.tag, terminals: terms(c.terminals), xref: c.backref, page: p });
    for (const c of p.devices) out.push({ kind: "device", tag: c.tag, terminals: "", xref: c.backref, page: p });
  }
  return out;
}

/** The finding that marks a reference, if any. */
export function findingFor(report, ref) {
  return report.findings.find((f) => !/NOT_LISTED|NO_COIL|UNCHECKED/.test(f.code) && f.marks.some((m) => m.page === ref.page.index &&
    Math.abs(m.bbox[0] + 1 - ref.xref.bbox[0]) < 0.6 && Math.abs(m.bbox[1] + 1 - ref.xref.bbox[1]) < 0.6));
}
