/* Cross-sheet checks: coil contact tables, contact back-references and BOM sheet lists. */
(function (SC) {
  "use strict";

  const pad2 = (n) => String(n).padStart(2, "0");
  const compact = (s) => s.replace(/ /g, "");
  const bb = (ln, p = 1) => [ln.x0 - p, ln.y0 - p, ln.x1 + p, ln.y1 + p];
  const xb = (x, p = 1) => [x.bbox[0] - p, x.bbox[1] - p, x.bbox[2] + p, x.bbox[3] + p];
  const mark = (page, bbox) => ({ page, bbox });
  const zs = (z) => (z && z.sheet !== null && z.sheet !== undefined ? `/${pad2(z.sheet)}.${z.row}${z.col}` : z ? `?.${z.row}${z.col}` : "?");

  function finding(severity, code, message, fix, page, sheet, marks) {
    return { severity, code, message, fix, page, sheet: sheet === undefined ? null : sheet, marks };
  }

  /** Pages whose drawing number could not be read take the series of their neighbours. */
  function inferSeries(pages) {
    pages.forEach((p, i) => {
      if (p.series !== null || p.sheet === null || p.titled === false) return;
      let prev = null, nxt = null;
      for (let k = i - 1; k >= 0; k--) if (pages[k].series && pages[k].sheet !== null) { prev = pages[k]; break; }
      for (let k = i + 1; k < pages.length; k++) if (pages[k].series && pages[k].sheet !== null) { nxt = pages[k]; break; }
      if (prev && prev.sheet < p.sheet && (!nxt || nxt.series !== prev.series || nxt.sheet > p.sheet)) p.series = prev.series;
      else if (nxt && nxt.sheet > p.sheet) p.series = nxt.series;
    });
  }

  /**
   * The name as drawn on the schematics: OCR confuses 1/I and 0/O, so when the BOM text
   * is not found but a look-alike spelling is, the look-alike is meant.
   */
  function resolveName(d, pages) {
    if (pages.some((q) => q.tokens.has(d))) return d;
    const swap = { 1: "I", I: "1", 0: "O", O: "0" };
    const pos = [...d].map((c, i) => (swap[c] ? i : -1)).filter((i) => i >= 0).slice(0, 4);
    for (let mask = 1; mask < 1 << pos.length; mask++) {
      const c = [...d];
      pos.forEach((i, k) => { if (mask & (1 << k)) c[i] = swap[c[i]]; });
      const v = c.join("");
      if (pages.some((q) => q.tokens.has(v))) return v;
    }
    return d;
  }

  const SYMBOL_OK = 0.9; // share of the BOM symbol's outline found next to the device
  const SYMBOL_FLOOR = 0.35; // below this the drawing is not comparable at all (e.g. a picture)
  // terminal blocks are pictured in the BOM but drawn as terminal strips on the sheets
  const TERMINAL_BLOCK = /^(?:X|TB|XT)\d+$/;

  /** The tag stands on its own in the line (not a terminal such as -TB01.W1 or X1:5). */
  function standalone(ln, d) {
    const t = compact(ln.text).toUpperCase();
    for (let k = t.indexOf(d); k >= 0; k = t.indexOf(d, k + 1)) {
      const before = k ? t[k - 1] : "", after = t[k + d.length] || "";
      if (/[A-Z0-9]/.test(before) || /[A-Z0-9.:]/.test(after)) continue;
      return true;
    }
    return false;
  }

  /**
   * For every BOM row and every listed sheet that shows one of its devices: is one of
   * the parts of the BOM symbol drawn next to the device tag?  Work is grouped by sheet
   * so that only one page raster is held at a time.
   */
  function symbolFindings(pages) {
    const tasks = new Map(); // schematic page -> [{row, bomPage, names, lines}]
    for (const p of pages) {
      if (!p.pack) continue;
      const sameSeries = pages.filter((q) => q.kind === "schematic" && q.series === p.series && q.sheet !== null && q.pack);
      for (const row of p.bomRows) {
        row.parts = row.parts || SC.symbolParts(p.pack, row.symbolBox).filter((pt) => Math.max(pt.box[2] - pt.box[0], pt.box[3] - pt.box[1]) >= 6).slice(0, 8);
        if (!row.parts.length) continue;
        for (const q of sameSeries) {
          if (!row.sheets.includes(q.sheet)) continue;
          const names = [];
          for (const d0 of row.designations) {
            const d = resolveName(d0, sameSeries);
            if (TERMINAL_BLOCK.test(d)) continue;
            const lines = (q.tokens.get(d) || []).filter((ln) => standalone(ln, d));
            if (lines.length) names.push({ d, lines });
          }
          if (!names.length) continue;
          if (!tasks.has(q)) tasks.set(q, []);
          tasks.get(q).push({ row, bomPage: p, names });
        }
      }
    }
    const byRow = new Map(); // row -> mismatches on all its sheets
    for (const [q, list] of tasks) {
      for (const { row, bomPage, names } of list) {
        for (const { d, lines } of names) {
          let best = { score: 0, box: null, line: lines[0] };
          for (const ln of lines.slice(0, 4)) {
            for (const part of row.parts) {
              const S = 2.2 * Math.max(part.box[2] - part.box[0], part.box[3] - part.box[1]) + 10;
              const r = SC.matchPart(part, bomPage.pack, q.pack, [ln.x0 - S, ln.y0 - S, ln.x1 + S, ln.y1 + S]);
              if (r.score > best.score) best = { score: r.score, box: r.box, line: ln };
              if (best.score >= SYMBOL_OK) break;
            }
            if (best.score >= SYMBOL_OK) break;
          }
          if (best.score >= SYMBOL_OK || best.score < SYMBOL_FLOOR) continue;
          if (!byRow.has(row)) byRow.set(row, { bomPage, bad: [] });
          byRow.get(row).bad.push({ d, q, ...best });
        }
      }
      SC.releaseRaster(q.pack);
    }
    const out = [];
    for (const [row, { bomPage, bad }] of byRow) {
      const names = [...new Set(bad.map((b) => b.d))];
      const list = names.slice(0, 4).map((d) => `-${d}`).join(", ") + (names.length > 4 ? ` และอีก ${names.length - 4} ตัว` : "");
      const sheets = [...new Set(bad.map((b) => b.q.sheet))].sort((a, b) => a - b).map(pad2).join(", ");
      const pct = Math.round(100 * Math.max(...bad.map((b) => b.score)));
      // the BOM symbol first, then the device tag it was compared with (one per sheet)
      const marks = [mark(bomPage.index, row.symbolBox)];
      const shown = new Set();
      for (const b of bad) {
        if (shown.has(b.q) || shown.size >= 6) continue;
        shown.add(b.q);
        marks.push(mark(b.q.index, bb(b.line, 2)));
      }
      out.push(finding("warning", "BOM_SYMBOL_MISMATCH",
        `BOM: สัญลักษณ์ของ ${list} ใน SHEET ${sheets} ไม่ตรงกับช่อง SCHEMATIC DIAGRAM ของ BOM (เหมือนกันมากสุดประมาณ ${pct}%)`,
        `เทียบสัญลักษณ์ในแบบกับใน BOM (ขั้ว จำนวนหน้าสัมผัส รูปแบบ) แล้วแก้ให้ตรงกัน`,
        bomPage.index, bomPage.sheet, marks));
    }
    return out;
  }

  /**
   * Rows of one coil table that are wrong the same way ("1-2", "3-4", "5-6" all at
   * /06.E5 but drawn at /05.E5) become one finding listing the terminals.
   */
  function mergeTableRows(findings) {
    const out = [], groups = new Map();
    const re = /^-(\S+) contact (\S+): (.*)$/;
    for (const f of findings) {
      const m = (f.code === "COIL_TABLE_ZONE" || f.code === "COIL_TABLE_MISSING") && re.exec(f.message);
      if (!m) { out.push(f); continue; }
      const rest = m[3].split(` contact ${m[2]} `).join(" contact ");
      const key = `${f.code}|${f.page}|${m[1]}|${rest}|${f.fix}`;
      const g = groups.get(key);
      if (!g) {
        const copy = { ...f, marks: f.marks.slice(), terms: [m[2]], tag: m[1], rest };
        groups.set(key, copy);
        out.push(copy);
      } else {
        g.terms.push(m[2]);
        for (const mk of f.marks) if (!g.marks.some((o) => o.page === mk.page && o.bbox.join() === mk.bbox.join())) g.marks.push(mk);
      }
    }
    for (const g of groups.values()) {
      if (g.terms.length > 1) g.message = `-${g.tag} contact ${g.terms.join(", ")}: ${g.rest}`;
      delete g.terms; delete g.tag; delete g.rest;
    }
    return out;
  }

  /** opts.bom: also check the BOM pages (experimental, off by default). */
  /**
   * On an equipment list page the reference may point at the device's symbol, drawn in
   * the same table row as its name: the referenced zone must overlap that row, right of
   * the name.
   */
  function inListRow(page, ln, ref) {
    const r = page.grid.rect(ref.row, ref.col, page.width, page.height);
    const band = listRow(page, ln);
    if (!r || !band || r[1] >= band[1] - 0.5 || r[3] <= band[0] + 0.5 || r[2] <= ln.x1) return false;
    // ... and a symbol is drawn there
    const dx = 0.08 * (r[2] - r[0]), dy = 0.08 * (r[3] - r[1]);
    return page.drawn.some(([x, y]) => x > ln.x1 + ln.height && y > band[0] && y < band[1] &&
      x > r[0] - dx && x < r[2] + dx && y > r[1] - dy && y < r[3] + dy);
  }

  /**
   * [top, bottom] of the table row a name stands in.  Rows are separated by rules across
   * the whole table (the short rules inside a row only separate its sub-lines).
   */
  function listRow(page, ln) {
    const above = page.hrules.filter((y) => y <= ln.cy), below = page.hrules.filter((y) => y > ln.cy);
    return above.length && below.length ? [above[above.length - 1], below[0]] : null;
  }

  /** Zone rows a band of the page covers, as "C-E". */
  function bandRows(page, band) {
    const rows = page.grid.rows.map(([r]) => r).filter((r) => {
      const b = page.grid.rect(r, page.grid.cols[0][0], page.width, page.height);
      return b && b[1] < band[1] - 2 && b[3] > band[0] + 2;
    });
    return rows.length > 1 ? `${rows[0]}-${rows[rows.length - 1]}` : rows[0] || "?";
  }

  /**
   * 2: the reference names the place of the symbol; 1: only just next to it, with a part of
   * the symbol or its label in the zone, which is a question for the reader (NEAR_ZONE)
   * instead of being passed over; 0: no.
   */
  function hit(page, ref, item) {
    if (page.sheet !== ref.sheet) return 0;
    const f = SC.fit(page, ref, item.points);
    return f === 1 && !ref.inZones(item.zone.sheet, item.zones) ? 0 : f;
  }

  // terminal numbers compared without the block prefix some makers add ("1.13" is 13)
  const plain = (t) => t.replace(/^\d+\./, "");
  const sharesTerminal = (row, c) => row.terminals.some((t) => c.terminals.some((o) => plain(o) === plain(t)));
  const hasTerminals = (row, c) => row.terminals.every((t) => c.terminals.some((o) => plain(o) === plain(t)));

  /** The zone(s) of a symbol as text: both when it stands on a border ("/08.D7 หรือ /08.D8"). */
  function place(page, item) {
    const main = zs(item.zone), [x, y] = item.anchor;
    const r = page.grid.rect(item.zone.row, item.zone.col, page.width, page.height);
    if (!r) return main;
    const dx = 0.05 * (r[2] - r[0]), dy = 0.05 * (r[3] - r[1]);
    for (const [px, py] of [[x - dx, y], [x + dx, y], [x, y - dy], [x, y + dy]]) {
      const z = page.zoneOf(px, py);
      if (z && SC.fit(page, z, item.points) === 2 && (z.row !== item.zone.row || z.col !== item.zone.col)) return `${main} หรือ ${zs(z)}`;
    }
    return main;
  }

  /** Zone of the symbol a name belongs to (of the name itself when no symbol was found). */
  function symbolZone(page, ln) {
    if (!ln.points) return zs(page.zoneOf(ln.cx, ln.cy));
    const near = ln.points.reduce((a, b) => (Math.hypot(b[0] - ln.cx, b[1] - ln.cy) < Math.hypot(a[0] - ln.cx, a[1] - ln.cy) ? b : a));
    return zs(page.zoneOf(near[0], near[1]));
  }

  function check(pages, opts = {}) {
    let findings = [];
    const verified = { rows: 0, rowsOk: 0, contacts: 0, contactsOk: 0, cells: 0, cellsOk: 0, wires: 0, wiresOk: 0 };
    // sheet numbers restart in every drawing series, so a cross-reference is resolved
    // inside the series of the page it is written on
    inferSeries(pages);
    const sheets = new Map();
    for (const p of pages) {
      if (p.sheet !== null && (p.kind === "schematic" || p.kind === "bom")) {
        const key = `${p.series}|${p.sheet}`;
        if (!sheets.has(key)) sheets.set(key, p);
      }
    }
    const bySeries = (pi) => ({ get: (s) => sheets.get(`${pages[pi].series}|${s}`) || null });
    const isList = (p) => !!p && (p.equipmentList || p.kind === "bom");
    SC.linkPages(pages, (page, sheet) => isList(bySeries(page.index).get(sheet)));

    // A page none of whose references names a sheet of its series has its own numbering (a
    // maker's drawing bound into the set) or a title block that could not be read: one line
    // says that it was not checked, instead of an error for every reference on it.
    const foreign = [];
    for (const p of pages) {
      if (p.kind !== "schematic") continue;
      const refs = [...p.coils.flatMap((c) => c.rows.map((r) => r.xref)), ...p.contacts.map((c) => c.backref),
        ...p.devices.map((c) => c.backref), ...p.orphanTables.flatMap((t) => t.map((r) => r.xref)), ...p.looseXrefs];
      if (refs.length < 4 || refs.some((x) => bySeries(p.index).get(x.sheet))) continue;
      foreign.push([p, refs]);
      p.coils = []; p.contacts = []; p.devices = []; p.orphanTables = []; p.looseXrefs = []; p.wires = [];
    }
    if (foreign.length) {
      const nums = foreign.map(([p]) => (p.sheet !== null ? `SHEET ${pad2(p.sheet)}` : `หน้า ${p.index + 1}`));
      const [first, refs] = foreign[0];
      findings.push(finding("warning", "PAGE_UNCHECKED",
        `${nums.slice(0, 8).join(", ")}${nums.length > 8 ? ` และอีก ${nums.length - 8} แผ่น` : ""}: เลข SHEET ที่อ้างถึงไม่อยู่ในชุดแบบนี้เลย (แบบของผู้ผลิตที่แนบมา หรืออ่านเลขแผ่นไม่ได้) จึงไม่ได้ตรวจ`,
        "ถ้าเป็นแบบที่ต้องตรวจ ให้ดูว่ากรอบแบบมีช่อง DRAWING NO. หรือ SHEET ชัดเจน", first.index, first.sheet,
        [mark(first.index, xb(refs[0]))].concat(foreign.slice(1, 12).map(([p, r]) => mark(p.index, xb(r[0]))))));
    }

    const coils = new Map(), contacts = new Map();
    const sk = (page, tag) => `${pages[page].series}\u0000${tag}`;
    for (const p of pages) {
      // names are per drawing series: -X1 of the terminal drawings is not -X1 of the schematics
      const add = (map, c) => { const k = sk(c.page, c.tag); if (!map.has(k)) map.set(k, []); map.get(k).push(c); };
      for (const c of p.coils) add(coils, c);
      for (const c of p.contacts) add(contacts, c);
    }

    function occurrences(page, tag) {
      const out = [];
      // tags are written with a dash; some labels leave it out ("51-1 /15.E2")
      const lines = page.tags.get(tag) || (page.tokens.get(tag) || []).filter((ln) => compact(ln.text) === tag);
      for (const ln of lines) {
        const H = ln.height;
        // tags sit left of their symbol: look a little further to the right
        const zones = page.grid.zones([ln.x0 - 1.5 * H, ln.y0 - 1.5 * H, ln.x1 + 4 * H, ln.y1 + 1.5 * H]);
        for (const b of ln.boxes) for (const z of page.grid.zones(b)) zones.add(z);
        out.push([ln, zones]);
      }
      return out;
    }

    /** Where a device stands that is not on the sheet a contact names (its contacts left out). */
    function elsewhere(page, tag, list) {
      const labels = new Set(list.map((c) => c.line));
      const out = [];
      // a set whose devices name the equipment list: the place there is what is missing
      if (pages.some((p) => p.devices.length > 3 && p.series === pages[page].series)) {
        for (const q of pages) {
          if (q.series !== pages[page].series || q.sheet === null || !isList(q)) continue;
          for (const ln of q.names.get(tag) || []) {
            const it = q.items.find((i) => ln.cy > i.top && ln.cy < i.bottom);
            if (it && !out.some((o) => o.item === it)) out.push({ item: it, at: zs(q.zoneOf((it.box[0] + it.box[2]) / 2, (it.box[1] + it.box[3]) / 2)), mark: mark(q.index, it.box) });
          }
        }
        if (out.length) return out.slice(0, 3);
      }
      for (const q of pages) {
        if (q.series !== pages[page].series || q.sheet === null || q.kind !== "schematic" || isList(q)) continue;
        for (const ln of q.tags.get(tag) || []) {
          if (labels.has(ln) || !ln.boxes.length) continue;
          out.push({ at: symbolZone(q, ln), mark: mark(q.index, bb(ln)) });
          break;
        }
      }
      return out.slice(0, 3);
    }

    /**
     * References from the devices to the equipment list.  The list shows one symbol for all
     * devices of a kind; what a reference names depends on the client:
     *   - the zone of the centre of the frame around the symbol (MEA), or
     *   - a zone that holds any part of the symbol or of the device's row.
     * The set itself tells which: when most references name the centre, that is the rule.
     */
    function listFindings() {
      const list = [];
      for (const p of pages) {
        for (const c of p.devices) {
          const target = bySeries(p.index).get(c.backref.sheet);
          const { name, lines } = nameIn(target, c.tag);
          c.tag = name;
          const items = target.items.filter((it) => lines.some((ln) => ln.cy > it.top && ln.cy < it.bottom));
          list.push({ c, target, lines, items, fits: Math.max(-1, ...items.map((it) => frameFit(target, c.backref, it))) });
        }
      }
      const framed = list.filter((d) => d.items.length);
      // (each symbol and reference counted once: 30 relays of a kind say the same thing)
      const each = new Map(framed.map((d) => [`${d.target.index}|${d.items[0].top}|${d.c.backref}`, d.fits]));
      const byCentre = each.size >= 5 && [...each.values()].filter((f) => f === 2).length > 0.6 * each.size;
      const out = [], groups = new Map();
      for (const d of list) {
        const { c, target, lines, items, fits } = d, ref = c.backref;
        verified.contacts++;
        const here = zs(c.zone), marks = [mark(c.page, xb(ref))];
        if (!lines.length) {
          out.push(finding("warning", "LIST_NOT_FOUND", `-${c.tag} ที่ ${here} อ้างถึงตารางอุปกรณ์ ${ref} แต่ไม่พบชื่อ -${c.tag} ใน SHEET ${pad2(ref.sheet)}`,
            `ตรวจชื่อ -${c.tag} ในตารางอุปกรณ์ หรือแก้ ${ref}`, c.page, c.zone.sheet, marks));
          continue;
        }
        const inRow = lines.some((ln) => (target.equipmentList && listRow(target, ln) ? inListRow(target, ln, ref)
          : ref.inZones(target.sheet, target.grid.zones([ln.x0 - 1.5 * ln.height, ln.y0 - 1.5 * ln.height, ln.x1 + 4 * ln.height, ln.y1 + 1.5 * ln.height]))));
        if (fits === 2 || (!(byCentre && items.length) && (fits === 1 || inRow))) { verified.contactsOk++; continue; }
        const b = items.length ? items[0].box : null;
        const mid = b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null;
        const centre = b ? place(target, { zone: target.zoneOf(...mid), anchor: mid, points: [[...mid, b]] }) : null;
        const near = byCentre && fits === 1;
        const key = `${near}|${ref}|${centre || c.tag}|${items.length ? items[0].top : ""}`;
        // devices of one kind that make the same mistake are one finding
        const g = groups.get(key);
        if (g) { g.tags.push(c.tag); g.f.marks.push(...marks); continue; }
        const ln = lines[0], band = listRow(target, ln);
        const at = centre || (band ? `แถว ${bandRows(target, band)}` : zs(target.zoneOf(ln.cx, ln.cy)));
        const f = finding(near ? "warning" : "error", near ? "LIST_CENTRE" : "LIST_ZONE", "", "", c.page, c.zone.sheet, marks);
        groups.set(key, { f, tags: [c.tag], ref, at, near, here, frame: b && mark(target.index, [b[0] - 2, b[1] - 2, b[2] + 2, b[3] + 2]), names: lines.map((o) => mark(target.index, bb(o))), sheet: ref.sheet, isFrame: !!centre });
        out.push(f);
      }
      for (const { f, tags, ref, at, near, here, frame, names, sheet, isFrame } of groups.values()) {
        const who = [...new Set(tags)].map((t) => `-${t}`), list6 = who.slice(0, 6).join(", ") + (who.length > 6 ? ` และอีก ${who.length - 6} ตัว` : "");
        f.message = `${list6}${who.length === 1 ? ` ที่ ${here}` : ""} อ้างถึง ${ref} แต่${isFrame ? `กรอบรูป Symbol ใน SHEET ${pad2(sheet)} มีจุดกึ่งกลางอยู่ที่` : `ในตารางอุปกรณ์ SHEET ${pad2(sheet)} อยู่ที่`} ${at}${near ? ` (${ref} เป็นเพียงบางส่วนของรูป)` : ""}`;
        f.fix = `แก้ ${ref} เป็น ${at}`;
        f.marks.push(...(frame ? [frame] : names));
      }
      return out;
    }

    /**
     * The positions in the rows of the part list ("-K9  SHEET 21/F8  26/C8"): each must be a
     * place where the device or one of its contacts is drawn, and every contact drawn must
     * be among them.  Mistakes of one row are one finding.
     */
    function listPositions() {
      const out = [];
      for (const p of pages) {
        if (!p.equipmentList || p.series === null) continue;
        const nearCells = [];
        for (const item of p.items) {
          const full = item.rows.some((r) => r.cells.length > 1); // the item lists its contacts too
          for (const row of item.rows) {
            if (!row.cells.length) continue;
            const places = row.names.flatMap((n) => drawnPlaces(p.index, n));
            // terminal strips are drawn as rows of terminals, not as one symbol
            if (!places.length && row.names.every((n) => /^X/.test(n))) continue;
            const named = new Set(), wrong = [];
            for (const cell of row.cells) {
              if (cell.partial) continue; // not read completely
              verified.cells++;
              const target = bySeries(p.index).get(cell.sheet);
              const there = target ? places.filter((d) => d.page === target.index) : [];
              const best = there.map((d) => [cellFit(target, cell, d), d]).sort((a, b) => b[0] - a[0])[0];
              if (best && best[0] > 0) for (const d of there) if (cellFit(target, cell, d) === best[0]) named.add(d);
              if (best && best[0] === 2) verified.cellsOk++;
              else if (best && best[0] === 1) nearCells.push([row, cell, best[1]]);
              else wrong.push([cell, target]);
            }
            // a wrong cell means one of the places no cell names: on its sheet first, the nearest
            let free = places.filter((d) => !named.has(d) && !row.cells.some((c) => c.partial && d.zone.sheet % 10 === c.sheet));
            const pairs = [];
            for (const [cell, target] of wrong) {
              // the parts of a switch or a protection relay share one name: more positions on a
              // sheet than names there cannot be told right or wrong
              const onSheet = target ? places.filter((d) => d.page === target.index) : [];
              if (onSheet.length && onSheet.every((d) => named.has(d) && !d.contact)) { verified.cells--; continue; }
              const far = (d) => (target && d.page === target.index ? 0 : d.zone.sheet % 10 === cell.sheet % 10 ? 50 : 100) +
                Math.abs(d.zone.col - cell.col) + Math.abs(d.zone.row.charCodeAt(0) - cell.row.charCodeAt(0));
              free.sort((a, b) => far(a) - far(b));
              const usable = (d) => d && (d.sure || (target && d.page === target.index));
              // several cells may stand for one contact (its poles)
              const twin = pairs.find((q) => q.text === cellText(cell));
              const d = twin ? twin.d : usable(free[0]) ? free[0] : null;
              if (d) free = free.filter((o) => o !== d);
              pairs.push({ cell, text: cellText(cell), d });
            }
            const who = row.names.slice(0, 3).map((n) => `-${n}`).join(", ");
            if (pairs.length) {
              const uniq = pairs.filter((q, k) => pairs.findIndex((o) => o.text === q.text) === k);
              const known = uniq.filter((q) => q.d);
              const spot = (d) => place(pages[d.page], { zone: d.zone, anchor: d.points ? d.points[0].slice(0, 2) : [d.line.cx, d.line.cy], points: d.points || [] }).replace(/\/(\d+)\./g, "$1/");
              // several wrong positions on one sheet: which belongs to which contact is for the
              // reader to see from the terminals over the columns
              const sheets = new Map();
              for (const q of known) { const k = `${q.cell.sheet}|${q.d.zone.sheet}`; sheets.set(k, (sheets.get(k) || []).concat(q)); }
              const said = [...sheets.values()].map((g) => (g.length > 1
                ? { text: `ระบุ ${g.map((q) => q.text).join(", ")} แต่วาดอยู่ที่ ${[...new Set(g.map((q) => cellText(q.d.zone)))].sort().join(", ")}`, fix: `แก้ ${g.map((q) => q.text).join(", ")} ให้ตรงกับ ${[...new Set(g.map((q) => cellText(q.d.zone)))].sort().join(", ")} (ดูเลขขั้วเหนือแต่ละคอลัมน์)` }
                : { text: `ระบุ ${g[0].text} แต่วาดอยู่ที่ ${cellText(g[0].d.zone)}`, fix: `แก้ ${g[0].text} เป็น ${spot(g[0].d)}` }))
                .concat(uniq.filter((q) => !q.d).map((q) => ({ text: `ระบุ ${q.text} แต่ไม่พบ ${who} ที่นั่น`, fix: "" })));
              out.push(finding("error", "LIST_POSITION",
                `Part List ${who}: ${said.map((q) => q.text).join("; ")}`,
                said.map((q) => q.fix).filter(Boolean).join(", ") || `ตรวจช่องตำแหน่งของ ${who} ใน Part List`,
                p.index, p.sheet, pairs.map((q) => mark(p.index, q.cell.bbox)).concat(known.map((q) => mark(q.d.page, bb(q.d.line))))));
            }
            const missing = full && row.whole && row.names.length === 1 ? free.filter((d) => d.sure && !pairs.some((q) => q.d && cellText(q.d.zone) === cellText(d.zone))) : [];
            if (missing.length) {
              const at = [...new Set(missing.map((d) => cellText(d.zone)))];
              out.push(finding("warning", "LIST_POSITION_MISSING", `Part List ${who}: ไม่มีตำแหน่ง ${at.slice(0, 6).join(", ")}${at.length > 6 ? " ..." : ""} ทั้งที่มี ${who} วาดอยู่`,
                `เพิ่ม ${at.slice(0, 6).join(", ")} ในแถวของ ${who}`, p.index, p.sheet, [mark(p.index, bb(row.line))].concat(missing.map((d) => mark(d.page, bb(d.line))))));
            }
          }
        }
        if (nearCells.length) {
          const text = nearCells.map(([row, cell, d]) => `-${row.names[0]} ${cellText(cell)} (วาดที่ ${d.zone.row}${d.zone.col})`);
          out.push(finding("warning", "LIST_POSITION_NEAR", `Part List SHEET ${pad2(p.sheet)}: ${text.length} ช่องคลาดไปช่องติดกัน: ${text.slice(0, 8).join(", ")}${text.length > 8 ? ` และอีก ${text.length - 8} ช่อง` : ""}`,
            "สัญลักษณ์อยู่ใกล้เส้นแบ่งช่อง ดูด้วยตาว่าควรใช้ช่องใด", p.index, p.sheet, nearCells.map(([, cell]) => mark(p.index, cell.bbox))));
        }
      }
      return out;
    }

    const cellText = (z) => `${pad2(z.sheet)}/${z.row}${z.col}`;

    /** Everywhere a device is drawn: its contacts, its coil, and names without a reference. */
    function drawnPlaces(page, tag) {
      const out = [];
      for (const q of pages) {
        if (q.series !== pages[page].series || q.sheet === null || q.kind !== "schematic" || isList(q)) continue;
        const seen = new Set();
        for (const [list, contact] of [[q.contacts, true], [q.coils, false], [q.devices, false]]) for (const c of list) {
          if (c.tag !== tag || seen.has(c.line)) continue;
          seen.add(c.line);
          const points = c.line.points ? c.points.concat(c.line.points) : c.points;
          // a relay outline over several zones is found all over its frame
          const more = contact || points.length < 5 || !c.line.boxes.some((b) => b[2] - b[0] > q.width / 5) ? null : occurrences(q, tag).find(([ln]) => ln === c.line);
          out.push({ page: q.index, line: c.line, zone: c.zone, zones: more ? new Set([...c.zones, ...more[1]]) : c.zones, points, sure: true, contact });
        }
        for (const [ln, zones] of occurrences(q, tag)) {
          if (seen.has(ln)) continue;
          const at = ln.points ? ln.points[0] : [ln.cx, ln.cy];
          out.push({ page: q.index, line: ln, zone: q.zoneOf(at[0], at[1]), zones, points: ln.points, sure: false });
        }
      }
      return out;
    }

    /** 2, 1, 0 as `hit`; a cell may span several zones ("20/F2-F6"). */
    function cellFit(target, cell, d) {
      let best = 0;
      for (let col = Math.min(cell.col, cell.toCol); col <= Math.max(cell.col, cell.toCol); col++) {
        const ref = { row: cell.row, col }, key = SC.zkey(cell.row, col);
        const f = d.points ? SC.fit(target, ref, d.points) : 0;
        best = Math.max(best, f === 2 ? 2 : d.zones.has(key) ? (d.sure || d.points ? 1 : 2) : 0);
      }
      return best;
    }

    /**
     * Wires that go on to another sheet: "P1 > /18.C1" on sheet 17 needs an arrow in C1 of
     * sheet 18 that points back to sheet 17.
     */
    function wireEnds() {
      const out = [], groups = new Map();
      const near = (page, ref, w) => {
        const r = page.grid.rect(ref.row, ref.col, page.width, page.height);
        if (!r) return Infinity;
        const off = (a0, a1, lo, hi) => Math.max(0, lo - a1, a0 - hi) / (hi - lo);
        return Math.max(off(w.at[0], w.at[0], r[0], r[2]), off(w.at[1], w.at[1], r[1], r[3]));
      };
      for (const p of pages) {
        if (p.series === null || p.sheet === null || p.legend || isList(p)) continue;
        for (const w of p.wires) {
          const ref = w.xref, target = bySeries(p.index).get(ref.sheet);
          if (target && (target.kind !== "schematic" || isList(target))) continue;
          verified.wires++;
          const back = target ? target.wires.filter((v) => v !== w && v.xref.sheet === p.sheet) : [];
          const d = back.map((v) => near(target, ref, v));
          if (back.length && Math.min(...d) <= 0.1) { verified.wiresOk++; continue; }
          const here = zs(p.zoneOf(w.at[0], w.at[1]));
          // its other end: the arrow with the same wire name, else the nearest one
          const same = back.filter((v) => v.name && v.name === w.name);
          const pool = same.length ? same : back;
          // of several, the one that points at this arrow, then the one nearest to the zone named
          const mate = pool.slice().sort((a, b) => near(p, a.xref, w) - near(p, b.xref, w) || near(target, ref, a) - near(target, ref, b))[0];
          const at = mate ? target.zoneOf(mate.at[0], mate.at[1]) : null;
          const close = mate && near(target, ref, mate) <= 0.35;
          const code = !target ? "WIRE_SHEET_MISSING" : !mate ? "WIRE_NO_RETURN" : close ? "WIRE_NEAR" : "WIRE_ZONE";
          const key = `${p.index}|${code}|${ref}|${zs(at)}`;
          const g = groups.get(key);
          const marks = [mark(p.index, w.box.map((v, k) => v + (k < 2 ? -1 : 1)))].concat(mate ? [mark(target.index, mate.box)] : []);
          if (g) { if (w.name && !g.names.includes(w.name)) g.names.push(w.name); g.f.marks.push(...marks); continue; }
          const f = finding(code === "WIRE_ZONE" || code === "WIRE_SHEET_MISSING" ? "error" : "warning", code, "", "", p.index, p.sheet, marks);
          groups.set(key, { f, names: w.name ? [w.name] : [], ref, at, here, code, p });
          out.push(f);
        }
      }
      for (const { f, names, ref, at, here, code, p } of groups.values()) {
        const who = `สาย ${names.length ? names.join(", ") + " " : ""}ที่ ${here}`;
        if (code === "WIRE_SHEET_MISSING") { f.message = `${who} ไปต่อที่ ${ref} แต่ไม่มี SHEET ${pad2(ref.sheet)} ในชุดแบบ`; f.fix = `ตรวจสอบเลข SHEET ใน ${ref}`; }
        else if (code === "WIRE_NO_RETURN") { f.message = `${who} ไปต่อที่ ${ref} แต่ใน SHEET ${pad2(ref.sheet)} ไม่มีลูกศรที่ชี้กลับมา SHEET ${pad2(p.sheet)}`; f.fix = `ตรวจว่าสายนี้ต่อไปแผ่นใด แล้วแก้ ${ref} หรือเลขที่ปลายทาง`; }
        else { f.message = `${who} ไปต่อที่ ${ref} แต่ปลายสายที่ชี้กลับมาอยู่ที่ ${zs(at)}${code === "WIRE_NEAR" ? " ใกล้เส้นแบ่งช่อง" : ""}`; f.fix = code === "WIRE_NEAR" ? `ดูด้วยตาว่าควรเป็น ${ref} หรือ ${zs(at)}` : `แก้ ${ref} เป็น ${zs(at)}`; }
      }
      return out;
    }

    /** 2: the zone named holds the centre of the symbol's frame, 1: a part of it, 0: nothing. */
    function frameFit(page, ref, item) {
      const [x0, y0, x1, y1] = item.box;
      const f = SC.fit(page, ref, [[(x0 + x1) / 2, (y0 + y1) / 2, item.box]]);
      if (f === 2) return 2;
      const r = page.grid.rect(ref.row, ref.col, page.width, page.height);
      return r && r[0] < x1 && r[2] > x0 && r[1] < y1 && r[3] > y0 ? 1 : 0;
    }

    /**
     * A device's name in an equipment list.  The symbol next to a name sometimes reads as
     * part of it: the E of a push button ("-3B1 E--"), the terminal X2 of a lamp.
     */
    function nameIn(page, tag) {
      for (const name of [tag, tag.replace(/E$/, ""), tag.replace(/X\d$/, "")]) {
        const lines = page.names.get(name) || page.tags.get(name);
        if (lines) return { name, lines };
      }
      return { name: tag, lines: occurrences(page, tag).map(([ln]) => ln) };
    }

    // a contact is "listed" when some table row of its coil points at its zones; a table
    // row that is wrong usually means one such unlisted contact: they are reported together
    const listedIn = (c) => (coils.get(sk(c.page, c.tag)) || []).some((k) => k.rows.some((r) => hit(pages[c.page], r.xref, c)));
    const explained = new Set();
    const strayFor = new Map();

    // 1) coil contact tables -> contact really drawn at that sheet/zone?
    for (const cl of coils.values()) {
      const tag = cl[0].tag;
      const sameTag = contacts.get(sk(cl[0].page, tag)) || [];
      for (const coil of cl) {
        const sheetHere = pages[coil.page].sheet;
        const bySheet = bySeries(coil.page);
        for (const row of coil.rows) {
          const x = row.xref;
          const target = bySheet.get(x.sheet);
          const term = row.terminals.join("-");
          if (!target) {
            findings.push(finding("error", "XREF_SHEET_MISSING", `-${tag} contact ${term} อ้างถึง SHEET ${pad2(x.sheet)} ซึ่งไม่มีในชุดแบบ`,
              `ตรวจสอบเลข SHEET ของ ${x}`, coil.page, sheetHere, [mark(coil.page, xb(x))]));
            continue;
          }
          verified.rows++;
          const here = sameTag.filter((c) => c.page === target.index);
          const there = here.filter((c) => hit(target, x, c) === 2);
          if (there.length) {
            // the zone holds a contact of this relay, but with other terminal numbers, while
            // the one with the numbers of this row is drawn somewhere else
            const other = there.every((c) => c.terminals.length > 1 && !sharesTerminal(row, c)) && row.terminals.length > 1 &&
              sameTag.find((c) => hasTerminals(row, c) && !hit(pages[c.page], x, c));
            if (!other) { verified.rowsOk++; continue; }
            explained.add(other);
            findings.push(finding("error", "COIL_TABLE_ZONE",
              `-${tag} contact ${term}: ตารางใต้ coil ระบุ ${x} แต่ที่นั่นเป็น contact ${there[0].terminals.slice(0, 3).join("-")} ส่วน contact ${term} อยู่ที่ ${zs(other.zone)}`,
              `แก้ ${x} เป็น ${place(pages[other.page], other)}`, coil.page, sheetHere, [mark(coil.page, xb(x)), mark(other.page, bb(other.line)), mark(target.index, bb(there[0].line))]));
            continue;
          }
          const occ = occurrences(target, tag);
          // labels already judged as contacts are not looked at a second time, less exactly
          const judged = new Set(here.map((c) => c.line));
          if (occ.some(([ln, z]) => !judged.has(ln) && x.inZones(target.sheet, z))) { verified.rowsOk++; continue; }
          const close = here.find((c) => hit(target, x, c) === 1);
          if (close) {
            findings.push(finding("warning", "NEAR_ZONE",
              `-${tag} contact ${term}: ตารางใต้ coil ระบุ ${x} แต่สัญลักษณ์อยู่ในช่อง ${zs(close.zone)} ใกล้เส้นแบ่งช่อง`,
              `ดูด้วยตาว่าควรเป็น ${x} หรือ ${zs(close.zone)}`, coil.page, sheetHere, [mark(coil.page, xb(x)), mark(close.page, bb(close.line))]));
            continue;
          }
          const byTerm = here.filter((c) => row.terminals.some((t) => c.terminals.includes(t)));
          const match = byTerm.length ? byTerm : here;
          // elsewhere in the set: a contact with these terminals that no row points at
          const stray = sameTag.filter((c) => c.page !== target.index &&
            !listedIn(c) && row.terminals.some((t) => c.terminals.includes(t)));
          const key = `${coil.page}|${coil.line.x0}|${x}`;
          if (!stray.length && strayFor.has(key)) stray.push(strayFor.get(key)); // other poles of the same contact
          if (!match.length && stray.length) {
            const best = stray[0];
            strayFor.set(key, best);
            explained.add(best);
            findings.push(finding("error", "COIL_TABLE_ZONE",
              `-${tag} contact ${term}: ตารางใต้ coil ระบุ ${x} แต่ contact ${term} อยู่ที่ ${zs(best.zone)}`,
              `แก้ ${x} เป็น ${place(pages[best.page], best)}`, coil.page, sheetHere, [mark(coil.page, xb(x)), mark(best.page, bb(best.line))]));
          } else if (match.length) {
            // the one with most terminals in common, then the nearest to the zone named
            const away = (c) => Math.abs(c.zone.col - x.col) + Math.abs(c.zone.row.charCodeAt(0) - x.row.charCodeAt(0)) + (listedIn(c) ? 3 : 0);
            const common = (c) => row.terminals.filter((t) => c.terminals.some((o) => plain(o) === plain(t))).length;
            const best = match.slice().sort((a, b) => common(b) - common(a) || away(a) - away(b))[0];
            explained.add(best);
            findings.push(finding("error", "COIL_TABLE_ZONE",
              `-${tag} contact ${term}: ตารางใต้ coil ระบุ ${x} แต่ contact อยู่ที่ ${zs(best.zone)}`,
              `แก้ ${x} เป็น ${place(pages[best.page], best)}`, coil.page, sheetHere, [mark(coil.page, xb(x)), mark(best.page, bb(best.line))]));
          } else if (occ.length) {
            // contacts without a reference of their own: name every place, the nearest first
            const at = [...new Set(occ.map(([o]) => symbolZone(target, o)))].slice(0, 4);
            findings.push(finding("error", "COIL_TABLE_ZONE",
              `-${tag} contact ${term}: ตารางใต้ coil ระบุ ${x} แต่พบ -${tag} ที่ ${at.join(", ")}`,
              `แก้ ${x} เป็น ${at.join(" หรือ ")}`, coil.page, sheetHere, [mark(coil.page, xb(x))].concat(occ.map(([o]) => mark(target.index, bb(o))))));
          } else {
            findings.push(finding("error", "COIL_TABLE_MISSING",
              `-${tag} contact ${term}: ตารางใต้ coil ระบุ ${x} แต่ไม่พบ -${tag} ใน SHEET ${pad2(x.sheet)}`,
              `ตรวจสอบ contact ของ -${tag} หรือแก้ ${x}`, coil.page, sheetHere, [mark(coil.page, xb(x))]));
          }
        }
      }
    }

    // drawings with a numbering of their own (terminal plans: "/01.A15") are not meant here
    const ours = (p, x) => { const q = bySeries(p.index).get(x.sheet); return !!q && !!q.grid.rect(x.row, x.col, q.width, q.height); };
    const mostlyOurs = (p) => {
      const refs = [...p.looseXrefs, ...p.orphanTables.flatMap((t) => t.map((r) => r.xref))];
      return refs.filter((x) => ours(p, x)).length > refs.length / 2;
    };

    // 1b) contact tables whose coil could not be made out: say so instead of skipping them
    for (const p of pages) {
      for (const table of p.orphanTables || []) {
        if (table.length < 2 || !mostlyOurs(p)) continue;
        const refs = table.map((r) => String(r.xref));
        findings.push(finding("warning", "TABLE_NO_COIL",
          `ตาราง contact ${refs.length} แถว (${refs.slice(0, 3).join(", ")}${refs.length > 3 ? " ..." : ""}) หาอุปกรณ์เจ้าของตารางไม่พบ จึงยังไม่ได้ตรวจ`,
          "ตรวจตารางนี้ด้วยตนเอง (ชื่ออุปกรณ์อาจอยู่ห่างจากสัญลักษณ์ หรืออ่านชื่อไม่ออก)", p.index, p.sheet,
          table.map((r) => mark(p.index, xb(r.xref)))));
      }
    }

    // 1c) references whose device could not be made out: they are listed, not passed over.
    //     Wires that go on to another sheet (arrows, text along the wire) are not meant.
    for (const p of pages) {
      if (p.kind !== "schematic" || !p.series || p.legend || isList(p) || !mostlyOurs(p)) continue;
      const loose = (p.looseXrefs || []).filter((x) => !x.arrow && x.line.rot === 0)
        .concat((p.orphanTables || []).filter((t) => t.length < 2).map((t) => t[0].xref))
        .filter((x) => ours(p, x));
      if (!loose.length) continue;
      const refs = loose.map(String);
      findings.push(finding("warning", "REF_UNCHECKED",
        `เลขอ้างอิง ${refs.length} จุด (${refs.slice(0, 4).join(", ")}${refs.length > 4 ? " ..." : ""}) ระบุไม่ได้ว่าเป็นของอุปกรณ์ใด จึงยังไม่ได้ตรวจ`,
        "ตรวจจุดเหล่านี้ด้วยตนเอง", p.index, p.sheet, loose.map((x) => mark(p.index, xb(x)))));
    }

    // 2) contacts -> back-reference points at the coil/device, and the coil table lists the contact
    for (const cl of contacts.values()) {
      const tag = cl[0].tag;
      const coilList = coils.get(sk(cl[0].page, tag)) || [];
      for (const c of cl) {
        const ref = c.backref;
        const here = zs(c.zone);
        const before = findings.length;
        verified.contacts++;
        const bySheet = bySeries(c.page);
        if (ref) {
          const target = bySheet.get(ref.sheet);
          const found = target ? coilList.filter((k) => k.page === target.index).map((k) => [hit(target, ref, k), k]) : [];
          let ok = found.some(([h]) => h === 2);
          const occ = target ? occurrences(target, tag) : [];
          if (!ok && target) {
            const contactLines = new Set(cl.map((k) => k.line).concat(coilList.map((k) => k.line)));
            const others = occ.filter(([ln]) => !contactLines.has(ln));
            ok = others.some(([ln, z]) => (ln.points ? SC.fit(target, ref, ln.points) === 2 : ref.inZones(target.sheet, z)));
            const beside = ok || target.equipmentList ? null : others.find(([ln, z]) => ln.points && ref.inZones(target.sheet, z));
            if (beside) {
              const at = symbolZone(target, beside[0]);
              findings.push(finding("warning", "NEAR_ZONE",
                `-${tag} ที่ ${here} ระบุตำแหน่งอุปกรณ์เป็น ${ref} แต่สัญลักษณ์อยู่ในช่อง ${at} ใกล้เส้นแบ่งช่อง`,
                `ดูด้วยตาว่าควรเป็น ${ref} หรือ ${at}`, c.page, c.zone.sheet, [mark(c.page, xb(ref)), mark(target.index, bb(beside[0]))]));
              ok = true;
            }
            if (!ok && target.equipmentList) ok = occ.some(([ln]) => inListRow(target, ln, ref));
          }
          const near = ok ? null : found.find(([h]) => h === 1);
          if (near) {
            const k = near[1];
            findings.push(finding("warning", "NEAR_ZONE",
              `contact -${tag} ที่ ${here} ระบุตำแหน่ง coil เป็น ${ref} แต่ coil อยู่ในช่อง ${zs(k.zone)} ใกล้เส้นแบ่งช่อง`,
              `ดูด้วยตาว่าควรเป็น ${ref} หรือ ${zs(k.zone)}`, c.page, c.zone.sheet, [mark(c.page, xb(ref)), mark(k.page, bb(k.line))]));
            ok = true;
          }
          if (!ok) {
            if (!target) {
              findings.push(finding("error", "BACKREF_SHEET_MISSING", `contact -${tag} ที่ ${here} อ้างถึง ${ref} แต่ไม่มี SHEET ${pad2(ref.sheet)} ในชุดแบบ`,
                `ตรวจสอบเลข SHEET ใน ${ref}`, c.page, c.zone.sheet, [mark(c.page, xb(ref))]));
            } else if (coilList.length) {
              const k = coilList[0];
              findings.push(finding("error", "BACKREF_ZONE", `contact -${tag} ที่ ${here} ระบุตำแหน่ง coil เป็น ${ref} แต่ coil -${tag} อยู่ที่ ${zs(k.zone)}`,
                `แก้ ${ref} เป็น ${place(pages[k.page], k)}`, c.page, c.zone.sheet, [mark(c.page, xb(ref)), mark(k.page, bb(k.line))]));
            } else if (occ.length) {
              const ln = occ[0][0];
              const z = symbolZone(target, ln);
              const band = target.equipmentList ? listRow(target, ln) : null;
              if (band) {
                // equipment list: the reference should point at the symbol in the device's row
                const rows = bandRows(target, band);
                findings.push(finding("error", "BACKREF_ZONE",
                  `-${tag} ที่ ${here} อ้างถึง ${ref} แต่ในตารางอุปกรณ์ SHEET ${pad2(ref.sheet)} แถวของ -${tag} อยู่ที่แถว ${rows} (ชื่ออยู่ที่ ${z})`,
                  `แก้ ${ref} ให้ชี้ไปที่สัญลักษณ์ในแถวของ -${tag} (แถว ${rows})`, c.page, c.zone.sheet,
                  [mark(c.page, xb(ref))].concat(occ.map(([o]) => mark(target.index, bb(o))))));
                continue;
              }
              findings.push(finding("error", "BACKREF_ZONE", `contact -${tag} ที่ ${here} ระบุตำแหน่งอุปกรณ์เป็น ${ref} แต่พบ -${tag} ที่ ${z}`,
                `แก้ ${ref} เป็น ${z}`, c.page, c.zone.sheet, [mark(c.page, xb(ref))].concat(occ.map(([o]) => mark(target.index, bb(o))))));
            } else {
              const seen = elsewhere(c.page, tag, cl);
              findings.push(finding("error", "BACKREF_NOT_FOUND",
                `contact -${tag} ที่ ${here} อ้างถึง ${ref} แต่ไม่พบ -${tag} ใน SHEET ${pad2(ref.sheet)}${seen.length ? ` (พบที่ ${seen.map((o) => o.at).join(", ")})` : ""}`,
                seen.length === 1 ? `แก้ ${ref} เป็น ${seen[0].at}` : `ตรวจสอบตำแหน่งอุปกรณ์ -${tag} หรือแก้ ${ref}`, c.page, c.zone.sheet,
                [mark(c.page, xb(ref))].concat(seen.map((o) => o.mark))));
            }
          }
        }
        if (coilList.length && coilList[0].rows.length && !explained.has(c)) {
          if (!listedIn(c)) {
            const k = coilList[0];
            // the row meant for this contact: same terminals, else one pointing at this sheet
            // a row with the same terminals, or one for this sheet that no contact answers to
            const mine = cl.filter((o) => o !== c);
            const rowsHere = k.rows.filter((r) => r.xref.sheet === c.zone.sheet);
            const open = rowsHere.filter((r) => !mine.some((o) => hit(pages[o.page], r.xref, o)));
            const near = open.find((r) => r.terminals.some((t) => c.terminals.includes(t))) || open[0];
            const where = `ตารางใต้ coil -${tag} (ที่ ${zs(k.zone)})`;
            const term = c.terminals.length ? ` ${c.terminals.slice().sort().join("-")}` : "";
            const msg = near
              ? `contact -${tag} ที่ ${here}: ${where} ระบุ ${near.terminals.join("-") || "contact"} ไว้ที่ ${near.xref} ไม่ใช่ ${here}`
              : `contact -${tag}${term} ที่ ${here}: ${where} ไม่มีแถวของ contact นี้`;
            const fix = near ? `แก้ ${near.xref} เป็น ${here} หรือตรวจตำแหน่ง contact นี้` : `เพิ่มแถว${term} ${here} ในตารางใต้ coil -${tag}`;
            findings.push(finding("error", "CONTACT_NOT_LISTED", msg, fix, c.page, c.zone.sheet,
              [mark(c.page, bb(c.line))].concat((near ? [near] : k.rows).map((r) => mark(k.page, xb(r.xref))))));
          }
        }
        if (findings.length === before) verified.contactsOk++;
      }
    }

    // 2b) devices that name their place in the equipment list ("-K2 /57.D4" under the coil)
    findings.push(...listFindings());

    // 2c) the positions the part list gives for each device; 2d) wires to other sheets
    findings.push(...listPositions());
    findings.push(...wireEnds());

    // 3) BOM (only on request): every designation must appear on (at least one of) the sheets of each SHEET
    //    cell of its row, and every listed sheet must show at least one of the row's devices
    const bomTags = new Set();
    for (const p of opts.bom ? pages : []) {
      const bySheet = bySeries(p.index);
      const sameSeries = pages.filter((q) => q.kind === "schematic" && q.series === p.series && q.sheet !== null);
      for (const row of p.bomRows) {
        const names = row.designations.slice(0, 4).join(", ") + (row.designations.length > 4 ? "..." : "");
        const sheetMarks = (cell) => (cell ? cell.lines : row.sheetLines).map((ln) => mark(p.index, bb(ln)));
        for (const s of row.sheets.filter((s) => !bySheet.get(s))) {
          findings.push(finding("error", "BOM_SHEET_MISSING", `BOM: ${names} ระบุ SHEET ${pad2(s)} ซึ่งไม่มีในชุดแบบ`,
            `แก้เลข SHEET ${pad2(s)}`, p.index, p.sheet, sheetMarks(row.cells.find((c) => c.sheets.includes(s)))));
        }
        const split = row.cells.length > 1;
        for (const d0 of row.designations) {
          const d = resolveName(d0, sameSeries);
          bomTags.add(d);
          const foundOn = [...new Set(sameSeries.filter((q) => q.tokens.has(d)).map((q) => q.sheet))].sort((a, b) => a - b);
          const desigMarks = row.desigLines.filter((ln) => compact(ln.text).includes(d0) || compact(ln.text).includes(d)).map((ln) => mark(p.index, bb(ln)));
          if (!foundOn.length) {
            if (row.sheets.length) {
              findings.push(finding("warning", "BOM_NOT_FOUND", `BOM: ไม่พบ -${d} ใน SHEET ${row.sheets.map(pad2).join(", ")} (และไม่พบในหน้าอื่น)`,
                `ตรวจสอบชื่ออุปกรณ์ ${d} ในแบบ`, p.index, p.sheet, desigMarks.length ? desigMarks : row.desigLines.map((ln) => mark(p.index, bb(ln)))));
            }
            continue;
          }
          for (const cell of row.cells) {
            if (cell.sheets.some((s) => foundOn.includes(s))) continue;
            const where = foundOn.map(pad2).join(", ");
            const part = split ? ` (ช่อง SHEET ${cell.sheets.map(pad2).join(", ")})` : "";
            findings.push(finding("error", "BOM_NOT_ON_SHEET", `BOM: ${d} ระบุ SHEET ${cell.sheets.map(pad2).join(", ")}${part ? " สำหรับสัญลักษณ์ส่วนนั้น" : ""} แต่พบ -${d} ที่ SHEET ${where}`,
              `แก้ช่อง SHEET ของ ${d}${part} หรือตรวจชื่อ -${d} ในแบบ SHEET ${cell.sheets.map(pad2).join(", ")}`,
              p.index, p.sheet, desigMarks.concat(sheetMarks(cell))));
          }
        }
        for (const cell of row.cells) {
          for (const s of cell.sheets) {
            const q = bySheet.get(s);
            if (q && !row.designations.some((d) => q.tokens.has(resolveName(d, sameSeries)))) {
              findings.push(finding("warning", "BOM_SHEET_UNUSED", `BOM: SHEET ${pad2(s)} ไม่มีอุปกรณ์ในแถวนี้ (${names})`,
                `ตรวจสอบเลข SHEET ${pad2(s)} หรือชื่ออุปกรณ์ในแบบ SHEET ${pad2(s)}`, p.index, p.sheet, sheetMarks(cell)));
            }
          }
        }
      }
    }

    // 3b) BOM symbols: the symbol of the row must be the one drawn next to the device
    if (opts.bom) findings.push(...symbolFindings(pages));

    // 4) coils on schematics that the BOM does not list (only when a BOM exists)
    if (bomTags.size) {
      for (const cl of coils.values()) {
        const tag = cl[0].tag;
        if (!bomTags.has(tag)) {
          const c = cl[0];
          findings.push(finding("warning", "NOT_IN_BOM", `coil -${tag} ไม่มีใน BOM`, `เพิ่ม ${tag} ใน BOM`, c.page, c.zone.sheet, [mark(c.page, bb(c.line))]));
        }
      }
    }

    const seen = new Set();
    findings = findings.filter((f) => {
      const key = f.code + "\u0000" + f.message;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    findings = mergeTableRows(findings);

    let coilCount = 0, rowCount = 0, contactCount = 0;
    for (const cl of coils.values()) { coilCount += cl.length; for (const c of cl) rowCount += c.rows.length; }
    for (const cl of contacts.values()) contactCount += cl.length;
    const stats = {
      pages: pages.length,
      schematic_pages: pages.filter((p) => p.kind === "schematic").length,
      bom_pages: pages.filter((p) => p.kind === "bom").length,
      coils: coilCount,
      contact_rows: rowCount,
      contacts: contactCount,
      bom_designations: bomTags.size,
      bom_checked: !!opts.bom,
      table_rows_checked: verified.rows,
      table_rows_ok: verified.rowsOk,
      contacts_checked: verified.contacts,
      contacts_ok: verified.contactsOk,
      list_cells_checked: verified.cells,
      list_cells_ok: verified.cellsOk,
      wires_checked: verified.wires,
      wires_ok: verified.wiresOk,
      errors: findings.filter((f) => f.severity === "error").length,
      warnings: findings.filter((f) => f.severity === "warning").length,
    };
    const pageMeta = pages.map((p) => ({
      index: p.index, sheet: p.sheet, series: p.series, kind: p.kind, width: p.width, height: p.height,
      grid: p.grid ? { cols: p.grid.cols, rows: p.grid.rows, colTicks: p.grid.colTicks, rowTicks: p.grid.rowTicks } : null,
    }));
    return { pages: pageMeta, findings, stats };
  }

  SC.check = check;
})(typeof globalThis !== "undefined" ? (globalThis.SC = globalThis.SC || {}) : (self.SC = self.SC || {}));
