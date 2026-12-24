// Two revisions of one drawing set: the references people corrected in between are known
// mistakes of the older one.  Does the check find them, and propose the same correction?
//   node test/revisions.mjs OLD.pdf NEW.pdf
import { SC, loadPages, references, findingFor } from "./load-pdf.mjs";

const oldPages = await loadPages(process.argv[2]), newPages = await loadPages(process.argv[3]);
const report = SC.check(oldPages, {});
SC.check(newPages, {});
const next = references(newPages), used = new Set();
const count = { corrected: 0, error: 0, sameFix: 0, warning: 0, missed: 0 };
for (const ref of references(oldPages)) {
  const same = next.filter((q) => !used.has(q) && q.kind === ref.kind && q.tag === ref.tag && q.terminals === ref.terminals && q.page.sheet === ref.page.sheet);
  const now = same.find((q) => String(q.xref) === String(ref.xref)) || same[0];
  if (!now) continue;
  used.add(now);
  if (String(now.xref) === String(ref.xref)) continue;
  count.corrected++;
  const f = findingFor(report, ref);
  const how = !f ? "missed" : f.severity === "error" ? "error" : "warning";
  count[how]++;
  if (how === "error" && f.fix.includes(String(now.xref))) count.sameFix++;
  console.log(`${how.padEnd(8)} ${ref.kind} -${ref.tag} ${ref.terminals} on sheet ${ref.page.sheet}: ${ref.xref} -> ${now.xref}${f ? `   (${f.fix})` : ""}`);
}
console.log(`corrected by people: ${count.corrected}; reported as error ${count.error} (same correction ${count.sameFix}), as warning ${count.warning}, missed ${count.missed}`);
