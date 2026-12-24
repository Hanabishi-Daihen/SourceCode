// How many wrong references does the check notice?  Each reference of a drawing set that is
// right is changed in turn (a column or row off, another sheet) and the check run again:
//   node test/recall.mjs FILE.pdf [-v]
import { SC, loadPages, references, findingFor } from "./load-pdf.mjs";

const pages = await loadPages(process.argv[2]);
const base = SC.check(pages, {});
const known = new Set(base.findings.map((f) => f.code + f.message));
const row = (x, d) => { x.row = String.fromCharCode(x.row.charCodeAt(0) + d); };
const changes = {
  "column + 1": (x) => { x.col++; }, "column - 1": (x) => { x.col--; },
  "row + 1": (x) => row(x, 1), "row - 1": (x) => row(x, -1),
  "column 3 off": (x) => { x.col += x.col > 4 ? -3 : 3; }, "next sheet": (x) => { x.sheet++; },
};
const seen = {}, missed = [];
for (const ref of references(pages)) {
  if (findingFor(base, ref)) continue;
  const x = ref.xref, was = [x.sheet, x.row, x.col], name = new RegExp(`-${ref.tag}(?![A-Z0-9])`);
  for (const [what, change] of Object.entries(changes)) {
    change(x);
    if (x.col >= 1 && x.row >= "A") {
      const hit = SC.check(pages, {}).findings.some((f) => !known.has(f.code + f.message) && name.test(f.message));
      const s = seen[`${ref.kind}, ${what}`] || (seen[`${ref.kind}, ${what}`] = [0, 0]);
      s[1]++;
      if (hit) s[0]++; else missed.push(`${ref.kind} -${ref.tag} on page ${ref.page.index + 1}: ${x} instead of ${was.join(".")}`);
    }
    [x.sheet, x.row, x.col] = was;
  }
}
let hits = 0, all = 0;
for (const [k, [h, n]] of Object.entries(seen)) { hits += h; all += n; console.log(k.padEnd(26), `${h}/${n}`, `${Math.round((100 * h) / n)}%`); }
console.log("total".padEnd(26), `${hits}/${all}`, `${((100 * hits) / all).toFixed(1)}%`);
if (process.argv.includes("-v")) console.log(missed.join("\n"));
