/* Page model: sheet number, drawing series, zone grid and the elements the checker needs. */
(function (SC) {
  "use strict";

  const XREF = /\/(\d{1,3})\.?([A-L])(\d{1,2})/g; // the dot is tiny and sometimes lost
  const TAG = /-([0-9]*[A-Z][A-Z0-9]*)/g;
  const DIGITS = /^\d{1,3}$/;
  // words that appear after a dash in switch labels ("ON-OFF") but are not device tags
  const NOT_TAGS = new Set(["ON", "OFF", "AUTO", "MAN", "MANUAL", "TEST", "RESET", "LOCAL", "REMOTE", "RAISE",
    "LOWER", "STOP", "START", "OPEN", "CLOSE", "TRIP", "ALARM", "SPARE", "GND", "PE"]);
  const RATING = /^\d+(?:\.\d+)?(?:A|KA|MA|V|KV|VA|KVA|W|KW)\.?$/; // "32A.", "6A", "24V"
  // ("0N", "0FF" are switch positions read with a zero, not terminals)
  const TERM = /^(?!0[A-Z])(?:[A-Z][0-9]{1,2}\.[0-9]{1,3}|[0-9]{1,3}[A-Z]?|[A-Z][0-9]{1,2}|[0-9]{1,2}\.[0-9]{1,3})$/;

  const compact = (s) => s.replace(/ /g, "");
  const isAlnum = (c) => /[\p{L}\p{N}]/u.test(c);
  const zkey = (row, col) => row + col;
  const pad2 = (n) => String(n).padStart(2, "0");

  // --- grid -------------------------------------------------------------------

  class Grid {
    constructor(cols, rows, colTicks, rowTicks) {
      this.cols = cols; // [[label, centre x]]
      this.rows = rows; // [[label, centre y]]
      this.colTicks = colTicks || [];
      this.rowTicks = rowTicks || [];
    }
    zone(x, y) {
      if (!this.cols.length || !this.rows.length) return null;
      return [cell(this.rows, this.rowTicks, y), cell(this.cols, this.colTicks, x)];
    }
    /** Rectangle of a zone (page edges for the outer rows and columns). */
    rect(row, col, w, h) {
      const span = (cells, ticks, lab, max) => {
        const k = cells.findIndex(([l]) => String(l) === String(lab));
        if (k < 0) return null;
        const c = cells[k][1];
        let lo, hi;
        if (ticks.length) {
          lo = Math.max(0, ...ticks.filter((t) => t <= c)); hi = Math.min(max, ...ticks.filter((t) => t > c));
        } else {
          lo = k ? (cells[k - 1][1] + c) / 2 : 0; hi = k + 1 < cells.length ? (c + cells[k + 1][1]) / 2 : max;
        }
        return [lo, hi];
      };
      const xs = span(this.cols, this.colTicks, col, w), ys = span(this.rows, this.rowTicks, row, h);
      return xs && ys ? [xs[0], ys[0], xs[1], ys[1]] : null;
    }
    /** Every zone a rectangle touches (slightly shrunk so a hairline overlap does not count). */
    zones(box) {
      const [x0, y0, x1, y1] = box;
      const dx = Math.min(0.5, (x1 - x0) / 4), dy = Math.min(0.5, (y1 - y0) / 4);
      const out = new Set();
      for (const x of [x0 + dx, (x0 + x1) / 2, x1 - dx]) {
        for (const y of [y0 + dy, (y0 + y1) / 2, y1 - dy]) {
          const z = this.zone(x, y);
          if (z) out.add(zkey(z[0], z[1]));
        }
      }
      return out;
    }
  }

  function cell(cells, ticks, v) {
    if (ticks.length) {
      const k = ticks.filter((t) => t <= v).length;
      for (const [lab, c] of cells) if (ticks.filter((t) => t <= c).length === k) return lab;
    }
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k][1];
      const lo = k ? (cells[k - 1][1] + c) / 2 : -Infinity;
      const hi = k + 1 < cells.length ? (c + cells[k + 1][1]) / 2 : Infinity;
      if (lo <= v && v < hi) return cells[k][0];
    }
    return cells[0][0];
  }

  function ticks(strokes, w, h) {
    const xs = [], ys = [];
    for (const st of strokes) {
      if (st.pts.length !== 2) continue;
      const [[ax, ay], [bx, by]] = st.pts;
      if (Math.abs(ax - bx) < 0.05 && Math.abs(ay - by) > 0.004 * h && Math.abs(ay - by) < 0.04 * h && Math.max(ay, by) < 0.07 * h) xs.push(ax);
      if (Math.abs(ay - by) < 0.05 && Math.abs(ax - bx) > 0.004 * w && Math.abs(ax - bx) < 0.04 * w && Math.max(ax, bx) < 0.06 * w) ys.push(ay);
    }
    return [dedupe(xs), dedupe(ys)];
  }

  function dedupe(vals, tol = 1.0) {
    const out = [];
    for (const v of vals.slice().sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1] > tol) out.push(v);
    return out;
  }

  function monotonic(cells, key) {
    const out = [];
    for (const [lab, c] of cells) if (!out.length || key(lab) > key(out[out.length - 1][0])) out.push([lab, c]);
    return out.length >= 3 ? out : [];
  }

  function median(a) {
    const s = a.slice().sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)];
  }

  function dropOutliers(cells) {
    if (cells.length < 4) return cells;
    const steps = [];
    for (let i = 0; i + 1 < cells.length; i++) steps.push((cells[i + 1][1] - cells[i][1]) / (cells[i + 1][0] - cells[i][0]));
    const step = median(steps);
    const base = median(cells.map(([k, c]) => c - k * step));
    return cells.filter(([k, c]) => Math.abs(c - (base + k * step)) < 0.25 * step);
  }

  function fill(cells, idx, lab, limit) {
    if (cells.length < 3) return cells;
    const known = new Map(cells.map(([l, c]) => [idx(l), c]));
    const ks = [...known.keys()].sort((a, b) => a - b);
    const steps = [];
    for (let i = 0; i + 1 < ks.length; i++) steps.push((known.get(ks[i + 1]) - known.get(ks[i])) / (ks[i + 1] - ks[i]));
    const step = median(steps);
    const out = new Map(known);
    for (let k = ks[0]; k <= ks[ks.length - 1]; k++) {
      if (!out.has(k)) {
        const a = Math.max(...ks.filter((x) => x < k));
        out.set(k, known.get(a) + (k - a) * step);
      }
    }
    let k = ks[0] - 1;
    while (k >= 1 && out.get(k + 1) - step > step * 0.4) { out.set(k, out.get(k + 1) - step); k--; }
    k = ks[ks.length - 1] + 1;
    while (out.get(k - 1) + step < limit - step * 0.3 && k - ks[ks.length - 1] <= 2) { out.set(k, out.get(k - 1) + step); k++; }
    return [...out.keys()].sort((a, b) => a - b).map((k2) => [lab(k2), out.get(k2)]);
  }

  function usableTicks(tk, cells) {
    if (cells.length < 2) return [];
    const keep = [];
    for (let i = 0; i + 1 < cells.length; i++) {
      const a = cells[i][1], b = cells[i + 1][1];
      const between = tk.filter((t) => a < t && t < b);
      if (between.length !== 1) return [];
      keep.push(between[0]);
    }
    return keep;
  }

  function findGrid(lines, w, h, strokes) {
    const cols = new Map(), rows = new Map();
    for (const ln of lines) {
      const t = ln.text.trim();
      if (ln.rot === 0 && DIGITS.test(t) && ln.cy < 0.06 * h) {
        const k = parseInt(t, 10);
        if (!cols.has(k)) cols.set(k, []);
        cols.get(k).push(ln.cx);
      }
      if (ln.rot === 0 && /^[A-L]$/.test(t) && (ln.cx < 0.05 * w || ln.cx > 0.95 * w)) {
        if (!rows.has(t)) rows.set(t, []);
        rows.get(t).push(ln.cy);
      }
    }
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    let colList = [...cols].filter(([k]) => k >= 1 && k <= 20).map(([k, v]) => [k, avg(v)]).sort((a, b) => a[1] - b[1]);
    let rowList = [...rows].map(([k, v]) => [k, avg(v)]).sort((a, b) => a[1] - b[1]);
    colList = dropOutliers(monotonic(colList, (l) => l));
    rowList = monotonic(rowList, (r) => r.charCodeAt(0));
    rowList = dropOutliers(rowList.map(([r, y]) => [r.charCodeAt(0) - 64, y])).map(([k, y]) => [String.fromCharCode(64 + k), y]);
    colList = fill(colList, (l) => l, (k) => k, 0.97 * w);
    rowList = fill(rowList, (l) => l.charCodeAt(0) - 64, (k) => String.fromCharCode(64 + k), 0.97 * h);
    const [cx, ry] = ticks(strokes || [], w, h);
    return new Grid(colList, rowList, usableTicks(cx, colList), usableTicks(ry, rowList));
  }

  // --- title block ---------------------------------------------------------------

  function findSheetNumber(lines, w, h) {
    const labels = lines.filter((ln) => compact(ln.text) === "SHEET" && ln.cx > 0.6 * w && ln.cy > 0.75 * h);
    if (!labels.length) return null;
    const lab = labels.reduce((a, b) => (b.cx + b.cy > a.cx + a.cy ? b : a));
    let best = null;
    for (const ln of lines) {
      const t = compact(ln.text);
      if (!/^\d+$/.test(t) || ln === lab) continue;
      if (ln.y0 < lab.y1 - 0.2 * lab.height || ln.y0 > lab.y1 + 6 * lab.height) continue;
      if (ln.cx < lab.x0 - 3 * lab.height || ln.cx > lab.x1 + 3 * lab.height) continue;
      const d = ln.y0 - lab.y1;
      if (!best || d < best[0]) best = [d, parseInt(t, 10)];
    }
    return best ? best[1] : null;
  }

  // "DRAWING NO." / "DWG. NO. :" of the title block; the "NO." is often read as a separate word
  const DWG_LABEL = /^(?:DRAWING|DWG\.?)(?:NO\.?)?:?$/;
  // drawing numbers look like CD-PP1005B-4S-02; anything else is another field
  const DWG_NUMBER = /^[A-Z]{1,4}-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
  // ... with the number in the same piece of text: "DRAWING NO.: CD-PP0972D-3S-40"
  const DWG_FIELD = /^(?:DRAWING|DWG\.?)NO\.?:?([A-Z]{1,4}-[A-Z]{1,3}\d*[A-Z0-9]*(?:-[A-Z0-9]+)*-\d{1,3})$/;
  const isDwgLabel = (ln, h) => ln.rot === 0 && ln.cy > 0.75 * h && (DWG_LABEL.test(compact(ln.text)) || DWG_FIELD.test(compact(ln.text)));

  const splitNumber = (text) => {
    const m = /^(.+?)-?(\d{1,3})$/.exec(text);
    return m ? [m[1].replace(/-+$/, ""), parseInt(m[2], 10)] : [text, null];
  };

  /** [series, number, read from real text?] of the title block. */
  function findDrawingNumber(lines, w, h) {
    const labels = lines.filter((ln) => isDwgLabel(ln, h)).sort((a, b) => b.cy - a.cy);
    const real = (parts) => parts.every((ln) => !ln.glyphs.length);
    for (const lab of labels) {
      const field = DWG_FIELD.exec(compact(lab.text));
      if (field) return [...splitNumber(field[1]), real([lab])];
      const H = lab.height;
      const desc = lines.filter((ln) => compact(ln.text) === "DESCRIPTION" && Math.abs(ln.cy - lab.cy) < H && ln.x0 > lab.x1).map((ln) => ln.x0);
      const right = desc.length ? Math.min(...desc) : lab.x1 + 60 * H;
      // the number may come in pieces ("CD-", "PP0961B-", "4S-", "16"); the fields after it
      // on the same line (revision, next sheet) stand further away
      const joined = (parts) => {
        parts.sort((a, b) => a.x0 - b.x0);
        let k = 1;
        while (k < parts.length && parts[k].x0 - parts[k - 1].x1 < 2.5 * H) k++;
        const own = parts.slice(0, k);
        const text = own.map((ln) => compact(ln.text)).join("");
        return DWG_NUMBER.test(text) ? [...splitNumber(text), real(own)] : null;
      };
      // the number stands on the line of the label ("DRAWING NO.: CD-PP0972D-3S-40") ...
      const beside = joined(lines.filter((ln) => ln.rot === 0 && Math.abs(ln.cy - lab.cy) < 0.6 * H && ln.x0 > lab.x1 - 0.5 * H && ln.x0 < right));
      if (beside && beside[1] !== null) return beside;
      // ... or under it
      const parts = lines.filter((ln) => ln.rot === 0 && ln.cy - lab.cy > 0 && ln.cy - lab.cy < 4 * H && ln.cx > lab.x0 - 3 * H && ln.cx < right);
      if (!parts.length) continue;
      const row = parts.reduce((a, b) => (b.cy < a.cy ? b : a)).cy;
      const under = joined(parts.filter((ln) => Math.abs(ln.cy - row) < 0.6 * H));
      if (under) return under;
      // a neighbouring field a little higher hides the row of the number: take the number alone
      const alone = parts.filter((ln) => /^[A-Z]{1,4}-[A-Z]{1,3}\d{3,}[A-Z]?\d*(?:-[A-Z0-9]+)*-\d{1,3}$/.test(compact(ln.text)));
      if (alone.length === 1) return [...splitNumber(compact(alone[0].text)), real(alone)];
    }
    return [null, null, false];
  }

  // --- real text from pdf.js -----------------------------------------------------

  // Boxes of real text hug the capitals, as the boxes of stroke text do: with the font's
  // full ascent and descent a name and the reference under it would overlap.
  const CAP = 0.74;

  /** Text the PDF stores as real text (TrueType fonts, vendor drawings) as TextLines. */
  function realTextLines(items, vt) {
    const lines = [];
    let cur = null;
    for (const it of items) {
      const t = it.transform;
      const fs = Math.hypot(t[2], t[3]) || Math.hypot(t[0], t[1]);
      const sx = Math.hypot(t[0], t[1]) || 1;
      const dir = [t[0] / sx, t[1] / sx];
      const up = [-dir[1], dir[0]];
      const o = [t[4], t[5]];
      const along = it.width || 0;
      const corners = [];
      for (const a of [0, along]) for (const u of [-0.02, CAP]) {
        const px = o[0] + dir[0] * a + up[0] * u * fs, py = o[1] + dir[1] * a + up[1] * u * fs;
        corners.push([vt[0] * px + vt[2] * py + vt[4], vt[1] * px + vt[3] * py + vt[5]]);
      }
      const dx = vt[0] * dir[0] + vt[2] * dir[1], dy = vt[1] * dir[0] + vt[3] * dir[1];
      let rot;
      if (Math.abs(dx) >= Math.abs(dy)) rot = dx > 0 ? 0 : 2;
      else rot = dy < 0 ? 1 : 3;
      const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
      const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const str = it.str || "";
      if (!str.trim()) { if (cur) cur.pendingSpace = true; continue; }
      if (rot === 2) { cur = null; continue; }
      // reading-frame coordinates of the run start/end and baseline
      const start = corners[0], end = corners[2];
      const u0 = rot === 0 ? start[0] : rot === 1 ? -start[1] : start[1];
      const u1 = rot === 0 ? end[0] : rot === 1 ? -end[1] : end[1];
      const base = rot === 0 ? start[1] : start[0];
      if (cur && cur.rot === rot && Math.abs(cur.base - base) < 0.25 * fs && u0 - cur.u1 > -0.5 * fs && u0 - cur.u1 < 1.5 * fs) {
        cur.text += (cur.pendingSpace || u0 - cur.u1 > 0.25 * fs ? " " : "") + str;
        cur.box = [Math.min(cur.box[0], box[0]), Math.min(cur.box[1], box[1]), Math.max(cur.box[2], box[2]), Math.max(cur.box[3], box[3])];
        cur.u1 = u1;
        cur.pendingSpace = false;
      } else {
        cur = { text: str, rot, box, u1, base, fs, pendingSpace: false };
        lines.push(cur);
      }
    }
    return lines.map((l) => {
      const t = l.text.trim();
      const hgt = l.rot === 0 ? l.box[3] - l.box[1] : l.box[2] - l.box[0];
      return new SC.TextLine(t, l.rot, l.box[0], l.box[1], l.box[2], l.box[3], hgt, []);
    }).filter((l) => l.text);
  }

  /**
   * One reference in several pieces: when a zone is corrected by hand, "/47.B1" becomes
   * "/47." in stroke text, "C" in a TrueType font and "1" in stroke text again.  The pieces
   * are joined into one line; what stood before the reference stays a line of its own.
   */
  function joinSplitRefs(lines, real) {
    const heads = lines.filter((ln) => ln.rot === 0 && /\/\d{1,3}\.?$/.test(ln.text));
    for (const hd of heads) {
      const next = (list, prev, re) => {
        let best = null;
        for (const t of list) {
          if (t.rot !== 0 || t === hd || !re.test(t.text) || t.height > 2.2 * hd.height) continue;
          const H = Math.max(hd.height, t.height), gap = t.x0 - prev.x1;
          if (Math.abs(hd.cy - t.cy) < 0.5 * H && gap > -0.6 * H && gap < 0.8 * H && (!best || gap < best.x0 - prev.x1)) best = t;
        }
        return best;
      };
      const row = next(real, hd, /^[A-L](?:\d{1,2})?(?=\s|$)/);
      if (!row) continue;
      const parts = [row];
      if (/^[A-L](?=\s|$)/.test(row.text)) {
        const col = next(lines, row, /^\d{1,2}$/) || next(real.filter((t) => t !== row), row, /^\d{1,2}$/);
        if (!col) continue;
        parts.push(col);
      }
      const k = hd.text.lastIndexOf("/");
      const x0 = hd.charBox(k, k + 1)[0];
      const all = [hd, ...parts];
      const ref = new SC.TextLine(hd.text.slice(k) + parts.map((t) => t.text).join(""), 0, x0, Math.min(...all.map((t) => t.y0)),
        parts[parts.length - 1].x1, Math.max(...all.map((t) => t.y1)), hd.height, []);
      for (const t of parts) for (const list of [lines, real]) if (list.includes(t)) list.splice(list.indexOf(t), 1);
      real.push(ref);
      const at = lines.indexOf(hd), head = hd.text.slice(0, k).trim();
      if (head) lines[at] = new SC.TextLine(head, 0, hd.x0, hd.y0, hd.charBox(k - 1, k)[2], hd.y1, hd.height, hd.glyphs);
      else lines.splice(at, 1);
    }
  }

  // --- tags, tokens and cross-references -----------------------------------------

  function tagsIn(text) {
    // device tags are written in capitals; lower-case words ('hysteresis') are not tags
    const t = compact(text).replace(/x/g, "X");
    const out = [];
    TAG.lastIndex = 0;
    let m;
    while ((m = TAG.exec(t))) {
      // a wire or dashed frame line just before the dash reads as "1": "1-WTIx1"
      if (m.index > 0 && isAlnum(t[m.index - 1]) && !(m.index === 1 && t[0] === "1")) continue;
      const tag = m[1];
      const end = m.index + m[0].length;
      if (end < t.length && t[end] === ".") continue; // terminal reference such as -X3.26
      if (end + 1 < t.length && t[end] === "/" && !/\d/.test(t[end + 1])) continue; // misread terminal dot
      if (end < t.length && /\p{Ll}/u.test(t[end])) continue; // a word: "-Time delay"
      if (/^\d+$/.test(tag) || tag.length < 2 || NOT_TAGS.has(tag)) continue;
      out.push(tag);
    }
    // device numbers alone on their line: "-47", "-86", "-51-2" (ANSI relays)
    const num = /^-(\d{2,3}(?:-\d{1,2})?)(?=\/|$)/.exec(t);
    if (num) out.push(num[1]);
    // two device numbers and a letter group: "-7-24LR"
    const pair = /^-(\d{1,2}-\d{1,2}[A-Z]{1,3})(?=\/|$)/.exec(t);
    if (pair) out.push(pair[1]);
    return out;
  }

  function tokens(text) {
    const out = new Set(tagsIn(text));
    for (let tok of text.toUpperCase().split(/[\s,]+/)) {
      tok = tok.replace(/^[-+()]+|[-+()]+$/g, "");
      if (/^\d{2,3}-\d{1,2}$/.test(tok)) { out.add(tok); continue; } // "51-1" (relay number)
      if (!tok || /^\d+$/.test(tok) || !/[A-Z]/.test(tok)) continue;
      out.add(tok);
      if (tok.includes(".")) out.add(tok.split(".")[0]); // terminal X3.26 -> strip X3
      if (tok.includes("/")) out.add(tok.split("/")[0]);
      if (tok.length > 2 && tok.endsWith("E")) out.add(tok.slice(0, -1)); // push-button symbol 'E'
    }
    // an O between the letters and the number of a name is a zero (TBO1 -> TB01)
    for (const tok of [...out]) {
      const z = tok.replace(/([A-Z])O(?=\d)/g, "$10");
      if (z !== tok) out.add(z);
    }
    // "-47", "-51-1", "-CPU-I": device names after a dash, digits only or hyphenated
    const re = /(?:^|[^0-9A-Z])-([0-9A-Z]+(?:-[0-9A-Z]+)*)/g;
    const up = compact(text.toUpperCase());
    let m;
    while ((m = re.exec(up))) {
      out.add(m[1]);
      for (let k = m[1].indexOf("-"); k > 0; k = m[1].indexOf("-", k + 1)) out.add(m[1].slice(0, k));
    }
    return out;
  }

  class XRef {
    constructor(sheet, row, col, line, bbox) {
      this.sheet = sheet; this.row = row; this.col = col; this.line = line; this.bbox = bbox;
    }
    toString() { return `/${pad2(this.sheet)}.${this.row}${this.col}`; }
    inZones(sheet, zones) { return this.sheet === sheet && zones.has(zkey(this.row, this.col)); }
  }

  function uncompact(text, k) {
    let n = -1;
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== " ") { n++; if (n === k) return i; }
    }
    return text.length - 1;
  }

  function xrefs(ln) {
    const out = [];
    const c = compact(ln.text);
    XREF.lastIndex = 0;
    let m;
    while ((m = XREF.exec(c))) {
      const i0 = uncompact(ln.text, m.index);
      // the zone number ends at a space: "/06.F3 3" is /06.F3 followed by the terminal 3
      // of the next table, not /06.F33
      const k0 = uncompact(ln.text, m.index + m[0].length - m[3].length);
      let k1 = k0;
      while (k1 < ln.text.length && k1 - k0 < m[3].length && /\d/.test(ln.text[k1])) k1++;
      const num = ln.text.slice(k0, k1);
      if (num.length < m[3].length) XREF.lastIndex = m.index + m[0].length - (m[3].length - num.length);
      out.push(new XRef(parseInt(m[1], 10), m[2], parseInt(num, 10), ln, ln.charBox(i0, k1)));
    }
    return out;
  }

  const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);

  // --- symbol geometry -----------------------------------------------------------

  const r1 = (v) => Math.round(v * 10) / 10;

  function boxes(strokes) {
    const out = [];
    for (const s of strokes) {
      const p = s.pts;
      if (p.length === 6 || p.length === 7) {
        // an outline drawn round with its last side left open or drawn past its start
        const at = (x, y) => p.some((q) => Math.abs(q[0] - x) < 0.05 && Math.abs(q[1] - y) < 0.05);
        if (s.x1 - s.x0 > 4 && s.y1 - s.y0 > 4 && s.x1 - s.x0 < 300 && s.y1 - s.y0 < 200 &&
          at(s.x0, s.y0) && at(s.x1, s.y0) && at(s.x0, s.y1) && at(s.x1, s.y1) &&
          p.every((q, k) => !k || Math.abs(q[0] - p[k - 1][0]) < 0.05 || Math.abs(q[1] - p[k - 1][1]) < 0.05)) out.push([s.x0, s.y0, s.x1, s.y1].map(r1));
        continue;
      }
      if (p.length !== 5 && p.length !== 4) continue;
      if (p.length === 5 && (Math.abs(p[0][0] - p[4][0]) > 0.05 || Math.abs(p[0][1] - p[4][1]) > 0.05)) continue;
      const xs = [...new Set(p.map((q) => r1(q[0])))].sort((a, b) => a - b);
      const ys = [...new Set(p.map((q) => r1(q[1])))].sort((a, b) => a - b);
      if (xs.length !== 2 || ys.length !== 2) continue;
      const wd = xs[1] - xs[0], ht = ys[1] - ys[0];
      if (wd > 1.5 && wd < 420 && ht > 1.5 && ht < 200) out.push([xs[0], ys[0], xs[1], ys[1]]);
    }
    return mergeTouching(out.concat(segmentBoxes(strokes)));
  }

  /** Rectangles put together from single lines and corners (the two coils of a latching relay). */
  function segmentBoxes(strokes) {
    const flat = new Map(), upright = new Set();
    for (const s of strokes) {
      const p = s.pts;
      if (p.length < 2 || p.length > 4) continue;
      for (let k = 0; k + 1 < p.length; k++) {
        const x0 = r1(Math.min(p[k][0], p[k + 1][0])), x1 = r1(Math.max(p[k][0], p[k + 1][0]));
        const y0 = r1(Math.min(p[k][1], p[k + 1][1])), y1 = r1(Math.max(p[k][1], p[k + 1][1]));
        if (y1 - y0 < 0.11 && x1 - x0 > 8 && x1 - x0 < 200) {
          const key = `${x0}|${x1}`;
          if (!flat.has(key)) flat.set(key, { x0, x1, ys: [] });
          flat.get(key).ys.push(y0);
        } else if (x1 - x0 < 0.11 && y1 - y0 > 5 && y1 - y0 < 60) upright.add(`${x0}|${y0}|${y1}`);
      }
    }
    const out = [];
    for (const { x0, x1, ys } of flat.values()) {
      if (ys.length < 2) continue;
      ys.sort((a, b) => a - b);
      for (let k = 0; k + 1 < ys.length; k++) {
        const a = ys[k], b = ys[k + 1];
        if (upright.has(`${x0}|${a}|${b}`) && upright.has(`${x1}|${a}|${b}`)) out.push([x0, a, x1, b]);
      }
    }
    return out;
  }

  function mergeTouching(bx, tol = 0.6) {
    bx = bx.slice();
    let merged = true;
    while (merged) {
      merged = false;
      outer: for (let i = 0; i < bx.length; i++) {
        for (let j = i + 1; j < bx.length; j++) {
          const a = bx[i], b = bx[j];
          if (a[0] - tol <= b[2] && b[0] - tol <= a[2] && a[1] - tol <= b[3] && b[1] - tol <= a[3]) {
            if (Math.abs((a[3] - a[1]) - (b[3] - b[1])) < 0.35 * Math.max(a[3] - a[1], b[3] - b[1])) {
              bx[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
              bx.splice(j, 1);
              merged = true;
              break outer;
            }
          }
        }
      }
    }
    return bx;
  }

  function attachedBoxes(ln, bx) {
    const H = ln.height;
    // the outline of a protection relay may run over half the sheet: long, but not high
    const holds = (b) => b[0] <= ln.x0 && ln.x1 <= b[2] && b[1] <= ln.y0 && ln.y1 <= b[3];
    const wide = bx.filter((b) => holds(b) && b[3] - b[1] < 10 * H && b[2] - b[0] < 70 * H).sort((a, b) => (a[2] - a[0]) * (a[3] - a[1]) - (b[2] - b[0]) * (b[3] - b[1]))[0];
    return bx.filter((b) => {
      if (b[2] - b[0] < 2 * H && b[3] - b[1] < 2 * H) return false;
      const below = b[1] - ln.y1 > -0.5 * H && b[1] - ln.y1 < 2.5 * H && b[0] - H < ln.cx && ln.cx < b[2] + H;
      const inside = b[0] <= ln.x0 && ln.x1 <= b[2] && b[1] <= ln.y0 && ln.y1 <= b[3] && b[2] - b[0] < 40 * H;
      const beside = Math.abs((b[1] + b[3]) / 2 - ln.cy) < 1.5 * H + (b[3] - b[1]) / 2 && b[0] - ln.x1 >= 0 && b[0] - ln.x1 < 2 * H;
      return below || inside || beside || b === wide;
    });
  }

  /**
   * Boxes that make up the device next to a tag: those within reach of the tag and the
   * ones chained to them (a breaker's handle box, then its pole boxes).
   */
  function deviceBoxes(ln, bx, tagLines) {
    const H = ln.height;
    const gap = (a, b) => Math.max(0, b[0] - a[2], a[0] - b[2], b[1] - a[3], a[1] - b[3]);
    const tagBox = [ln.x0, ln.y0, ln.x1, ln.y1];
    // a box belongs to the tag written left of it (coils and breakers in a row sit between
    // two tags), failing that to the nearest tag
    const owner = (b) => {
      let best = null, bd = Infinity, left = null, ld = Infinity;
      for (const [, t] of tagLines) {
        const d = gap([t.x0, t.y0, t.x1, t.y1], b);
        if (d < bd) { bd = d; best = t; }
        const dy = Math.max(0, b[1] - t.y1, t.y0 - b[3]);
        if (t.x1 <= b[0] + 0.5 * t.height && dy < 4 * t.height && b[0] - t.x1 < ld) { ld = b[0] - t.x1; left = t; }
      }
      return left && ld < 6 * left.height ? left : best;
    };
    const cand = bx.filter((b) => b[2] - b[0] < 150 && b[3] - b[1] < 100 &&
      b[0] < ln.x1 + 14 * H && b[2] > ln.x0 && b[1] < ln.y1 + 8 * H && b[3] > ln.y0 - 8 * H && owner(b) === ln);
    // to the right of the tag or below it
    const out = cand.filter((b) => gap(tagBox, b) <= 4.5 * H && (b[0] >= ln.x1 - 0.5 * H || b[1] >= ln.y1 - 0.5 * H));
    for (let added = true; added;) {
      added = false;
      for (const b of cand) {
        if (!out.includes(b) && out.some((o) => gap(o, b) <= 1.5 * H)) { out.push(b); added = true; }
      }
    }
    return out;
  }

  function coilAnchor(ln, bx) {
    const H = ln.height;
    let best = null;
    for (const b of bx) {
      // the tag written inside its device box ("-47" in a relay outline)
      if (b[0] <= ln.x0 && ln.x1 <= b[2] && b[1] <= ln.y0 && ln.y1 <= b[3] && b[2] - b[0] < 25 * H && b[3] - b[1] < 12 * H) {
        const area = (b[2] - b[0]) * (b[3] - b[1]);
        if (!best || best.side > -1 || area < best.area) best = { side: -1, gap: 0, area, c: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], b };
        continue;
      }
      // a double coil (latching relay SET/RESET) is two boxes side by side
      if (b[2] - b[0] > 120 || b[3] - b[1] > 40 || (b[2] - b[0] > 60 && b[3] - b[1] > 30)) continue;
      const bcx = (b[0] + b[2]) / 2, bcy = (b[1] + b[3]) / 2;
      if (Math.abs(bcy - ln.cy) > 1.5 * H + (b[3] - b[1]) / 2) continue;
      let gap, side;
      if (b[0] >= ln.x1 - 0.2 * H) { gap = b[0] - ln.x1; side = 0; }
      else if (b[2] <= ln.x0 + 0.2 * H) { gap = ln.x0 - b[2]; side = 1; }
      else continue;
      if (gap > 3 * H) continue;
      if (!best || side < best.side || (side === best.side && gap < best.gap)) best = { side, gap, c: [bcx, bcy], b };
    }
    if (best) return [best.c, best.b, true];
    return [[ln.cx, ln.cy], [ln.x0, ln.y0, ln.x1, ln.y1], false];
  }

  /**
   * The blades (slanted strokes) of the contact a label belongs to: the one nearest to the
   * label first, then the other poles of the same contact ("1-2 3-4 5-6" side by side), up
   * to the label of the next device.
   */
  function contactBlades(tagLn, refLn, { slanted, upright }, tagLines, reach = 6) {
    const H = tagLn.height;
    const x0 = Math.min(tagLn.x0, refLn.x0), x1 = Math.max(tagLn.x1, refLn.x1);
    const y0 = Math.min(tagLn.y0, refLn.y0), y1 = Math.max(tagLn.y1, refLn.y1);
    let best = null;
    for (const st of slanted) {
      const cx = (st.x0 + st.x1) / 2, cy = (st.y0 + st.y1) / 2;
      if (st.size < 0.8 * H || st.size > 5 * H) continue;
      let d;
      if (cy > y0 - H && cy < y1 + H) {
        // (the handle of a switch stands between its name and its first contact)
        if (cx > x1 - 0.8 * H && cx < x1 + (reach > 6 ? 9 : 4) * H) d = Math.max(0, st.x0 - x1) + Math.abs(cy - (y0 + y1) / 2);
        else if (cx < x0 && cx > x0 - 4 * H) d = 4 * H + x0 - cx;
      }
      if (d === undefined && cx > x0 - H && cx < x1 + 2 * H) {
        if (cy >= y1 && cy < y1 + 3 * H) d = 1.5 * H + cy - y1; // drawn sideways under its label
        else if (cy <= y0 && cy > y0 - 3 * H) d = 2.5 * H + y0 - cy;
      }
      if (d !== undefined && (!best || d < best.d)) best = { d, st, cx, cy };
    }
    if (!best) return [];
    // the contact stands on its wire: the end of the blade where a vertical line goes on
    const onWire = (st) => {
      const [[ax, ay], [bx, by]] = st.pts;
      const joins = (x, y) => upright.some((u) => Math.abs(u.x0 - x) < 0.08 * H && Math.min(Math.abs(u.y0 - y), Math.abs(u.y1 - y)) < 0.15 * H);
      const a = joins(ax, ay), b = joins(bx, by);
      return [a === b ? (ax + bx) / 2 : a ? ax : bx, (ay + by) / 2];
    };
    const out = [onWire(best.st)];
    if (best.cx <= x1 - 0.8 * H) return out;
    const next = Math.min(...tagLines.map(([, t]) => t).filter((t) => t.rot === 0 && t.x0 > x1 && t.y0 < best.cy + 2 * H && t.y1 > best.cy - 2 * H).map((t) => t.x0));
    const poles = slanted.map((st) => [(st.x0 + st.x1) / 2, (st.y0 + st.y1) / 2, st.size, st])
      .filter(([x, y, size]) => x > best.cx + 0.5 * H && x < next && Math.abs(y - best.cy) < 0.2 * H && Math.abs(size - best.st.size) < 0.15 * size).sort((a, b) => a[0] - b[0]);
    for (const [x, , , st] of poles) if (x - out[out.length - 1][0] < reach * H) out.push(onWire(st));
    return out;
  }

  /**
   * How well a reference fits a symbol.  `points`: [x, y, box?], the places it may be
   * referred to by.  2: a point lies in the zone named, or its box stands across the border;
   * 1: only just outside (NEAR of a zone); 0: elsewhere.
   */
  const EXACT = 0.08, ON_WIRE = 0.03, NEAR = 0.35;
  function fit(page, ref, points) {
    const r = page.grid.rect(ref.row, ref.col, page.width, page.height);
    if (!r) return 0;
    const off = (v, a, b) => Math.max(0, a - v, v - b) / (b - a);
    let best = 0;
    for (const [x, y, b] of points) {
      const dx = off(x, r[0], r[2]), dy = off(y, r[1], r[3]);
      const across = !b || (Math.min(b[2], r[2]) - Math.max(b[0], r[0]) > 0.5 && Math.min(b[3], r[3]) - Math.max(b[1], r[1]) > 0.5);
      if (across && dx <= (b ? EXACT : ON_WIRE) && dy <= EXACT) return 2;
      if (dx <= NEAR && dy <= NEAR) best = 1;
    }
    return best;
  }

  function contactAnchor(tagLn, refLn, geometry) {
    const H = tagLn.height;
    const x0 = Math.min(tagLn.x0, refLn.x0), x1 = Math.max(tagLn.x1, refLn.x1);
    const y0 = Math.min(tagLn.y0, refLn.y0), y1 = Math.max(tagLn.y1, refLn.y1);
    const cy = (y0 + y1) / 2;
    let best = null;
    for (const st of geometry) {
      if (st.size < 1.5 * H) continue;
      // a contact drawn sideways carries its label above or below it
      if (st.x1 > x0 && st.x0 < x1 && st.x1 - st.x0 < 12 * H) {
        const gap = st.y0 >= y1 - 0.3 * H ? st.y0 - y1 : st.y1 <= y0 + 0.3 * H ? y0 - st.y1 : -Infinity;
        if (gap >= -0.3 * H && gap < 2.5 * H) {
          const d = Math.max(0, gap) + 1.5 * H;
          if (!best || d < best.d) best = { d, sx: (x0 + x1) / 2, side: 0, sy: st.y0 >= y1 - 0.3 * H ? st.y0 : st.y1, below: st.y0 >= y1 - 0.3 * H };
        }
      }
      if (st.y1 < y0 - H || st.y0 > y1 + H) continue;
      const sx = (st.x0 + st.x1) / 2;
      let d, side;
      if (x0 - 5 * H < sx && sx < x0) { d = x0 - sx + 3 * H; side = -1; } // labels normally sit left of the contact
      else if (x1 < sx && sx < x1 + 5 * H) { d = sx - x1; side = 1; }
      else continue;
      if (!best || d < best.d) best = { d, sx, side };
    }
    if (!best) return [[(x0 + x1) / 2, cy], [x0, y0, x1, y1]];
    if (best.side === 0) {
      // the symbol right under (over) the label, as wide as the label
      const wy0 = best.below ? y1 - 0.3 * H : y0 - 3 * H, wy1 = best.below ? y1 + 3 * H : y0 + 0.3 * H;
      let bx0 = best.sx, bx1 = best.sx, by0 = best.sy, by1 = best.sy;
      for (const st of geometry) {
        if (st.x1 < x0 - H || st.x0 > x1 + H || st.y1 < wy0 || st.y0 > wy1) continue;
        bx0 = Math.min(bx0, Math.max(st.x0, x0 - H)); bx1 = Math.max(bx1, Math.min(st.x1, x1 + H));
        by0 = Math.min(by0, Math.max(st.y0, wy0)); by1 = Math.max(by1, Math.min(st.y1, wy1));
      }
      return [[best.sx, (by0 + by1) / 2], [bx0, by0, bx1, by1]];
    }
    const { sx, side } = best;
    const wx0 = side > 0 ? x1 : x0 - 4 * H, wx1 = side > 0 ? x1 + 4 * H : x0;
    const wy0 = y0 - H, wy1 = y1 + H;
    let bx0 = sx, by0 = cy, bx1 = sx, by1 = cy;
    for (const st of geometry) {
      if (st.x1 < wx0 || st.x0 > wx1 || st.y1 < wy0 || st.y0 > wy1) continue;
      bx0 = Math.min(bx0, Math.max(st.x0, wx0)); bx1 = Math.max(bx1, Math.min(st.x1, wx1));
      by0 = Math.min(by0, Math.max(st.y0, wy0)); by1 = Math.max(by1, Math.min(st.y1, wy1));
    }
    return [[(bx0 + bx1) / 2, cy], [bx0, by0, bx1, by1]];
  }

  /** Terminal number labels around a contact ("13", "14", "1.13"). */
  function nearTerminals(anchor, tagLn, lines) {
    const H = tagLn.height;
    return lines.filter((ln) => /^\d{1,3}(?:\.\d{1,3})?$/.test(compact(ln.text)) && Math.abs(ln.cx - anchor[0]) < 3 * H && Math.abs(ln.cy - anchor[1]) < 6 * H);
  }

  const isRating = (text) => {
    const t = compact(text).toUpperCase();
    return RATING.test(t) || /^\d+(?:\.\d+)?-\d+(?:\.\d+)?M?A$/.test(t); // "0.63-1A"
  };

  /**
   * A reference beside its name instead of under it:
   *   "/59.D4 [ -47X ]"   left of the box the name is written in
   *   "-F1"
   *   "20A  /60.C4"       after the rating, which stands under the name
   */
  function besideLabel(x, tagLines, lines, bx) {
    const r = x.line, H = r.height;
    let best = null;
    for (const [tag, ln] of tagLines) {
      if (ln === r || ln.rot !== 0) continue;
      const box = Math.abs(ln.cy - r.cy) < 1.5 * H && ln.x0 > r.x1 &&
        bx.find((b) => b[0] <= ln.x0 && ln.x1 <= b[2] && b[1] <= ln.y0 && ln.y1 <= b[3] && b[0] - r.x1 > -0.3 * H && b[0] - r.x1 < 2 * H && b[3] - b[1] < 8 * H);
      // both written inside the outline of the device ("-90 / TAPCON 230 / /57.E7")
      const both = !box && r.y0 > ln.y1 - 0.5 * H && r.y0 - ln.y1 < 6 * H && Math.abs(r.cx - ln.cx) < 8 * H &&
        bx.find((b) => [ln, r].every((l) => b[0] <= l.x0 && l.x1 <= b[2] && b[1] <= l.y0 && l.y1 <= b[3]) &&
          !tagLines.some(([, o]) => o !== ln && b[0] <= o.x0 && o.x1 <= b[2] && b[1] <= o.y0 && o.y1 <= b[3]));
      const rating = !box && !both && r.y0 - ln.y1 > -0.5 * H && r.y0 - ln.y1 < 1.6 * H && r.x0 - ln.x1 < 3 * H && r.x0 > ln.x0 &&
        lines.find((m) => m.rot === 0 && isRating(m.text) && Math.abs(m.cy - r.cy) < 0.6 * H && m.x1 <= r.x0 && r.x0 - m.x1 < 3 * H && overlap(m.x0, m.x1, ln.x0, ln.x1) > 0);
      if (!box && !both && !rating) continue;
      const d = Math.abs(ln.cx - r.cx) + Math.abs(ln.cy - r.cy);
      if (!best || d < best[0]) best = [d, tag, ln];
    }
    return best;
  }

  /**
   * Under a name: a row of a contact table ("5 _/_ 9 /46.D4") or the back-reference of a
   * contact?  The terminals of a row are digits as tall as the reference; a wire or a dash
   * of a frame that reads as "1" somewhere on the line does not make it one.
   */
  function isTableRow(x, lines) {
    const terms = rowTerminals(x, lines);
    // one number alone beside the reference is the number of a wire ("05  /17.F2")
    return terms.length > 1 && terms.gap < 5 * x.line.height && terms.size > 0.55 * x.line.height && terms.some((t) => !/^1+$/.test(t));
  }

  /** Position of a line in its own reading direction: start, end and height across it. */
  const along = (ln) => (ln.rot === 1 ? { u0: -ln.y1, u1: -ln.y0, v: ln.cx } : ln.rot === 3 ? { u0: ln.y0, u1: ln.y1, v: -ln.cx } : { u0: ln.x0, u1: ln.x1, v: ln.cy });

  /** Terminal numbers before a reference on its line; `gap`: how far the last one is from it. */
  function rowTerminals(x, lines) {
    const ln = x.line, H = ln.height;
    const prefix = compact(ln.text);
    let k = prefix.indexOf(`/${x.sheet}`);
    if (k < 0) k = prefix.indexOf("/");
    // a plain bar glued to the slash is a wire or a frame line ("|/17.E10"), not terminal 1
    const slash = ln.text.indexOf("/");
    const nonSpace = slash > 0 ? ln.text.slice(0, slash).replace(/ /g, "").length : 0;
    const glued = slash > 0 && ln.text[slash - 1] !== " " && ln.glyphs[nonSpace - 1] && ln.glyphs[nonSpace - 1].ch === "|";
    const head = glued ? "" : prefix.slice(0, k);
    let terms = head.match(/[0-9]{1,2}\.[0-9]{1,3}|[0-9]{1,3}[A-Z]?|[A-Z][0-9]{1,2}/g) || [];
    const none = Object.assign([], { gap: Infinity, size: 0, left: 0 });
    const cands = [], me = along(ln);
    for (const other of lines) {
      if (other === ln || other.rot !== ln.rot) continue;
      const o = along(other);
      if (Math.abs(o.v - me.v) > 0.5 * H || o.u1 > me.u0 + 0.1 * H || me.u0 - o.u1 > 14 * H) continue;
      const t = compact(other.text);
      if (TERM.test(t)) cands.push([o.u0, t, me.u0 - o.u1, other.height]);
    }
    const gap = terms.length ? 0 : Math.min(...cands.map((c) => c[2]));
    // the last terminal stands close to the reference, with the contact symbol at most between
    if (gap > 9 * H) return none;
    cands.sort((a, b) => a[0] - b[0]);
    const size = cands.length ? Math.max(...cands.slice(-2).map((c) => c[3])) : H;
    const left = cands.length ? cands.slice(-2)[0][0] : me.u0;
    terms = cands.map((c) => c[1]).slice(-2).concat(terms).slice(-2);
    // a row written sideways beside its breaker ("21 _/_ 22 /22.B5") has both its terminals
    if (ln.rot !== 0 && (terms.length < 2 || gap > 3 * H)) return none;
    // "32A /60.C4" is the rating of the device beside its reference, "H15 /59.D4" a wire
    // number: a table row has at least one plain terminal number
    return terms.some((t) => /^\d|\./.test(t) && !RATING.test(t)) ? Object.assign(terms, { gap, size, left }) : none;
  }

  function groupRows(rows) {
    rows = rows.slice().sort((a, b) => a.xref.line.cy - b.xref.line.cy || a.xref.line.x0 - b.xref.line.x0);
    const tables = [];
    for (const r of rows) {
      const ln = r.xref.line, H = ln.height;
      const t = tables.find((tb) => {
        const last = tb[tb.length - 1].xref.line;
        const dy = ln.cy - last.cy;
        // rows between them may have no reference ("13R _/_ " unused contacts)
        return dy > 0 && ((Math.abs(last.x1 - ln.x1) < 3 * H && dy < 2.5 * H) || (Math.abs(last.x0 - ln.x0) < 0.7 * H && dy < 12 * H));
      });
      if (t) t.push(r); else tables.push([r]);
    }
    return tables;
  }

  function parseSchematic(info, strokes) {
    const lines = info.lines;
    const textStrokes = new Set();
    for (const ln of lines) for (const g of ln.glyphs) if (g.atom) for (const s of g.atom.strokes) textStrokes.add(s);
    const geometry = strokes.filter((s) => !textStrokes.has(s));
    const bx = boxes(geometry);

    const tagLines = [];
    for (const ln of lines) {
      for (const tag of tagsIn(ln.text)) {
        if (!info.tags.has(tag)) info.tags.set(tag, []);
        info.tags.get(tag).push(ln);
        tagLines.push([tag, ln]);
      }
      ln.boxes = attachedBoxes(ln, bx);
    }
    // the whole device next to each tag (also when the tag has no coil table)
    for (const [, ln] of tagLines) for (const b of deviceBoxes(ln, bx, tagLines)) if (!ln.boxes.includes(b)) ln.boxes.push(b);

    const xs = [];
    for (const ln of lines) for (const x of xrefs(ln)) xs.push(x);
    // the slash of a reference may touch the wire beside it: "22.F5" right under a name
    const cut = new Set();
    for (const ln of lines) {
      const m = ln.rot === 0 && /^(\d{2})\.([A-L])(\d{1,2})$/.exec(compact(ln.text));
      if (!m) continue;
      const x = new XRef(parseInt(m[1], 10), m[2], parseInt(m[3], 10), ln, [ln.x0, ln.y0, ln.x1, ln.y1]);
      cut.add(x);
      xs.push(x);
    }

    // contact labels: tag with a back-reference right below (or beside) it; a few labels
    // leave out the dash ("51-1" over "/15.E2"), those count only right above a reference
    const tagged = new Set(tagLines.map(([, ln]) => ln));
    const bare = lines.filter((ln) => !tagged.has(ln) && ln.rot === 0 && /^(?:\d{2,3}-\d{1,2}|[A-Z]{1,3}\d{1,3}[A-Z]?)$/.test(compact(ln.text)))
      .map((ln) => [compact(ln.text), ln]);
    const backrefOf = new Map();
    for (const x of xs) {
      const H = x.line.height;
      let best = null;
      const under = ([tag, ln], isBare) => {
        if (ln === x.line) return;
        const below = ln.rot === 0 && x.line.y0 - ln.y1 >= 0 && x.line.y0 - ln.y1 < (isBare ? 1.2 : 1.6) * H &&
          overlap(ln.x0, ln.x1, x.line.x0, x.line.x1) > (isBare ? 0.5 * (ln.x1 - ln.x0) : -0.5 * H);
        const vert = !isBare && ln.rot !== 0 && ln.rot === x.line.rot && Math.abs(ln.cx - x.line.cx) < 2.5 * H && overlap(ln.y0, ln.y1, x.line.y0, x.line.y1) > -H;
        if (below || vert) {
          const d = Math.abs(x.line.cy - ln.cy) + Math.abs(x.line.cx - ln.cx) * 0.2;
          if (!best || d < best[0]) best = [d, tag, ln];
        }
      };
      for (const t of tagLines) under(t, false);
      if (!best) for (const t of bare) under(t, true);
      if (!best && x.line.rot === 0) {
        // the device rating may stand between the name and its reference:
        //   -QL1
        //   32A.
        //   /49.B7
        for (const [tag, ln] of tagLines) {
          if (ln.rot !== 0 || ln === x.line) continue;
          const gap = x.line.y0 - ln.y1;
          if (gap < 1.4 * H || gap > 4.2 * H || overlap(ln.x0, ln.x1, x.line.x0, x.line.x1) < 0.3 * Math.min(ln.x1 - ln.x0, x.line.x1 - x.line.x0)) continue;
          const between = lines.filter((m) => m !== ln && m !== x.line && m.rot === 0 && m.cy > ln.y1 && m.cy < x.line.y0 &&
            overlap(m.x0, m.x1, Math.min(ln.x0, x.line.x0), Math.max(ln.x1, x.line.x1)) > 0);
          // one or two lines of rating ("fault current 30mA", "16A")
          if ((between.length === 1 || (between.length === 2 && gap > 2.4 * H)) && between.some((m) => isRating(m.text)) && (!best || gap < best[0])) best = [gap, tag, ln];
        }
      }
      if (!best && x.line.rot === 0) best = besideLabel(x, tagLines, lines, bx);
      if (best && !isTableRow(x, lines)) backrefOf.set(x, [best[1], best[2]]);
    }
    for (let k = xs.length - 1; k >= 0; k--) if (cut.has(xs[k]) && !backrefOf.has(xs[k])) xs.splice(k, 1);

    const slanted = geometry.filter((st) => st.pts.length === 2 && st.x1 - st.x0 > 0.12 * st.size && st.y1 - st.y0 > 0.12 * st.size);
    // a blade drawn in one stroke with its wire
    for (const st of geometry) {
      const p = st.pts;
      if (p.length < 3 || p.length > 6 || st.size > 60) continue;
      for (let k = 0; k + 1 < p.length; k++) {
        const dx = Math.abs(p[k][0] - p[k + 1][0]), dy = Math.abs(p[k][1] - p[k + 1][1]);
        // steep like a contact, not the bevelled corner of a wire; the wire goes on from an end
        const wire = [p[k - 1] && [p[k - 1], p[k]], p[k + 2] && [p[k + 1], p[k + 2]]].some((w) => w && Math.abs(w[0][0] - w[1][0]) < 0.1 && Math.abs(w[0][1] - w[1][1]) > 2);
        if (dy > 4 && dx > 0.3 * dy && dx < 0.75 * dy && wire) slanted.push(new SC.Stroke([p[k], p[k + 1]]));
      }
    }
    const blades = { slanted, upright: geometry.flatMap((st) => (st.pts.length <= 6 ? st.pts.slice(1).map((q, k) => [st.pts[k], q]) : []))
      .filter(([a, b]) => Math.abs(a[0] - b[0]) < 0.15 && Math.abs(a[1] - b[1]) > 1).map(([a, b]) => ({ x0: a[0], y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) })) };
    for (const x of xs) {
      if (!backrefOf.has(x)) continue;
      const [tag, ln] = backrefOf.get(x);
      if (/^X\d+$/.test(tag)) continue; // a terminal strip has no contacts
      const [middle, box] = contactAnchor(ln, x.line, geometry);
      // blades away from the symbol the label stands at belong to a neighbour
      const near = (p) => p[0] > box[0] - ln.height && p[0] < box[2] + ln.height;
      const poles = contactBlades(ln, x.line, blades, tagLines);
      const points = poles.length && near(poles[0]) ? poles : [];
      const anchor = points[0] || middle;
      const z = info.zoneOf(anchor[0], anchor[1]);
      if (z) {
        const zones = info.grid.zones(box);
        zones.add(zkey(z.row, z.col));
        // a contact drawn across a zone border may be referred to by the zone of its
        // terminal numbers
        const terms = nearTerminals(anchor, ln, lines);
        for (const t of terms) for (const k of info.grid.zones([t.x0, t.y0, t.x1, t.y1])) zones.add(k);
        // ... or by the zone of its label (contacts drawn sideways carry the label above them)
        for (const k of info.grid.zones([ln.x0, ln.y0, ln.x1, ln.y1])) zones.add(k);
        info.contacts.push({ tag, page: info.index, line: ln, backref: x, anchor, zone: z, terminals: terms.map((t) => compact(t.text)), zones, points: points.length ? points : [anchor], bare: !tagged.has(ln) && /^[A-Z]/.test(tag) });
      }
    }

    // coil tables: rows "a  b  /S.ZN"
    // wire continuation arrows (">/07.A1") point to another sheet; they are not table rows
    const arrows = geometry.filter((st) => st.pts.length >= 4 && st.pts.length <= 5 && st.size > 2 && st.size < 20 &&
      Math.abs(st.pts[0][0] - st.pts[st.pts.length - 1][0]) < 0.05 && Math.abs(st.pts[0][1] - st.pts[st.pts.length - 1][1]) < 0.05 &&
      new Set(st.pts.slice(0, -1).map((p) => `${r1(p[0])},${r1(p[1])}`)).size === 3);
    const arrowOf = (x) => {
      const ln = x.line, H = ln.height;
      const beside = (gap) => gap > -0.3 * H && gap < 1.5 * H;
      return arrows.find((a) => (ln.rot !== 0 ? a.x0 < ln.cx && a.x1 > ln.cx && beside(Math.max(a.y0 - ln.y1, ln.y0 - a.y1))
        : a.y0 < ln.cy && a.y1 > ln.cy && beside(Math.max(a.x0 - ln.x1, ln.x0 - a.x1))));
    };
    const isArrowRef = (x) => !!arrowOf(x);
    // wires that go on to another sheet: the arrow, its reference and the name of the wire
    info.wires = xs.map((x) => [x, arrowOf(x)]).filter(([x, a]) => a && !backrefOf.has(x)).map(([x, a]) => {
      const H = x.line.height, cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2;
      const near = lines.filter((ln) => ln !== x.line && !xrefs(ln).length && /^[A-Z0-9][A-Z0-9+\-._]{0,7}$/.test(compact(ln.text)) && (x.line.rot === 0
        ? ln.rot === 0 && Math.abs(ln.cy - cy) < 2.2 * H && Math.min(Math.abs(ln.x0 - a.x1), Math.abs(a.x0 - ln.x1)) < 6 * H
        : Math.abs(ln.cx - cx) < 2.2 * H && Math.min(Math.abs(ln.y0 - a.y1), Math.abs(a.y0 - ln.y1)) < 6 * H));
      near.sort((p, q) => Math.hypot(p.cx - cx, p.cy - cy) - Math.hypot(q.cx - cx, q.cy - cy));
      // "P2" is written beside the arrow and again along the wire; "DC+." and "2" are one name
      const first = near.find((ln) => /[A-Z]/.test(ln.text));
      let name = first ? first.text.trim().split(/ +/)[0] : "";
      const rest = name.endsWith(".") && lines.find((ln) => ln !== first && /^\d{1,2}$/.test(compact(ln.text)) && Math.abs(ln.cy - first.cy) < 0.5 * first.height && ln.x0 > first.x1 - 1 && ln.x0 - first.x1 < first.height);
      if (rest) name += compact(rest.text);
      return { xref: x, page: info.index, at: [cx, cy], name, box: [Math.min(a.x0, x.line.x0), Math.min(a.y0, x.line.y0), Math.max(a.x1, x.line.x1), Math.max(a.y1, x.line.y1)] };
    });
    const rows = [];
    for (const x of xs) {
      if (backrefOf.has(x) || isArrowRef(x)) continue;
      const terms = rowTerminals(x, lines);
      if (terms.length) rows.push({ terminals: [...terms], xref: x, left: terms.left });
    }
    // cross-references that are neither a contact's back-reference nor a table row
    // (wire continuations, notes, or text the reader could not place)
    info.looseXrefs = xs.filter((x) => !backrefOf.has(x) && !rows.some((r) => r.xref === x));
    for (const x of info.looseXrefs) x.arrow = isArrowRef(x);
    const sideways = rows.filter((r) => r.xref.line.rot !== 0);
    info.link = { tables: groupRows(rows.filter((r) => r.xref.line.rot === 0)).concat(sideways.map((r) => [r])), boxes: bx, tagLines, blades };
  }

  /**
   * Second pass, once every sheet is known: which labels are contacts and which coil each
   * contact table belongs to.  In some sets every device carries a reference to its row in
   * the equipment list ("-K2 /57.D4" under the coil): that label is the device itself, not
   * a contact of it, and only the kind of sheet 57 tells the two apart.
   * `isList(page, sheet)` says whether a sheet of the page's series is an equipment list.
   */
  function linkPages(pages, isList) {
    // a name written without its dash ("KR9" over "/26.E2") counts when the set also shows
    // it with the dash, on a sheet or in an equipment list; a wire number never is
    const known = new Set();
    for (const p of pages) for (const names of [p.tags, p.names]) for (const n of names.keys()) known.add(`${p.series}|${n}`);
    for (const info of pages) {
      if (!info.link) continue;
      const { tables, boxes: bx, tagLines, blades } = info.link;
      info.link = null;
      for (const c of info.contacts.filter((k) => k.bare)) {
        if (!known.has(`${info.series}|${c.tag}`)) {
          c.backref.arrow = false;
          info.looseXrefs.push(c.backref);
          info.contacts.splice(info.contacts.indexOf(c), 1);
          continue;
        }
        tagLines.push([c.tag, c.line]);
        if (!info.tags.has(c.tag)) info.tags.set(c.tag, []);
        info.tags.get(c.tag).push(c.line);
        for (const b of deviceBoxes(c.line, bx, tagLines)) if (!c.line.boxes.includes(b)) c.line.boxes.push(b);
      }
      info.devices = info.contacts.filter((c) => isList(info, c.backref.sheet));
      info.contacts = info.contacts.filter((c) => !info.devices.includes(c));
      const usedTags = new Set(info.contacts.map((c) => c.line));
      const coilTags = tagLines.filter(([, ln]) => !usedTags.has(ln));
      // where a device without a contact table stands: its boxes and its poles
      const cw = info.grid.cols.length > 1 ? Math.abs(info.grid.cols[1][1] - info.grid.cols[0][1]) : info.width;
      for (const [, ln] of coilTags) {
        // the contacts of a switch stand far apart, joined by its dashed line
        const poles = contactBlades(ln, ln, blades, tagLines, 20);
        if (!ln.boxes.length && poles.length < 2) continue;
        ln.points = ln.boxes.flatMap((b) => boxPoints(b, cw)).concat(poles);
      }
      for (const table of tables) assignTable(info, table, coilTags, tagLines, bx, blades);
    }
  }

  /** Places a coil or device may be referred to by: wide ones (a latching relay, a breaker
   *  with its poles side by side) by either half. */
  function boxPoints(b, zoneWidth) {
    const w = b[2] - b[0], h = b[3] - b[1], cy = (b[1] + b[3]) / 2;
    // an outline over several zones (a protection relay) is in all of them
    if (w > zoneWidth) {
      const n = Math.ceil((2 * w) / zoneWidth);
      return Array.from({ length: n + 1 }, (_, k) => [b[0] + (0.03 + (0.94 * k) / n) * w, cy, b]);
    }
    const at = w > 2.6 * h || w > 0.35 * zoneWidth ? [0.5, 0.2, 0.8] : [0.5];
    return at.map((f) => [b[0] + f * w, cy, b]);
  }

  function assignTable(info, table, coilTags, tagLines, bx, blades) {
    const tx0 = Math.min(...table.map((r) => r.xref.line.x0));
    const tx1 = Math.max(...table.map((r) => r.xref.line.x1));
    const ty0 = Math.min(...table.map((r) => r.xref.line.y0));
    const ty1 = Math.max(...table.map((r) => r.xref.line.y1));
    const H = table[0].xref.line.height;
    const tcx = (tx0 + tx1) / 2;
    let best = null;
    const side = table[0].xref.line.rot !== 0;
    const left = Math.min(...table.map((r) => r.left));
    for (const [tag, ln] of coilTags) {
      if (side) {
        // written sideways beside its breaker: the nearest device at that height
        if (ln.y1 < ty0 - 6 * H || ln.y0 > ty1 + 8 * H || Math.abs(ln.cx - tcx) > 200) continue;
        // the row starts at its first terminal, before the reference
        const from = table[0].xref.line.rot === 1 ? -left : ty1, to = table[0].xref.line.rot === 3 ? left : ty0;
        for (const b of ln.boxes) {
          const gap = Math.max(b[0] - tx1, tx0 - b[2], 0) + 2 * Math.max(b[1] - Math.max(from, ty1), Math.min(to, ty0) - b[3], 0);
          if (gap < 6 * ln.height && (!best || gap < best[0])) best = [gap, tag, ln];
        }
        continue;
      }
      const [[ax], box, hasBox] = coilAnchor(ln, bx);
      const top = Math.min(box[1], ln.y0), bottom = Math.max(box[3], ln.y1);
      // the table sits under its coil, or occasionally right above it
      let dv;
      // ... or beside it, at its height
      const beside = left - box[2];
      if (hasBox && beside > -0.5 * H && beside < 4 * ln.height && ty0 < box[3] && ty1 > box[1]) {
        if (!best || 0.5 * beside < best[0]) best = [0.5 * beside, tag, ln];
        continue;
      }
      if (ln.cy <= ty0 && ty0 - ln.cy <= Math.max(45 * H, 180)) dv = 0.15 * Math.max(0, ty0 - bottom);
      else if (ln.cy > ty1 && top - ty1 >= -0.5 * H && top - ty1 < 4 * H) dv = 10 + 0.5 * Math.max(0, top - ty1);
      else continue;
      // distance from the table centre to the coil box; a tag without a coil box is a poor match
      const off = tcx < box[0] ? box[0] - tcx : tcx > box[2] ? tcx - box[2] : 0;
      // far to the side it is the table of another device, whose name was not found; a table
      // may stand right beside a breaker, though
      if (off > 10 * ln.height) {
        if (!ln.reach) ln.reach = deviceBoxes(ln, bx, tagLines);
        if (!ln.reach.some((b) => tx0 - 9 * H < b[2] + 2 * ln.height && tx1 > b[0] - 2 * ln.height)) continue;
      }
      const d = off + 0.2 * Math.abs(ax - tcx) + dv + (hasBox ? 0 : 40);
      if (!best || d < best[0]) best = [d, tag, ln];
    }
    if (!best) { info.orphanTables.push(table); return; }
    const [, tag, ln] = best;
    const [anchor, box] = coilAnchor(ln, bx);
    const z = info.zoneOf(anchor[0], anchor[1]);
    if (!z) return;
    let coil = info.coils.find((c) => c.line === ln);
    if (!coil) {
      const zones = info.grid.zones(box);
      zones.add(zkey(z.row, z.col));
      const cw = info.grid.cols.length > 1 ? Math.abs(info.grid.cols[1][1] - info.grid.cols[0][1]) : info.width;
      const points = boxPoints(box, cw);
      for (const b of deviceBoxes(ln, bx, tagLines)) {
        for (const k of info.grid.zones(b)) zones.add(k);
        points.push(...boxPoints(b, cw));
      }
      // a name just across the border from its coil: worth a look, not certainly wrong
      for (const k of info.grid.zones([ln.x0, ln.y0, ln.x1, ln.y1])) zones.add(k);
      coil = { tag, page: info.index, line: ln, anchor, zone: z, rows: [], zones, points };
      // a breaker or a switch: any of its poles is its place
      const poles = contactBlades(ln, ln, blades, tagLines);
      if (poles.length > 1) coil.points.push(...poles);
      info.coils.push(coil);
    }
    coil.rows.push(...table);
  }

  // --- BOM pages -----------------------------------------------------------------

  function wordBoxes(lines, word) {
    // sub-box of a word inside a real-text line, assuming even character widths
    const out = [];
    for (const ln of lines) {
      if (ln.glyphs.length || ln.rot !== 0) continue;
      const i = ln.text.indexOf(word);
      if (i < 0) continue;
      const n = ln.text.length;
      const w = ln.x1 - ln.x0;
      out.push({ x0: ln.x0 + (w * i) / n, y0: ln.y0, x1: ln.x0 + (w * (i + word.length)) / n, y1: ln.y1 });
    }
    return out;
  }

  /**
   * BOM tables: one row per SHEET label.  A row has its designations, the symbol drawn in
   * the SCHEMATIC DIAGRAM cell, and one or more SHEET cells: when the SHEET row is split
   * by short rules ("07 | 05 | 07") each cell holds the sheets of the symbol part above it.
   */
  function parseBom(info, strokes) {
    const heads = wordBoxes(info.lines, "DESIGNATION");
    for (const ln of info.lines) {
      if (ln.glyphs.length && compact(ln.text) === "DESIGNATION" && !heads.some((r) => Math.abs(ln.x0 - r.x0) < 5)) {
        heads.push({ x0: ln.x0, y0: ln.y0, x1: ln.x1, y1: ln.y1 });
      }
    }
    const vert = strokes.filter((st) => Math.abs(st.x1 - st.x0) < 0.2);
    const rules = [...new Set(vert.filter((st) => st.y1 - st.y0 > 0.25 * info.height).map((st) => r1(st.x0)))].sort((a, b) => a - b);
    const out = [];
    for (const hd of heads) {
      const cx = (hd.x0 + hd.x1) / 2;
      const left = rules.filter((x) => x < cx), right = rules.filter((x) => x > cx);
      if (!left.length || !right.length) continue;
      const col0 = left[left.length - 1];
      const labels = info.lines.filter((ln) => compact(ln.text) === "SHEET" && ln.y0 > hd.y1 && ln.x0 > hd.x1 - 5 && ln.x0 < hd.x1 + 150 && ln.cy < 0.9 * info.height);
      if (!labels.length) continue;
      const lx = Math.min(...labels.map((ln) => ln.x0));
      const c1 = rules.filter((x) => x > hd.x1 - 2 && x <= lx + 1);
      const col1 = c1.length ? Math.max(...c1) : lx - 1;
      const te = rules.filter((x) => x > lx + 40);
      const tableEnd = te.length ? Math.min(...te) : info.width;
      const sheetLabels = labels.filter((ln) => ln.x0 < lx + 30).sort((a, b) => a.cy - b.cy);
      let prevY = hd.y1;
      for (const lab of sheetLabels) {
        const H = lab.height;
        const desig = info.lines.filter((ln) => ln.cx > col0 && ln.cx < col1 && ln.cy > prevY && ln.cy < lab.y1 && ln.rot === 0);
        const designations = parseDesignations(designationText(desig));
        const nums = info.lines.filter((ln) => ln !== lab && Math.abs(ln.cy - lab.cy) < 0.6 * H && ln.x0 > lab.x1 && ln.x0 < tableEnd);
        // short rules inside the SHEET row split it into cells
        const splits = [...new Set(vert.filter((st) => st.y0 < lab.cy && st.y1 > lab.cy && st.y1 - st.y0 < 4 * H &&
          st.x0 > lab.x1 + 0.5 && st.x0 < tableEnd - 2).map((st) => r1(st.x0)))].sort((a, b) => a - b);
        const bounds = [col1].concat(splits.slice(1), [tableEnd]); // splits[0] closes the "SHEET" label cell
        const cells = [];
        for (let k = 0; k + 1 < bounds.length; k++) {
          const lines = nums.filter((ln) => ln.cx > bounds[k] && ln.cx < bounds[k + 1]);
          const sheets = [...new Set(lines.flatMap((ln) => parseSheetList(ln.text)))].sort((a, b) => a - b);
          if (sheets.length) cells.push({ sheets, lines, x0: bounds[k], x1: bounds[k + 1] });
        }
        if (designations.length) {
          const sheets = [...new Set(cells.flatMap((c) => c.sheets))].sort((a, b) => a - b);
          out.push({
            page: info.index, designations, sheets, cells, desigLines: desig, sheetLines: nums,
            symbolBox: [col1, prevY, tableEnd, lab.y0],
          });
        }
        prevY = lab.y1;
      }
    }
    return out;
  }

  /** The designation cell as one string: rows in reading order, a trailing '-' continues a range. */
  function designationText(lines) {
    if (!lines.length) return "";
    const Hs = lines.map((ln) => ln.height).sort((a, b) => a - b);
    const H = Hs[Math.floor(Hs.length / 2)];
    // drop revision letters in their small triangles and other notes in smaller text
    const keep = lines.filter((ln) => !(compact(ln.text).length <= 1 && ln.height < 0.85 * H));
    keep.sort((a, b) => (Math.abs(a.cy - b.cy) < 0.5 * H ? a.x0 - b.x0 : a.cy - b.cy));
    let text = "";
    for (const ln of keep) {
      const t = ln.text.trim();
      text = !text ? t : /-$/.test(text) ? text + t : `${text}, ${t}`;
    }
    return text;
  }

  function parseSheetList(text) {
    const out = [];
    for (const part of text.replace(/\s*-\s*/g, "-").split(/[,.\s]+/)) {
      const m = /^(\d{1,3})-(\d{1,3})$/.exec(part);
      if (m) {
        const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
        if (a <= b && b <= a + 50) for (let k = a; k <= b; k++) out.push(k);
      } else if (/^\d+$/.test(part)) out.push(parseInt(part, 10));
    }
    return out;
  }

  function parseDesignations(text) {
    const t = text.toUpperCase()
      .replace(/\([^)]*\)?/g, " ") // notes such as lamp colours "(G, R, BK)"
      .replace(/\s*-\s*/g, "-"); // "PSU8 - PSU9"
    const out = [];
    for (let part of t.split(/[,.;\s]+/)) {
      part = part.replace(/^-+|-+$/g, "");
      if (!part) continue;
      // ranges: KL1-KL10, TB01-TB03 (zero padding kept), QM1-10
      const m = /^([0-9]*[A-Z][A-Z0-9]*?)(\d+)-([0-9]*[A-Z][A-Z0-9]*?)?(\d+)$/.exec(part);
      if (m && (!m[3] || m[3] === m[1])) {
        const a = parseInt(m[2], 10), b = parseInt(m[4], 10);
        const width = m[2].length === m[4].length ? m[2].length : 0;
        if (a < b && b <= a + 200) {
          for (let k = a; k <= b; k++) out.push(m[1] + String(k).padStart(width, "0"));
          continue;
        }
      }
      // plain names, also numeric device numbers (47, 90) and hyphenated ones (51-1, CPU-I)
      if (/^[0-9A-Z]+(?:-[0-9A-Z]+)*$/.test(part) && (/[A-Z]/.test(part) || /^\d{2,3}(?:-\d{1,2})?$/.test(part))) out.push(part);
    }
    return [...new Set(out)];
  }

  /** Horizontal lines of a page, pieces that continue each other joined: {x0, x1, y0, y1}. */
  function horizontalRules(strokes, h, min) {
    const byY = new Map();
    for (const st of strokes) {
      const p = st.pts;
      for (let k = 0; k + 1 < p.length; k++) {
        // a rule that someone moved by one end runs a little askew
        const dx = Math.abs(p[k][0] - p[k + 1][0]), y = (p[k][1] + p[k + 1][1]) / 2;
        if (Math.abs(p[k][1] - p[k + 1][1]) > Math.max(0.1, 0.012 * dx) || dx < 5) continue;
        if (y < 0.025 * h || y > 0.86 * h) continue; // sheet frame and title block
        const key = Math.round(y * 4);
        if (!byY.has(key)) byY.set(key, []);
        byY.get(key).push([Math.min(p[k][0], p[k + 1][0]), Math.max(p[k][0], p[k + 1][0]), y]);
      }
    }
    const long = [];
    for (const segs of byY.values()) {
      segs.sort((a, b) => a[0] - b[0]);
      let cur = null;
      for (const [x0, x1, y] of segs.concat([[Infinity, Infinity, 0]])) {
        if (cur && x0 <= cur.x1 + 0.6) { cur.x1 = Math.max(cur.x1, x1); continue; }
        if (cur && cur.x1 - cur.x0 > min) long.push(cur);
        cur = { x0, x1, y0: y, y1: y };
      }
    }
    return long;
  }

  /**
   * The items of an equipment list.  Each item is a block between two rules across the
   * table: the symbol of the device on top, under it one row per device of that kind
   * ("-K1  SHEET 21/F2 26/C9").  A reference to the list names the zone of the symbol, so
   * the frame around its drawing is what counts, not the row the name stands in.
   * Returns [{top, bottom, box}], box = [x0, y0, x1, y1] around the symbol.
   */
  function listItems(strokes, lines, hrules, w, h) {
    const rules = horizontalRules(strokes, h, 0.2 * w);
    const upright = [];
    for (const st of strokes) for (let k = 0; k + 1 < st.pts.length; k++) {
      const [ax, ay] = st.pts[k], [bx, by] = st.pts[k + 1];
      if (Math.abs(ax - bx) < 0.1 && Math.abs(ay - by) > 8) upright.push([ax, Math.min(ay, by), Math.max(ay, by)]);
    }
    const out = [];
    for (let i = 0; i + 1 < hrules.length; i++) {
      const top = hrules[i], bottom = hrules[i + 1];
      let names = lines.filter((ln) => ln.rot === 0 && ln.cy > top && ln.cy < bottom && listNames(ln.text).length);
      if (!names.length) continue;
      // the column of names; the symbol may have its name written in it too
      const column = Math.min(...names.map((ln) => ln.cx));
      names = names.filter((ln) => ln.cx < column + 30);
      const nameTop = Math.min(...names.map((ln) => ln.y0)), nameRight = median(names.map((ln) => ln.x1)), nameLeft = median(names.map((ln) => ln.x0));
      // the rule over the first name closes the symbol's cell
      const over = rules.filter((r) => r.y0 > top + 2 && r.y0 <= nameTop + 1 && r.x0 < nameLeft + 2 && r.x1 > nameRight);
      const low = over.length ? Math.max(...over.map((r) => r.y0)) : nameTop - 1;
      if (low - top < 8) continue;
      // columns: the upright rules that run through the whole cell
      const xs = [...new Set(upright.filter(([, a, b]) => a < top + 4 && b > low - 4).map(([x]) => r1(x)))].sort((a, b) => a - b);
      // the symbol's column is the widest one right of the names
      let x0 = 0, x1 = 0;
      const right = xs.filter((x) => x > nameRight);
      for (let k = 0; k + 1 < right.length; k++) if (right[k + 1] - right[k] > x1 - x0) { x0 = right[k]; x1 = right[k + 1]; }
      if (!x1) continue;
      let box = null;
      for (const st of strokes) {
        if (st.x0 < x0 + 0.5 || st.x1 > x1 - 0.5 || st.y0 < top + 0.5 || st.y1 > low - 0.5) continue;
        if (!box) box = [st.x0, st.y0, st.x1, st.y1];
        else { box[0] = Math.min(box[0], st.x0); box[1] = Math.min(box[1], st.y0); box[2] = Math.max(box[2], st.x1); box[3] = Math.max(box[3], st.y1); }
      }
      if (box) out.push({ top, bottom, box, rows: listRows(lines, names) });
    }
    return out;
  }

  /**
   * The rows of an item: {line, names, cells}.  A cell is a position given for the device,
   * "21/F2" (also "24.D4", and "20/F2-F6" for a device over several zones).
   */
  function listRows(lines, nameLines) {
    const all = namesOf(nameLines.concat(lines.filter((ln) => ln.rot === 0 && nameLines.some((n) => Math.abs(n.cy - ln.cy) < 0.6 * n.height && ln.x0 > n.x1 - n.height && ln.x0 - n.x1 < 1.5 * n.height))));
    const rows = [];
    for (const line of nameLines) {
      const names = [...all].filter(([, ls]) => ls.includes(line)).map(([n]) => n);
      const cells = [];
      for (const ln of lines) {
        if (ln.rot !== 0 || ln.x0 < line.x1 || Math.abs(ln.cy - line.cy) > 0.6 * line.height) continue;
        // neighbouring cells may have been read as one line: "26/C7 28/D2 29/D3"
        const CELL = /(?<![\d/])(\d{1,3})[/.]([A-L])(\d{1,2})(?:-([A-L])?(\d{1,2}))?(?![\d/])/g;
        for (let m = CELL.exec(ln.text); m; m = CELL.exec(ln.text)) {
          const w = (ln.x1 - ln.x0) / ln.text.length;
          const bbox = ln.glyphs.length ? ln.charBox(m.index, m.index + m[0].length) : [ln.x0 + w * m.index, ln.y0, ln.x0 + w * (m.index + m[0].length), ln.y1];
          const cell = { sheet: parseInt(m[1], 10), row: m[2], col: parseInt(m[3], 10), bbox };
          // one digit: the other one touches the rule of the table and was not read
          cell.partial = m[1].length < 2;
          cell.toCol = m[5] && (!m[4] || m[4] === m[2]) ? parseInt(m[5], 10) : cell.col;
          cells.push(cell);
        }
      }
      cells.sort((a, b) => a.bbox[0] - b.bbox[0]);
      // text with digits that makes no position: a contact of this row may not have been read
      const whole = !lines.some((ln) => ln.rot === 0 && ln.x0 >= line.x1 && Math.abs(ln.cy - line.cy) <= 0.6 * line.height && /^[\d/.A-L ]*\d[\d/.A-L ]*$/.test(ln.text) &&
        ln.text.trim().split(/ +/).some((t) => !/^\d{2,3}[/.][A-L]\d{1,2}$|^\d{2,3}$/.test(t)));
      if (names.length) rows.push({ line, names, cells, whole });
    }
    return rows;
  }

  /** The names an equipment list shows, each with the lines it stands in. */
  function namesOf(lines) {
    const names = new Map();
    for (const ln of lines) {
      if (ln.rot !== 0) continue;
      // "-LT1,-" and "LT2" are one entry that was read in two pieces
      let text = ln.text.trim();
      const next = /[-,]$/.test(text) && lines.find((o) => o !== ln && o.rot === 0 && Math.abs(o.cy - ln.cy) < 0.6 * ln.height && o.x0 > ln.x1 - ln.height && o.x0 - ln.x1 < 1.5 * ln.height);
      if (next) text += next.text;
      for (const n of listNames(text)) {
        if (!names.has(n)) names.set(n, []);
        names.get(n).push(ln);
      }
    }
    return names;
  }

  /** Device names of a list row: "-K1", "-LT1,-LT2", "-LR1-LR16". */
  function listNames(text) {
    const t = compact(text);
    return /^-[0-9A-Z]/.test(t) ? parseDesignations(t.replace(/x/g, "X")) : [];
  }

  /**
   * The rules between the rows of an equipment list, as y positions.  Row rules run across
   * the whole table; the rules inside a row (over its "SHEET 12/G6" lines) are long too but
   * start further right.  So: long rules grouped by where they start, and the group of the
   * longest ones is taken.
   */
  function tableRules(strokes, w, h) {
    // rules may be drawn in pieces (cell by cell) or as part of a polyline
    const long = horizontalRules(strokes, h, 0.3 * w);
    const groups = [];
    for (const st of long) {
      let g = groups.find((q) => Math.abs(q.x0 - st.x0) < 3);
      if (!g) groups.push((g = { x0: st.x0, list: [] }));
      g.list.push(st);
    }
    let best = null;
    for (const g of groups) {
      if (g.list.length < 2) continue;
      const lens = g.list.map((st) => st.x1 - st.x0).sort((a, b) => a - b);
      g.len = lens[lens.length >> 1];
      if (!best || g.len > best.len) best = g;
    }
    return best ? [...new Set(best.list.map((st) => Math.round((st.y0 + st.y1) * 5) / 10))].sort((a, b) => a - b) : [];
  }

  // --- page ----------------------------------------------------------------------

  /**
   * Analyse one page.  `src` = {index, width, height, strokes, textItems, viewportTransform}.
   */
  function analysePage(src, lib, opts = {}) {
    const { index, width: w, height: h, strokes } = src;
    const real = realTextLines(src.textItems || [], src.viewportTransform);
    const read = SC.readPage(strokes, lib);
    joinSplitRefs(read, real);
    const lines = read.concat(real);
    const grid = findGrid(lines, w, h, strokes);
    // references count the drawings of a series: the number at the end of the drawing number.
    // The SHEET field normally repeats it, but some clients' title blocks number the sheets of
    // the whole contract there ("THIS SHEET: 10.11"), and a bound-in vendor drawing has its own.
    let sheet = findSheetNumber(lines, w, h);
    const [series, dwgNo, dwgReal] = findDrawingNumber(lines, w, h);
    if (sheet === null || (dwgReal && dwgNo !== null)) sheet = dwgNo;
    const realText = (src.textItems || []).map((it) => it.str).join(" ");
    const texts = lines.map((ln) => ln.text).join(" ");
    // equipment lists that show each device's symbol in its row ("Destination",
    // "Complete equipment representation / Position in schematic"): a reference to such a
    // page points at the symbol in the row of the device, not at its name
    const up = (realText + " " + texts).toUpperCase();
    // ... recognised by its headings, or by the "12/G6" positions it lists
    const positions = lines.filter((ln) => /^\d{1,3}\/[A-L]\d{1,2}$/.test(compact(ln.text))).length;
    const isBom = (realText.includes("DESIGNATION") || texts.includes("DESIGNATION")) && (realText.includes("QTY") || texts.includes("QTY"));
    const equipmentList = (up.includes("DESTINATION") && (up.includes("POSITION") || up.includes("EQUIPMENT"))) ||
      lines.some((ln) => ln.cy > 0.8 * h && /^PARTLIST/.test(compact(ln.text).toUpperCase())) || positions >= (isBom ? 1 : 3);
    const hrules = equipmentList ? tableRules(strokes, w, h) : [];
    let kind;
    if (isBom) kind = "bom";
    else if (grid.cols.length && grid.rows.length) kind = "schematic";
    else kind = "other";
    // where symbols are drawn on an equipment list (centres of the strokes, rules left out)
    const drawn = [];
    if (equipmentList) for (const st of strokes) if (st.size > 0.8 && st.size < 60) drawn.push([(st.x0 + st.x1) / 2, (st.y0 + st.y1) / 2]);
    // ... and the "41/D1" positions in the row of a device
    if (equipmentList) for (const ln of lines) if (/^\d{1,3}\/[A-L]\d{1,2}$/.test(compact(ln.text))) drawn.push([ln.cx, ln.cy]);
    // the page that explains the drawing symbols has examples of references, not real ones
    const legend = up.replace(/[^A-Z]/g, "").includes("DESCRIPTIONINTHESCHEMATIC");
    const items = equipmentList ? listItems(strokes, lines, hrules, w, h) : [];
    const names = equipmentList ? namesOf(lines) : new Map();
    const info = {
      drawn, items, names, legend, index, width: w, height: h, sheet, series, kind, grid, lines, equipmentList, hrules,
      // our own title block (vendor drawings bound into the set have their own numbering)
      titled: lines.some((ln) => isDwgLabel(ln, h)),
      coils: [], contacts: [], devices: [], link: null, bomRows: [], tags: new Map(), tokens: new Map(), looseXrefs: [], orphanTables: [], wires: [],
      zoneOf(x, y) {
        const z = grid.zone(x, y);
        return z ? { sheet: this.sheet, row: z[0], col: z[1] } : null;
      },
    };
    for (const ln of lines) {
      for (const tok of tokens(ln.text)) {
        if (!info.tokens.has(tok)) info.tokens.set(tok, []);
        info.tokens.get(tok).push(ln);
      }
    }
    // strokes kept compact for the symbol comparison of the BOM check; text is flagged so
    // that terminal numbers do not take part in it
    for (const ln of lines) {
      const many = compact(ln.text).length > 1;
      for (const g of ln.glyphs) if (many || !"|-/.,_·".includes(g.ch)) for (const st of g.atom.strokes) st.text = true;
    }
    if (opts.bom !== false && (kind === "bom" || kind === "schematic")) info.pack = SC.packSegments(strokes);
    if (kind !== "schematic") {
      for (const ln of lines) for (const tag of tagsIn(ln.text)) {
        if (!info.tags.has(tag)) info.tags.set(tag, []);
        info.tags.get(tag).push(ln);
        ln.boxes = [];
      }
    }
    if (kind === "bom") info.bomRows = parseBom(info, strokes);
    else if (kind === "schematic") parseSchematic(info, strokes);
    // the strokes behind each character are not needed any more; dense sheets have thousands
    if (opts.bom === false) for (const ln of lines) for (const g of ln.glyphs) g.atom = null;
    return info;
  }

  SC.Grid = Grid;
  SC.analysePage = analysePage;
  SC.linkPages = linkPages;
  SC.fit = fit;
  SC.zkey = zkey;
  SC.pad2 = pad2;
  SC._test = { parseDesignations, parseSheetList, designationText, tagsIn, tokens, xrefs };
})(typeof globalThis !== "undefined" ? (globalThis.SC = globalThis.SC || {}) : (self.SC = self.SC || {}));
