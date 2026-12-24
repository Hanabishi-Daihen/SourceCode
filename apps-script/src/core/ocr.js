/* Read SHX stroke text: atoms -> glyph classification -> text lines.
 *
 * Reading directions (rot): 0 left-to-right, 1 vertical bottom-to-top (glyphs rotated
 * 90deg CCW), 3 vertical top-to-bottom (glyphs rotated 90deg CW).
 */
(function (SC) {
  "use strict";

  const MIN_SCORE = 0.8;
  const ALT_MIN = 0.85; // a rescued shape must look this much like its character
  const SPLIT_SCORE = 0.86; // every piece of a shape taken apart must read this clearly
  const LOW_SCORE = 0.72; // below MIN_SCORE a character counts only inside a line of text
  const BIG_GLYPH = 16; // pt; larger text than MAX_GLYPH is read only as a name after a dash
  const BIG_STROKE = 20;
  const BIG_SCORE = 0.88;
  const MAX_GLYPH = 10.0; // pt; anything larger is drawing geometry, not text
  const DOT = 0.75; // pt; atoms smaller than this in both directions are dots
  const NEUTRAL = new Set(["|", "-", "/", "X", "x", "+", "."]);
  const BRIDGE = new Set(["X", "x", "+"]);
  const SAME_CASE = new Set([..."cosuvwxz"]);
  // look the same turned upside down, so a vertical one can come out in either direction
  const SYM180 = new Set([..."0OoHINSZXxsz8"]);

  class TextLine {
    constructor(text, rot, x0, y0, x1, y1, height, glyphs) {
      this.text = text; this.rot = rot;
      this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1;
      this.height = height;
      this.glyphs = glyphs || [];
      this.boxes = []; // device symbol boxes this text labels
    }
    get cx() { return (this.x0 + this.x1) / 2; }
    get cy() { return (this.y0 + this.y1) / 2; }

    /** Bounding box of characters i..j-1 of `text` (spaces skipped). */
    charBox(i, j) {
      if (!this.glyphs.length) return [this.x0, this.y0, this.x1, this.y1];
      const per = [];
      let k = 0;
      for (const ch of this.text) per.push(ch === " " ? null : this.glyphs[k++]);
      const gs = per.slice(i, j).filter(Boolean);
      if (!gs.length) return [this.x0, this.y0, this.x1, this.y1];
      return [Math.min(...gs.map((g) => g.x0)), Math.min(...gs.map((g) => g.y0)),
        Math.max(...gs.map((g) => g.x1)), Math.max(...gs.map((g) => g.y1))];
    }
  }

  function frame(g, rot) {
    if (rot === 0) return [g.x0, g.y0, g.x1, g.y1];
    if (rot === 1) return [-g.y1, g.x0, -g.y0, g.x1];
    return [g.y0, -g.x1, g.y1, -g.x0];
  }

  function neutralChar(ch, rot) {
    if (rot === 0) return ch;
    return ch === "|" ? "-" : ch === "-" ? "|" : ch;
  }

  /**
   * Classify an atom, remembering the answer for its exact shape: a drawing repeats the
   * same characters and symbol pieces thousands of times (same font, same blocks), so most
   * atoms of a sheet set have been seen before.
   */
  function classifyAtom(at, lib, minScore) {
    const cache = lib.cache || (lib.cache = new Map());
    let key = minScore === MIN_SCORE ? "" : "B";
    for (const s of at.strokes) {
      for (const p of s.pts) key += `${Math.round((p[0] - at.x0) * 100)},${Math.round((p[1] - at.y0) * 100)},`;
      key += ";";
    }
    let r = cache.get(key);
    if (r === undefined) {
      const polys = at.strokes.map((s) => s.pts.map((p) => [p[0] - at.x0, p[1] - at.y0]));
      r = lib.classify(polys, minScore);
      if (cache.size > 200000) cache.clear();
      cache.set(key, r);
    }
    return r;
  }

  /**
   * Characters that touch each other ("/4" in a bold or very small font) come as one
   * unreadable shape.  Take it apart: strokes that only come close, then a slash that
   * leans on its neighbour.  Only a split whose every piece reads clearly counts.
   */
  function splitTouching(at, lib) {
    if (at.strokes.length < 2 || at.h < 1 || at.w < 0.45 * at.h) return null;
    const read = (atoms) => {
      if (atoms.length < 2 || atoms.length > 6) return null;
      const out = [];
      for (const a of atoms) {
        if (a.w <= 0.2 * at.h && a.h <= 0.2 * at.h) { out.push({ atom: a, ch: ".", rot: 0, score: 1, x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 }); continue; }
        const r = classifyAtom(a, lib, MIN_SCORE);
        if (r.ch === null || r.score < SPLIT_SCORE || r.rot !== 0) return null;
        out.push({ atom: a, ch: r.ch, rot: 0, score: r.score, x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 });
      }
      const full = out.filter((g) => /[0-9A-Z]/.test(g.ch) && g.y1 - g.y0 > 0.6 * at.h);
      return full.length && (full.length > 1 || out.some((g) => g.ch === "/")) ? out : null;
    };
    const apart = read(SC.buildAtoms(at.strokes, 1e9, 0.02 * at.h, false));
    if (apart) return apart;
    const k = at.strokes.findIndex((s) => s.pts.length === 2 && s.y1 - s.y0 > 0.8 * at.h && s.x1 - s.x0 > 0.2 * (s.y1 - s.y0) &&
      s.x1 - s.x0 < 0.8 * (s.y1 - s.y0) && (s.pts[0][0] - s.pts[1][0]) * (s.pts[0][1] - s.pts[1][1]) < 0);
    if (k < 0) return null;
    const slash = SC.buildAtoms([at.strokes[k]], 1e9);
    return read(slash.concat(SC.buildAtoms(at.strokes.filter((_, i) => i !== k), 1e9, 0.02 * at.h, false)));
  }

  /** A rectangle with a diagonal is the mark of a time relay's coil, not a letter N. */
  function crossedBox(at) {
    let sides = false, diagonal = false;
    for (const s of at.strokes) {
      const p = s.pts;
      for (let k = 0; k + 1 < p.length; k++) {
        const dx = Math.abs(p[k][0] - p[k + 1][0]), dy = Math.abs(p[k][1] - p[k + 1][1]);
        if (dx > 0.8 * at.w && dy > 0.8 * at.h) diagonal = true;
      }
      if (p.length >= 5 && [0, 1, 2, 3].every((k) => Math.min(Math.abs(p[k][0] - p[k + 1][0]), Math.abs(p[k][1] - p[k + 1][1])) < 0.03) &&
        Math.hypot(p[0][0] - p[4][0], p[0][1] - p[4][1]) < 0.05) sides = true;
    }
    return sides && diagonal;
  }

  /** Glyphs of the page, and the shapes that look a bit more like drawing than text (rescue). */
  function classifyPage(strokes, lib, rescue = []) {
    const glyphs = [];
    for (const at of SC.buildAtoms(strokes, 12)) {
      if (at.w <= DOT && at.h <= DOT) {
        glyphs.push({ atom: at, ch: ".", rot: 0, score: 1, x0: at.x0, y0: at.y0, x1: at.x1, y1: at.y1 });
        continue;
      }
      if (Math.max(at.w, at.h) > MAX_GLYPH || at.strokes.length > 25 || crossedBox(at)) continue;
      const r = classifyAtom(at, lib, MIN_SCORE);
      const parts = r.ch === null || r.score < MIN_SCORE ? splitTouching(at, lib) : null;
      if (parts) { glyphs.push(...parts); continue; }
      if (r.ch === null && r.alt && r.alt.score >= ALT_MIN) {
        rescue.push({ atom: at, ch: r.alt.ch, rot: r.alt.rot, score: r.alt.score, x0: at.x0, y0: at.y0, x1: at.x1, y1: at.y1 });
        continue;
      }
      if (r.ch === null) continue;
      if (r.score < MIN_SCORE) {
        // a character drawn coarsely (very small text snapped to the plotter's raster)
        if (r.score >= LOW_SCORE && /[0-9A-Z]/.test(r.ch)) rescue.push({ atom: at, ch: r.ch, rot: r.rot, score: r.score, low: true, x0: at.x0, y0: at.y0, x1: at.x1, y1: at.y1 });
        continue;
      }
      glyphs.push({ atom: at, ch: r.ch, rot: r.rot, score: r.score, x0: at.x0, y0: at.y0, x1: at.x1, y1: at.y1 });
    }
    return glyphs;
  }

  /**
   * Characters larger than ordinary text (a device number written big inside its outline,
   * "-47").  Shapes of that size are mostly drawing, so only clear upright letters and
   * digits are taken here, and readPage keeps them only as a name after a dash.
   */
  function classifyBig(strokes, glyphs, lib) {
    const inText = new Set();
    for (const g of glyphs) for (const s of g.atom.strokes) inText.add(s);
    const cands = strokes.filter((s) => s.size <= BIG_STROKE && s.size > 1 && !inText.has(s));
    const out = [];
    for (const at of SC.buildAtoms(cands, BIG_STROKE)) {
      const size = Math.max(at.w, at.h);
      if (at.h <= MAX_GLYPH || size > BIG_GLYPH || at.strokes.length > 25) continue;
      const r = classifyAtom(at, lib, BIG_SCORE);
      if (r.ch === null || r.score < BIG_SCORE || r.rot !== 0 || !/[0-9A-Z]/.test(r.ch)) continue;
      out.push({ atom: at, ch: r.ch, rot: 0, score: r.score, x0: at.x0, y0: at.y0, x1: at.x1, y1: at.y1 });
    }
    return out;
  }

  function median(arr) {
    const s = arr.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  function linesFor(glyphs, rot, taken, fb) {
    const core = new Set();
    glyphs.forEach((g, i) => { if (!taken.has(i) && g.rot === rot && !NEUTRAL.has(g.ch)) core.add(i); });
    if (!core.size) return [];
    // symmetric characters may bridge two parts of a line, but never start one on their own
    const seedSet = new Set(core);
    glyphs.forEach((g, i) => {
      if (taken.has(i)) return;
      if (BRIDGE.has(g.ch) && (g.rot === 0 || g.rot === rot)) seedSet.add(i);
      else if (rot !== 0 && SYM180.has(g.ch) && g.rot === 4 - rot) seedSet.add(i);
    });
    const seeds = [...seedSet];
    const parent = new Map(seeds.map((i) => [i, i]));
    const find = (i) => {
      while (parent.get(i) !== i) { parent.set(i, parent.get(parent.get(i))); i = parent.get(i); }
      return i;
    };
    seeds.sort((a, b) => fb[a][0] - fb[b][0]);
    for (let ai = 0; ai < seeds.length; ai++) {
      const a = seeds[ai];
      const [, av0, au1, av1] = fb[a];
      const ha = av1 - av0;
      for (let bi = ai + 1; bi < seeds.length; bi++) {
        const b = seeds[bi];
        const [bu0, bv0, , bv1] = fb[b];
        const hb = bv1 - bv0;
        const h = Math.max(ha, hb);
        if (bu0 - au1 > 1.2 * h) break;
        if (Math.min(ha, hb) < 0.55 * h) continue;
        const ov = Math.min(av1, bv1) - Math.max(av0, bv0);
        if (ov < 0.6 * Math.min(ha, hb)) continue;
        parent.set(find(a), find(b));
      }
    }
    const groups = new Map();
    for (const i of seeds) {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(i);
    }
    const lines = [];
    for (const members of groups.values()) {
      if (!members.some((i) => core.has(i))) continue;
      const H = median(members.filter((i) => core.has(i)).map((i) => fb[i][3] - fb[i][1]));
      lines.push({ members, H });
    }
    return lines;
  }

  function attachNeutrals(glyphs, lines, taken, fb) {
    // neutral glyphs sorted by their top, so each line only looks at those in its band
    const neutral = [];
    for (let i = 0; i < glyphs.length; i++) if (!taken.has(i) && NEUTRAL.has(glyphs[i].ch)) neutral.push(i);
    neutral.sort((a, b) => fb[a][1] - fb[b][1]);
    const tops = neutral.map((i) => fb[i][1]);
    const lower = (v) => { let lo = 0, hi = tops.length; while (lo < hi) { const m = (lo + hi) >> 1; if (tops[m] < v) lo = m + 1; else hi = m; } return lo; };
    for (const { members, H } of lines) {
      const inLine = new Set(members);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const i of members) {
        u0 = Math.min(u0, fb[i][0]); u1 = Math.max(u1, fb[i][2]);
        v0 = Math.min(v0, fb[i][1]); v1 = Math.max(v1, fb[i][3]);
      }
      // in glyph order, as a full scan would visit them
      const near = neutral.slice(lower(v0 - 0.6 * H - 1e-6), lower(v1 + 0.6 * H + 1e-6)).sort((a, b) => a - b);
      let changed = true;
      while (changed) {
        changed = false;
        for (const i of near) {
          if (taken.has(i) || inLine.has(i)) continue;
          const [gu0, gv0, gu1, gv1] = fb[i];
          if (gu1 < u0 - H || gu0 > u1 + H) continue;
          // a slash may reach above and below the digits ("/07.B1" in some fonts)
          const tall = glyphs[i].ch === "/" ? 0.6 : 0.25;
          if (gv1 - gv0 > (1 + 2 * tall) * H || gv0 < v0 - tall * H || gv1 > v1 + tall * H) continue;
          if (gu1 - gu0 > 1.5 * H) continue;
          members.push(i); inLine.add(i); taken.add(i);
          u0 = Math.min(u0, gu0); u1 = Math.max(u1, gu1);
          changed = true;
        }
      }
    }
  }

  function lineText(glyphs, members, H, rot) {
    const fb = {};
    for (const i of members) fb[i] = frame(glyphs[i], rot);
    members = members.slice().sort((a, b) => (fb[a][0] + fb[a][2]) / 2 - (fb[b][0] + fb[b][2]) / 2);
    const vs = members.filter((i) => !NEUTRAL.has(glyphs[i].ch)).map((i) => fb[i]);
    const base = vs.length ? median(vs.map((v) => v[3])) : Math.max(...members.map((i) => fb[i][3]));
    const top = vs.length ? median(vs.map((v) => v[1])) : Math.min(...members.map((i) => fb[i][1]));
    const out = [], gl = [];
    let prevU1 = null, prevW = null;
    for (const i of members) {
      const g = glyphs[i];
      const [u0, v0, u1, v1] = fb[i];
      let ch = g.rot !== rot || NEUTRAL.has(g.ch) ? neutralChar(g.ch, rot) : g.ch;
      const w = u1 - u0, h = v1 - v0;
      // short marks are dots; a dash of a condensed font is short too but has no height
      const dash = ch === "-" && h < 0.05 * H && w > 0.15 * H;
      if ((ch === "|" || ch === "-" || ch === "/") && w < 0.3 * H && h < 0.3 * H && !dash) ch = ch === "/" && v1 > base - 0.05 * H && h > 0.12 * H ? "," : ".";
      // a bar reaching above and below the capitals is a bracket ("(G, R)" in this font)
      if (ch === "|" && h > 1.1 * H && v0 < top - 0.04 * H && v1 > base + 0.04 * H) ch = "\u0001";
      if (ch === "|" || ch === "-") {
        if (h >= 0.6 * H && w < 0.3 * H) ch = "|";
        else if (h < 0.25 * H) ch = (v0 + v1) / 2 > base - 0.15 * H ? "_" : "-";
      }
      if (ch === "." && (v0 + v1) / 2 < top + 0.6 * (base - top)) ch = "·";
      // letters drawn the same in both cases: the height decides
      if (SAME_CASE.has(ch.toLowerCase())) ch = h >= 0.8 * H ? ch.toUpperCase() : h < 0.72 * H ? ch.toLowerCase() : ch;
      if (prevU1 !== null) {
        // narrow glyphs such as '1' sit centred in a wider cell: discount that slack
        const slack = 0.5 * Math.max(0, 0.5 * H - w) + 0.5 * Math.max(0, 0.5 * H - prevW);
        if (u0 - prevU1 - slack > 0.55 * H) out.push(" ");
      }
      out.push(ch);
      gl.push(g);
      prevU1 = prevU1 === null ? u1 : Math.max(prevU1, u1);
      prevW = w;
    }
    const text = fixDigits(fixBars(brackets(out.join(""))));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of members) {
      const g = glyphs[i];
      x0 = Math.min(x0, g.x0); y0 = Math.min(y0, g.y0); x1 = Math.max(x1, g.x1); y1 = Math.max(y1, g.y1);
    }
    return new TextLine(text, rot, x0, y0, x1, y1, H, gl);
  }

  const isAlpha = (c) => /\p{L}/u.test(c);

  /** Tall bars marked as brackets open before a word and close after one. */
  function brackets(text) {
    const c = [...text];
    for (let k = 0; k < c.length; k++) {
      if (c[k] !== "\u0001") continue;
      const prev = k ? c[k - 1] : " ", nxt = k + 1 < c.length ? c[k + 1] : " ";
      const word = (ch) => /[\p{L}\p{N}]/u.test(ch);
      c[k] = word(nxt) && !word(prev) ? "(" : word(prev) && !word(nxt) ? ")" : "|";
    }
    return c.join("");
  }
  const isDigit = (c) => c >= "0" && c <= "9";

  /** A bare vertical bar is '1' among digits and 'I' before letters. */
  function fixBars(text) {
    const chars = [...text];
    for (let k = 0; k < chars.length; k++) {
      if (chars[k] !== "|") continue;
      const prev = k ? chars[k - 1] : "";
      const nxt = k + 1 < chars.length ? chars[k + 1] : "";
      if (nxt && isAlpha(nxt)) chars[k] = "I";
      else if (prev && isAlpha(prev) && nxt && !isDigit(nxt) && !"./".includes(nxt)) chars[k] = "I";
      else chars[k] = "1";
    }
    return chars.join("");
  }

  /** 0/O and 1/I look alike in several fonts: neighbouring characters decide. */
  function fixDigits(text) {
    const c = [...text];
    for (let k = 0; k < c.length; k++) {
      const prev = k ? c[k - 1] : "", nxt = k + 1 < c.length ? c[k + 1] : "";
      const letterAround = (prev && isAlpha(prev)) || (nxt && isAlpha(nxt));
      const digitAround = (prev && isDigit(prev)) || (nxt && isDigit(nxt));
      if (c[k] === "0" && prev && nxt && isAlpha(prev) && isAlpha(nxt)) c[k] = "O";
      else if ((c[k] === "O" || c[k] === "o") && digitAround && !letterAround) c[k] = "0";
      else if ((c[k] === "I" || c[k] === "l") && digitAround && !letterAround) c[k] = "1";
    }
    return c.join("");
  }

  /**
   * Shapes that the library put slightly closer to drawing than to text (a narrow 0 or L
   * in a condensed font) join a line when they sit in it at its height: wire corners and
   * other geometry are rarely the size of the text and in line with it.
   */
  function rescueInto(glyphs, rescue, lines, rot, fb) {
    for (const l of lines) {
      const H = l.H;
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const i of l.members) { u0 = Math.min(u0, fb[i][0]); u1 = Math.max(u1, fb[i][2]); v0 = Math.min(v0, fb[i][1]); v1 = Math.max(v1, fb[i][3]); }
      for (const g of rescue) {
        if (g.used || (g.rot !== rot && !(rot !== 0 && SYM180.has(g.ch) && g.rot === 4 - rot))) continue;
        const [gu0, gv0, gu1, gv1] = frame(g, rot);
        const h = gv1 - gv0;
        if (h < 0.85 * H || h > 1.2 * H || gv0 < v0 - 0.2 * H || gv1 > v1 + 0.2 * H) continue;
        if (gu1 < u0 - 0.9 * H || gu0 > u1 + 0.9 * H) continue;
        // a poor match only counts at exactly the height of the line and right at its text
        if (g.low && (Math.abs(h - H) > 0.08 * H || gv0 < v0 - 0.08 * H || gv1 > v1 + 0.08 * H || gu1 < u0 - 0.45 * H || gu0 > u1 + 0.45 * H)) continue;
        g.used = true;
        fb[glyphs.length] = [gu0, gv0, gu1, gv1];
        l.members.push(glyphs.length);
        glyphs.push(g);
        u0 = Math.min(u0, gu0); u1 = Math.max(u1, gu1);
      }
    }
    // a character found this way may close the gap to the rest of its word ("-K" U "1")
    for (const l of lines) {
      for (const o of lines) {
        if (o === l || !o.members.length || !l.members.length || Math.abs(o.H - l.H) > 0.12 * l.H) continue;
        const box = (m) => m.reduce((b, i) => [Math.min(b[0], fb[i][0]), Math.min(b[1], fb[i][1]), Math.max(b[2], fb[i][2]), Math.max(b[3], fb[i][3])], [Infinity, Infinity, -Infinity, -Infinity]);
        if (!l.members.some((i) => glyphs[i].used)) break;
        const a = box(l.members), b = box(o.members);
        const gap = Math.max(b[0] - a[2], a[0] - b[2]);
        if (gap < 0.55 * l.H && gap > -0.2 * l.H && Math.abs(a[3] - b[3]) < 0.12 * l.H) { l.members.push(...o.members); o.members = []; }
      }
    }
    for (let k = lines.length - 1; k >= 0; k--) if (!lines[k].members.length) lines.splice(k, 1);
  }

  function readPage(strokes, lib) {
    const rescue = [];
    const glyphs = classifyPage(strokes, lib, rescue);
    const taken = new Set();
    const all = [];
    for (const rot of [0, 1, 3]) {
      const fb = glyphs.map((g) => frame(g, rot));
      const lines = linesFor(glyphs, rot, taken, fb);
      rescueInto(glyphs, rescue, lines, rot, fb);
      for (const l of lines) for (const i of l.members) taken.add(i);
      attachNeutrals(glyphs, lines, taken, fb);
      for (const l of lines) all.push({ members: l.members, H: l.H, rot });
    }
    // leftover vertical bars that are text on their own (terminal "1"); bars stacked in a
    // column with others are the dashes of a dashed line
    const bars = glyphs.filter((g, i) => !taken.has(i) && g.ch === "|");
    const byColumn = new Map();
    for (const g of bars) {
      const k = Math.round(g.x0 * 5);
      if (!byColumn.has(k)) byColumn.set(k, []);
      byColumn.get(k).push(g);
    }
    const dashed = (g) => {
      const h = g.y1 - g.y0, k = Math.round(g.x0 * 5);
      for (let d = -1; d <= 1; d++) {
        for (const o of byColumn.get(k + d) || []) {
          if (o !== g && Math.abs(o.x0 - g.x0) < 0.2 && Math.abs(o.y1 - o.y0 - h) < 0.2 * h &&
            Math.min(Math.abs(o.y0 - g.y1), Math.abs(g.y0 - o.y1)) < 1.5 * h) return true;
        }
      }
      return false;
    };
    // bars side by side are one number ("11")
    const free = [];
    glyphs.forEach((g, i) => {
      if (taken.has(i) || g.ch !== "|") return;
      const h = g.y1 - g.y0;
      if (h >= 1.2 && h <= MAX_GLYPH && !dashed(g)) free.push(i);
    });
    free.sort((a, b) => glyphs[a].x0 - glyphs[b].x0);
    for (const i of free) {
      if (taken.has(i)) continue;
      const g = glyphs[i], h = g.y1 - g.y0;
      const members = [i];
      let end = g.x1;
      for (const j of free) {
        const o = glyphs[j];
        if (taken.has(j) || members.includes(j) || o.x0 <= end) continue;
        if (o.x0 - end > 0.8 * h) break;
        if (Math.abs(o.y0 - g.y0) < 0.15 * h && Math.abs(o.y1 - g.y1) < 0.15 * h) { members.push(j); end = o.x1; }
      }
      for (const j of members) taken.add(j);
      all.push({ members, H: h, rot: 0 });
    }
    bigNames(strokes, glyphs, taken, all, lib);
    return splitAfterRefs(mergeSplitLines(all.map((l) => lineText(glyphs, l.members, l.H, l.rot))));
  }

  /** Large characters right after a dash form a device name ("-47" in a relay outline). */
  function bigNames(strokes, glyphs, taken, all, lib) {
    const big = classifyBig(strokes, glyphs, lib).sort((a, b) => a.x0 - b.x0);
    const used = new Set();
    for (const first of big) {
      if (used.has(first)) continue;
      const h = first.y1 - first.y0;
      const group = [first];
      for (const o of big) {
        const last = group[group.length - 1];
        if (o === last || used.has(o) || group.includes(o) || o.x0 < last.x1 - 0.1 * h) continue;
        if (o.x0 - last.x1 > 0.9 * h) break;
        if (Math.abs(o.y1 - first.y1) < 0.2 * h && Math.abs(o.y1 - o.y0 - h) < 0.25 * h) group.push(o);
      }
      // the dash is ordinary-sized: a free "-" just left of the name, at mid height
      const dash = glyphs.findIndex((g, i) => !taken.has(i) && g.ch === "-" && g.y1 - g.y0 < 0.1 * h &&
        g.x1 <= first.x0 + 0.1 * h && first.x0 - g.x1 < 0.8 * h && g.y0 > first.y0 + 0.25 * h && g.y1 < first.y1 - 0.2 * h);
      if (dash < 0 || group.length < 2) continue;
      const members = [dash];
      for (const g of group) { used.add(g); members.push(glyphs.length); glyphs.push(g); }
      taken.add(dash);
      all.push({ members, H: h, rot: 0 });
    }
  }

  /**
   * A cross-reference ends its text: what follows after a gap is something else, usually
   * the first terminal of the next contact table ("/06.F3 3 ").
   */
  function splitAfterRefs(lines) {
    const out = [];
    const re = /\/\d{1,3}\.?[A-L]\d{1,2}(?= +\S)/;
    for (let ln of lines) {
      for (;;) {
        const m = ln.glyphs.length ? re.exec(ln.text) : null;
        const count = ln.text.replace(/ /g, "").length;
        if (!m || count !== ln.glyphs.length) break;
        const cut = m.index + m[0].length;
        const n = ln.text.slice(0, cut).replace(/ /g, "").length;
        const part = (text, gl) => new TextLine(text, ln.rot, Math.min(...gl.map((g) => g.x0)), Math.min(...gl.map((g) => g.y0)),
          Math.max(...gl.map((g) => g.x1)), Math.max(...gl.map((g) => g.y1)), ln.height, gl);
        out.push(part(ln.text.slice(0, cut), ln.glyphs.slice(0, n)));
        ln = part(ln.text.slice(cut).trim(), ln.glyphs.slice(n));
      }
      out.push(ln);
    }
    return out;
  }

  /** Re-join cross-references split at the slash ('2 /' + '05.E1' -> '2 /05.E1'). */
  function mergeSplitLines(lines) {
    lines = lines.filter((ln) => ln.text.trim());
    const used = new Set();
    const out = [];
    for (const a of lines) {
      if (used.has(a)) continue;
      let cur = a;
      while (cur.text.trimEnd().endsWith("/")) {
        let nxt = null;
        for (const b of lines) {
          if (b === cur || used.has(b) || b.rot !== cur.rot || !isDigit(b.text[0] || "")) continue;
          let gap, dv;
          if (cur.rot === 0) { gap = b.x0 - cur.x1; dv = Math.abs(b.cy - cur.cy); }
          else if (cur.rot === 1) { gap = cur.y0 - b.y1; dv = Math.abs(b.cx - cur.cx); }
          else { gap = b.y0 - cur.y1; dv = Math.abs(b.cx - cur.cx); }
          if (gap > -0.2 * cur.height && gap < 1.5 * cur.height && dv < 0.35 * cur.height) { nxt = b; break; }
        }
        if (!nxt) break;
        used.add(nxt);
        cur = new TextLine(cur.text.trimEnd() + nxt.text, cur.rot, Math.min(cur.x0, nxt.x0), Math.min(cur.y0, nxt.y0),
          Math.max(cur.x1, nxt.x1), Math.max(cur.y1, nxt.y1), cur.height, cur.glyphs.concat(nxt.glyphs));
      }
      out.push(cur);
    }
    return out;
  }

  SC.TextLine = TextLine;
  SC.readPage = readPage;
  SC.fixBars = fixBars;
  SC.fixDigits = fixDigits;
})(typeof globalThis !== "undefined" ? (globalThis.SC = globalThis.SC || {}) : (self.SC = self.SC || {}));
