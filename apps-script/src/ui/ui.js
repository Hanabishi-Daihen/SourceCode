/* Browser UI: open a PDF, run the checker locally, review findings, export. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  // problem types, in the order they are listed when grouped by type
  const TYPE_LABEL = {
    COIL_TABLE_ZONE: "ตำแหน่ง contact ในตารางไม่ตรง",
    COIL_TABLE_MISSING: "ไม่พบ contact ตามตาราง",
    XREF_SHEET_MISSING: "ตารางอ้างถึง SHEET ที่ไม่มี",
    TABLE_NO_COIL: "ตารางที่ยังไม่ได้ตรวจ (หาเจ้าของไม่พบ)",
    BACKREF_ZONE: "ตำแหน่ง coil ที่ contact อ้างถึงไม่ตรง",
    BACKREF_NOT_FOUND: "ไม่พบอุปกรณ์ที่ contact อ้างถึง",
    BACKREF_SHEET_MISSING: "contact อ้างถึง SHEET ที่ไม่มี",
    CONTACT_NOT_LISTED: "contact ไม่อยู่ในตารางใต้ coil",
    LIST_ZONE: "ตำแหน่งรูป Symbol ใน Part List ไม่ตรง",
    LIST_CENTRE: "ไม่ตรงจุดกึ่งกลางรูป Symbol ใน Part List",
    LIST_NOT_FOUND: "ไม่พบชื่อในตารางอุปกรณ์ที่อ้างถึง",
    LIST_POSITION: "ตำแหน่งในแถวของ Part List ไม่ตรงกับที่วาด",
    LIST_POSITION_MISSING: "contact ไม่มีตำแหน่งใน Part List",
    LIST_POSITION_NEAR: "ตำแหน่งใน Part List คลาดไปช่องติดกัน",
    WIRE_ZONE: "ปลายสายข้ามแผ่นไม่ตรงช่อง",
    WIRE_NO_RETURN: "ปลายสายข้ามแผ่นไม่ชี้กลับมา",
    WIRE_SHEET_MISSING: "สายไปต่อที่ SHEET ที่ไม่มี",
    WIRE_NEAR: "ปลายสายข้ามแผ่นใกล้เส้นแบ่งช่อง",
    NEAR_ZONE: "ใกล้เส้นแบ่งช่อง ควรดูด้วยตา",
    REF_UNCHECKED: "เลขอ้างอิงที่ยังไม่ได้ตรวจ",
    PAGE_UNCHECKED: "แผ่นที่ไม่ได้ตรวจ",
    BOM_NOT_ON_SHEET: "อุปกรณ์ไม่อยู่ใน SHEET ที่ BOM ระบุ",
    BOM_NOT_FOUND: "ไม่พบอุปกรณ์ใน BOM ในแบบ",
    BOM_SHEET_MISSING: "BOM อ้างถึง SHEET ที่ไม่มี",
    BOM_SHEET_UNUSED: "SHEET ใน BOM ไม่มีอุปกรณ์ในแถว",
    BOM_SYMBOL_MISMATCH: "สัญลักษณ์ในแบบไม่ตรงกับ BOM",
    NOT_IN_BOM: "coil ไม่มีใน BOM",
  };
  const CATS = [
    { id: "coil", short: "ตาราง coil", label: "ตาราง contact ใต้ coil",
      codes: ["COIL_TABLE_ZONE", "COIL_TABLE_MISSING", "XREF_SHEET_MISSING", "TABLE_NO_COIL"] },
    { id: "contact", short: "contact → coil", label: "ตำแหน่ง coil ที่ contact อ้างถึง",
      codes: ["BACKREF_ZONE", "BACKREF_NOT_FOUND", "BACKREF_SHEET_MISSING", "CONTACT_NOT_LISTED"] },
    { id: "list", short: "Part List", label: "ตำแหน่งใน Part List",
      codes: ["LIST_ZONE", "LIST_NOT_FOUND", "LIST_POSITION", "LIST_POSITION_MISSING"] },
    { id: "wire", short: "สายข้ามแผ่น", label: "ลูกศรสายไฟไปแผ่นอื่น",
      codes: ["WIRE_ZONE", "WIRE_NO_RETURN", "WIRE_SHEET_MISSING"] },
    { id: "eye", short: "ควรดูด้วยตา", label: "จุดที่ควรดูด้วยตา",
      codes: ["NEAR_ZONE", "LIST_CENTRE", "LIST_POSITION_NEAR", "WIRE_NEAR", "REF_UNCHECKED", "PAGE_UNCHECKED"] },
    { id: "bom", short: "BOM", label: "Bill of Material",
      codes: ["BOM_NOT_ON_SHEET", "BOM_NOT_FOUND", "BOM_SHEET_MISSING", "BOM_SHEET_UNUSED", "BOM_SYMBOL_MISMATCH", "NOT_IN_BOM"] },
  ];
  const MAX_CANVAS_PIXELS = 16e6;
  const inAppsScript = typeof google !== "undefined" && google.script && google.script.run;

  const state = {
    bytes: null, fileName: "", pdf: null, report: null, lib: null,
    sev: "all", cat: "all", query: "", hideDone: false, groupBy: "sheet", visible: [],
    selected: null, markIndex: 0, done: new Set(), falseAlarm: new Set(),
    page: 0, scale: 1, fitted: false, renderTask: null, renderSeq: 0,
  };

  // ------------------------------------------------------------------ setup
  /** Decoded text of a bundled library; names the project file to re-paste if it is damaged. */
  function libText(key) {
    const parts = [...document.querySelectorAll(`script.sc-lib[data-lib="${key}"]`)];
    const want = parts.length ? +parts[0].dataset.parts : 1;
    const byPart = new Map(parts.map((p) => [+p.dataset.part, p]));
    let b64 = "";
    for (let i = 1; i <= want; i++) {
      const p = byPart.get(i);
      if (!p) throw new Error(`ไม่พบไฟล์ไลบรารี "${key}" ส่วนที่ ${i} ตรวจว่าได้สร้างไฟล์ HTML ครบทุกไฟล์และเพิ่มใน Index แล้ว`);
      const text = p.textContent.replace(/\s+/g, "");
      if (text.length !== +p.dataset.len) {
        throw new Error(`ไฟล์ ${p.dataset.file}.html ไม่ครบ (มี ${text.length} จาก ${p.dataset.len} ตัวอักษร) กรุณาคัดลอกไฟล์นี้มาวางใหม่`);
      }
      b64 += text;
    }
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function runScript(code) {
    const s = document.createElement("script");
    s.text = code;
    document.head.appendChild(s);
  }

  const VERSION = "__SC_VERSION__";
  const VERSIONED = ["Index", "Core", "Glyphs", "PdfJs*", "PdfWorker*", "PdfLib*"];

  /** Project files whose build version differs from this Ui file (left over from an update). */
  function staleFiles() {
    if (VERSION.startsWith("__")) return []; // unbuilt sources
    const have = { Index: document.body.dataset.version, ...(window.SC_FILES || {}) };
    for (const p of document.querySelectorAll("script.sc-lib")) have[p.dataset.file] = p.dataset.version;
    const stale = [];
    for (const name of VERSIONED) {
      const keys = name.endsWith("*") ? Object.keys(have).filter((k) => k.startsWith(name.slice(0, -1))) : [name];
      if (!keys.length) stale.push(name.replace("*", ""));
      for (const k of keys) if (have[k] !== VERSION) stale.push(k);
    }
    return stale;
  }

  async function setupPdfJs() {
    const stale = staleFiles();
    if (stale.length) {
      throw new Error(`ไฟล์ในโปรเจกต์ Apps Script เป็นคนละรุ่นกับ Ui (รุ่น ${VERSION}): ${stale.join(", ")} ` +
        "กรุณาคัดลอกไฟล์เหล่านี้จากชุดล่าสุดมาวางใหม่ แล้ว Deploy เป็น New version");
    }
    if (!window.pdfjsLib) runScript(libText("pdfjs"));
    if (!window.PDFLib) runScript(libText("pdflib"));
    if (!window.pdfjsLib || !window.PDFLib) throw new Error("เปิดไลบรารีของหน้าเว็บไม่สำเร็จ ลองเปิดหน้าใหม่อีกครั้ง");
    const worker = libText("pdfjs-worker");
    try {
      pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(new Blob([worker], { type: "text/javascript" })));
    } catch (e) {
      // no Web Worker allowed here: run pdf.js on the page itself
      runScript(worker);
    }
  }
  console.info(`ตรวจสอบ Schematic รุ่น ${VERSION}`);
  const ready = setupPdfJs();
  ready.catch((e) => showError(e && e.message ? e.message : String(e)));

  if (inAppsScript) { $("toSheet").hidden = false; $("toDrive").hidden = false; }

  // ------------------------------------------------------------------ open & check
  const drop = $("drop");
  $("fileInput").addEventListener("change", (e) => e.target.files[0] && start(e.target.files[0]));
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => e.dataTransfer.files[0] && start(e.dataTransfer.files[0]));
  // back to the upload view without reloading: inside Apps Script the page lives in a
  // sandboxed frame, and reloading that frame leaves a blank page
  $("newCheck").addEventListener("click", () => {
    if (state.report && !confirm("เริ่มตรวจไฟล์ใหม่? ผลตรวจที่แสดงอยู่จะถูกปิด (เครื่องหมาย \"แก้แล้ว\" ยังจำไว้สำหรับไฟล์นี้)")) return;
    if (state.renderTask) { try { state.renderTask.cancel(); } catch (e) { /* already done */ } }
    if (state.pdf) state.pdf.destroy();
    Object.assign(state, {
      bytes: null, fileName: "", pdf: null, report: null, sev: "all", cat: "all", query: "", hideDone: false,
      visible: [], selected: null, markIndex: 0, page: 0, scale: 1, fitted: false, renderTask: null,
    });
    state.renderSeq++;
    document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x.dataset.sev === "all"));
    $("search").value = "";
    $("hideDone").checked = false;
    $("fileInput").value = "";
    $("findings").innerHTML = "";
    $("overlay").innerHTML = "";
    $("current").hidden = true;
    closeMenu();
    $("resultView").hidden = true;
    $("exportActions").hidden = true;
    $("uploadView").hidden = false;
    $("progress").hidden = true;
    $("uploadError").hidden = true;
    drop.hidden = false;
    $("bomOption").hidden = false;
    document.body.dataset.view = "upload";
    window.scrollTo(0, 0);
  });

  function showError(msg) {
    $("uploadError").innerHTML = `<b>ตรวจสอบไม่สำเร็จ</b>${esc(msg)}`;
    $("uploadError").hidden = false;
    $("progress").hidden = true;
    drop.hidden = false;
    $("bomOption").hidden = false;
  }

  function setProgress(stage, text, done, total) {
    $("progressText").textContent = text;
    $("progressCount").textContent = total > 1 ? `${done} / ${total} หน้า` : "";
    const base = [0, 4, 8, 100][stage];
    const pct = stage === 2 && total ? 8 + (92 * done) / total : base;
    $("progressFill").style.width = `${pct}%`;
    document.querySelectorAll("#stages li").forEach((li) => {
      const k = +li.dataset.stage;
      li.className = k < stage ? "done" : k === stage ? "now" : "";
    });
  }

  async function start(file) {
    $("uploadError").hidden = true;
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return showError("กรุณาเลือกไฟล์ PDF");
    drop.hidden = true;
    $("bomOption").hidden = true;
    $("progress").hidden = false;
    $("progressFile").textContent = file.name;
    setProgress(0, "กำลังเปิดไฟล์…", 0, 1);
    try {
      await ready;
      state.fileName = file.name;
      state.bytes = new Uint8Array(await file.arrayBuffer());
      // pdf.js takes ownership of the buffer it is given, so hand it a copy
      state.pdf = await pdfjsLib.getDocument({ data: state.bytes.slice(), isEvalSupported: false }).promise;
      if (!state.lib) {
        setProgress(1, "กำลังเตรียมคลังตัวอักษร…", 0, 1);
        await tick();
        state.lib = new SC.TemplateLibrary(SC_GLYPHS);
      }
      const t0 = performance.now();
      setProgress(2, "กำลังอ่านแบบ…", 0, state.pdf.numPages);
      const report = await SC.runCheck(state.pdf, state.lib, pdfjsLib.OPS, (done, total) => {
        const eta = done ? ((performance.now() - t0) / done) * (total - done) / 1000 : 0;
        setProgress(done < total ? 2 : 3, done < total ? `กำลังอ่านแบบ… เหลืออีกประมาณ ${Math.ceil(eta)} วินาที` : "กำลังสรุปผล…", done, total);
      }, { bom: $("withBom").checked });
      report.file_name = file.name;
      report.elapsed = ((performance.now() - t0) / 1000).toFixed(1);
      showReport(report);
    } catch (e) {
      console.error(e);
      showError(e && e.message ? e.message : String(e));
    }
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  // ------------------------------------------------------------------ "fixed" ticks, remembered per file
  // "fixed" ticks and "not a problem" marks (the program was wrong), remembered per file
  const doneKey = (kind) => `sc-${kind}:${state.fileName}:${state.bytes.length}`;
  const fKey = (f) => `${f.code}|${f.page}|${f.message}`;
  function loadSet(kind) {
    try { return new Set(JSON.parse(localStorage.getItem(doneKey(kind)) || "[]")); } catch (e) { return new Set(); }
  }
  function saveSet(kind, set) {
    try { localStorage.setItem(doneKey(kind), JSON.stringify([...set])); } catch (e) { /* storage unavailable: keep for this visit only */ }
  }
  const isFalse = (f) => state.falseAlarm.has(fKey(f));
  const isDone = (f) => state.done.has(fKey(f)) || isFalse(f);
  function toggleFalse(n) {
    const f = state.report.findings[n - 1];
    if (isFalse(f)) state.falseAlarm.delete(fKey(f)); else { state.falseAlarm.add(fKey(f)); state.done.delete(fKey(f)); }
    saveSet("fp", state.falseAlarm);
    saveSet("done", state.done);
    refresh(n);
  }
  function refresh(n) {
    renderSummary();
    renderList();
    if (state.selected === n) renderCurrent();
    drawMarks();
  }
  function toggleDone(n, value) {
    const f = state.report.findings[n - 1];
    const on = value === undefined ? !isDone(f) : value;
    if (on) state.done.add(fKey(f)); else { state.done.delete(fKey(f)); state.falseAlarm.delete(fKey(f)); saveSet("fp", state.falseAlarm); }
    saveSet("done", state.done);
    renderSummary();
    renderList();
    if (state.selected === n) renderCurrent();
    drawMarks();
  }

  // ------------------------------------------------------------------ report
  const catOf = (code) => CATS.find((c) => c.codes.includes(code)) || CATS[0];
  const sheetLabel = (page) => {
    const p = state.report.pages[page];
    return p && p.sheet !== null ? `SHEET ${pad(p.sheet)}` : "";
  };
  const locLabel = (page) => `หน้า ${page + 1}${sheetLabel(page) ? ` · ${sheetLabel(page)}` : ""}`;

  function showReport(report) {
    state.report = report;
    state.done = loadSet("done");
    state.falseAlarm = loadSet("fp");
    report.findings.forEach((f, i) => (f.n = i + 1));
    $("uploadView").hidden = true;
    $("resultView").hidden = false;
    $("exportActions").hidden = false;
    document.body.dataset.view = "result";
    $("fileChip").textContent = report.file_name;
    $("fileChip").title = report.file_name;

    $("pageSelect").innerHTML = report.pages.map((p) => {
      const n = report.findings.filter((f) => f.marks.some((m) => m.page === p.index)).length;
      const kind = p.kind === "bom" ? " · BOM" : "";
      return `<option value="${p.index}">${esc(locLabel(p.index))}${kind}${n ? ` · ${n} รายการ` : ""}</option>`;
    }).join("");

    renderSummary();
    renderTabs();
    renderList();
    const first = visible()[0];
    if (first) select(first.n); else showPage(0);
  }

  function renderSummary() {
    const r = state.report, s = r.stats;
    const total = r.findings.length;
    const fixed = r.findings.filter(isDone).length;
    const wrong = r.findings.filter(isFalse).length;
    const big = total
      ? `<div class="stat-big err"><div class="n">${s.errors}</div><div class="l">ผิดพลาด</div></div>
         <div class="stat-big warn"><div class="n">${s.warnings}</div><div class="l">เตือน</div></div>
         <div class="review">
           <div class="review-label"><span>แก้แล้ว${wrong ? ` (ไม่ใช่ข้อผิด ${wrong})` : ""}</span><b>${fixed} / ${total}</b></div>
           <div class="bar"><div class="fill" style="width:${(100 * fixed) / total}%"></div></div>
         </div>`
      : `<div class="stat-big ok"><div class="n">0</div><div class="l">ไม่พบจุดที่ต้องแก้ไข</div></div>`;
    const pct = (ok, n) => (n ? Math.round((100 * ok) / n) : 100);
    $("summary").innerHTML = `<div class="summary-top">${big}</div>
      <div class="verified">
        <div><b>${s.table_rows_ok}</b> / ${s.table_rows_checked} <span>แถวในตารางใต้ coil ตรงกับตำแหน่ง contact (${pct(s.table_rows_ok, s.table_rows_checked)}%)</span></div>
        <div><b>${s.contacts_ok}</b> / ${s.contacts_checked} <span>contact ระบุตำแหน่ง coil ถูกต้อง (${pct(s.contacts_ok, s.contacts_checked)}%)</span></div>
        ${s.list_cells_checked ? `<div><b>${s.list_cells_ok}</b> / ${s.list_cells_checked} <span>ตำแหน่งใน Part List ตรงกับที่วาด (${pct(s.list_cells_ok, s.list_cells_checked)}%)</span></div>` : ""}
        ${s.wires_checked ? `<div><b>${s.wires_ok}</b> / ${s.wires_checked} <span>สายข้ามแผ่นชี้หากันถูกช่อง (${pct(s.wires_ok, s.wires_checked)}%)</span></div>` : ""}
      </div>
      <p class="stat-line"><b>${s.pages}</b> หน้า · <b>${s.coils}</b> coil ที่มีตาราง contact${s.bom_checked ? ` · <b>${s.bom_designations}</b> อุปกรณ์ใน BOM` : " · ไม่ได้ตรวจ BOM"} · ${r.elapsed} วินาที</p>`;
  }

  function renderTabs() {
    const all = state.report.findings;
    const tab = (id, label, color, n) =>
      `<button type="button" class="tab${state.cat === id ? " on" : ""}" data-cat="${id}">` +
      `${color ? `<span class="dot" style="background:${color}"></span>` : ""}${esc(label)}<span class="count">${n}</span></button>`;
    const cats = CATS.filter((c) => c.id !== "bom" || state.report.stats.bom_checked);
    $("catTabs").innerHTML = tab("all", "ทั้งหมด", "", all.length) +
      cats.map((c) => tab(c.id, c.short, `var(--cat-${c.id})`, all.filter((f) => c.codes.includes(f.code)).length)).join("");
  }
  $("catTabs").addEventListener("click", (e) => {
    const b = e.target.closest(".tab");
    if (!b) return;
    state.cat = b.dataset.cat;
    renderTabs();
    renderList();
  });

  /** Findings that pass the filters, in the order shown (grouped). */
  function visible() {
    const q = state.query.trim().toUpperCase().replace(/^-/, "");
    const items = state.report.findings.filter((f) =>
      (state.sev === "all" || f.severity === state.sev) &&
      (state.cat === "all" || catOf(f.code).id === state.cat) &&
      (!state.hideDone || !isDone(f)) &&
      (!q || (f.message + " " + f.fix).toUpperCase().includes(q)));
    const order = Object.keys(TYPE_LABEL);
    if (state.groupBy === "type") items.sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code) || a.n - b.n);
    else items.sort((a, b) => a.page - b.page || a.n - b.n);
    return items;
  }

  function groupOf(f) {
    if (state.groupBy === "type") return { key: f.code, title: TYPE_LABEL[f.code] || f.code, sub: catOf(f.code).short };
    const p = state.report.pages[f.page];
    return { key: `p${f.page}`, title: p.sheet !== null ? `SHEET ${pad(p.sheet)}` : `หน้า ${f.page + 1}`, sub: p.sheet !== null ? `หน้า ${f.page + 1} ใน PDF` : "" };
  }

  function renderList() {
    const items = visible();
    state.visible = items;
    const el = $("findings");
    if (!items.length) {
      el.innerHTML = state.report.findings.length
        ? `<div class="empty"><span class="big">ไม่มีรายการตามตัวกรองนี้</span>ลองเลือกหมวด "ทั้งหมด" หรือล้างคำค้นหา</div>`
        : `<div class="empty good"><span class="big">ไม่พบจุดที่ต้องแก้ไข</span>cross-reference และ BOM ตรงกันทั้งชุด</div>`;
      updateNav();
      return;
    }
    const counts = new Map();
    for (const f of items) { const k = groupOf(f).key; counts.set(k, (counts.get(k) || 0) + 1); }
    let html = "", last = null;
    for (const f of items) {
      const g = groupOf(f);
      if (g.key !== last) {
        html += `<div class="group-head"><span><b>${esc(g.title)}</b>${g.sub ? ` · ${esc(g.sub)}` : ""}</span><span>${counts.get(g.key)} รายการ</span></div>`;
        last = g.key;
      }
      html += findingHtml(f);
    }
    el.innerHTML = html;
    updateNav();
  }

  function findingHtml(f) {
    const done = isDone(f), wrong = isFalse(f);
    const cat = catOf(f.code);
    const pages = [...new Set(f.marks.map((m) => m.page))];
    return `
      <article class="finding ${f.severity}${done ? " done" : ""}${wrong ? " false" : ""}${f.n === state.selected ? " sel" : ""}" data-n="${f.n}" tabindex="0">
        <div class="f-head">
          <span class="badge ${wrong ? "false" : done ? "done" : f.severity}">${wrong ? "ไม่ใช่ข้อผิด" : done ? "แก้แล้ว" : f.severity === "error" ? "ผิดพลาด" : "เตือน"}</span>
          <span class="f-type" title="${esc(cat.label)}">${esc(TYPE_LABEL[f.code] || f.code)}</span>
          <span class="f-n">#${f.n}</span>
        </div>
        <div class="msg">${esc(f.message)}</div>
        <div class="fix-box"><span class="k">วิธีแก้</span><span>${esc(f.fix)}</span></div>
        <div class="f-foot">
          ${pages.map((pg) => `<button type="button" class="loc" data-page="${pg}">${esc(locLabel(pg))}</button>`).join("")}
          <span class="f-actions">
            <button type="button" class="fp-toggle" data-fp="${f.n}" title="โปรแกรมแจ้งผิด: จุดนี้ในแบบถูกต้องอยู่แล้ว">${wrong ? "ยกเลิก" : "ไม่ใช่ข้อผิด"}</button>
            <label class="done-toggle"><input type="checkbox" data-done="${f.n}"${done && !wrong ? " checked" : ""}> แก้แล้ว</label>
          </span>
        </div>
      </article>`;
  }

  $("findings").addEventListener("click", (e) => {
    if (e.target.closest(".done-toggle")) return;
    const fp = e.target.closest(".fp-toggle");
    if (fp) { e.stopPropagation(); return toggleFalse(+fp.dataset.fp); }
    const card = e.target.closest(".finding");
    if (!card) return;
    const n = +card.dataset.n;
    const loc = e.target.closest(".loc");
    if (loc) {
      const f = state.report.findings[n - 1];
      return select(n, Math.max(0, f.marks.findIndex((m) => m.page === +loc.dataset.page)));
    }
    select(n);
  });
  $("findings").addEventListener("change", (e) => {
    if (e.target.dataset.done) toggleDone(+e.target.dataset.done, e.target.checked);
  });
  $("findings").addEventListener("keydown", (e) => {
    const card = e.target.closest(".finding");
    if (card && e.key === "Enter") select(+card.dataset.n);
  });
  document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b));
    state.sev = b.dataset.sev;
    renderList();
  }));
  $("hideDone").addEventListener("change", (e) => { state.hideDone = e.target.checked; renderList(); });
  $("groupBy").addEventListener("change", (e) => { state.groupBy = e.target.value; renderList(); });
  $("search").addEventListener("input", (e) => { state.query = e.target.value; renderList(); });

  function resetFilters() {
    Object.assign(state, { cat: "all", sev: "all", query: "", hideDone: false });
    document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x.dataset.sev === "all"));
    $("search").value = "";
    $("hideDone").checked = false;
    renderTabs();
    renderList();
    toast("ล้างตัวกรองแล้ว เพื่อแสดงรายการที่เลือก");
  }

  function select(n, markIndex = 0) {
    state.selected = n;
    if (!state.visible.some((f) => f.n === n)) resetFilters();
    state.markIndex = markIndex;
    const f = state.report.findings[n - 1];
    document.querySelectorAll(".finding").forEach((el) => el.classList.toggle("sel", +el.dataset.n === n));
    const card = document.querySelector(`.finding[data-n="${n}"]`);
    if (card) card.scrollIntoView({ block: "nearest" });
    renderCurrent();
    updateNav();
    const m = f.marks[markIndex] || f.marks[0];
    showPage(m ? m.page : f.page, m);
  }

  function renderCurrent() {
    const f = state.report.findings[state.selected - 1];
    const cur = $("current");
    if (!f) { cur.hidden = true; return; }
    const done = isDone(f);
    cur.hidden = false;
    cur.className = `current ${f.severity}`;
    const locs = f.marks.length > 1
      ? `<div class="c-locs">ตำแหน่งที่เกี่ยวข้อง: ${f.marks.map((m, i) =>
        `<button type="button" class="loc${i === state.markIndex ? " here" : ""}" data-mi="${i}">${esc(locLabel(m.page))}</button>`).join("")}</div>`
      : "";
    cur.innerHTML = `
      <span class="badge ${done ? "done" : f.severity}">#${f.n}</span>
      <div class="c-body">
        <div class="c-msg">${esc(f.message)}</div>
        <div class="c-fix"><b>วิธีแก้</b> ${esc(f.fix)}</div>
        ${locs}
      </div>
      <span class="f-actions">
        <button type="button" class="fp-toggle" id="curFalse" title="โปรแกรมแจ้งผิด: จุดนี้ในแบบถูกต้องอยู่แล้ว">${isFalse(f) ? "ยกเลิก ไม่ใช่ข้อผิด" : "ไม่ใช่ข้อผิด"}</button>
        <label class="done-toggle"><input type="checkbox" id="curDone"${done && !isFalse(f) ? " checked" : ""}> แก้แล้ว</label>
      </span>`;
    cur.querySelectorAll("[data-mi]").forEach((b) => b.addEventListener("click", () => select(f.n, +b.dataset.mi)));
    $("curDone").addEventListener("change", (e) => toggleDone(f.n, e.target.checked));
    $("curFalse").addEventListener("click", () => toggleFalse(f.n));
  }

  function step(dir) {
    const items = state.visible || [];
    if (!items.length) return;
    const i = items.findIndex((f) => f.n === state.selected);
    const j = i < 0 ? 0 : Math.max(0, Math.min(items.length - 1, i + dir));
    select(items[j].n);
  }

  function updateNav() {
    const items = state.visible || [];
    const i = items.findIndex((f) => f.n === state.selected);
    $("findingPos").textContent = items.length ? `${i < 0 ? "–" : i + 1} / ${items.length}` : "0 / 0";
    $("prevFinding").disabled = !items.length || i === 0;
    $("nextFinding").disabled = !items.length || i === items.length - 1;
    if (state.report) {
      $("prevPage").disabled = state.page <= 0;
      $("nextPage").disabled = state.page >= state.report.pages.length - 1;
    }
  }

  $("prevFinding").addEventListener("click", () => step(-1));
  $("nextFinding").addEventListener("click", () => step(1));

  document.addEventListener("keydown", (e) => {
    if (!state.report || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === "j") { e.preventDefault(); step(1); }
    else if (k === "k") { e.preventDefault(); step(-1); }
    else if (e.key === " " && state.selected) { e.preventDefault(); toggleDone(state.selected); }
    else if (e.key === "Escape") closeMenu();
  });

  // ------------------------------------------------------------------ export menu
  function closeMenu() { $("moreList").hidden = true; $("moreBtn").setAttribute("aria-expanded", "false"); }
  $("moreBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("moreList").hidden;
    $("moreList").hidden = !open;
    $("moreBtn").setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => { if (!e.target.closest("#moreMenu")) closeMenu(); });
  $("moreList").addEventListener("click", () => closeMenu());

  // ------------------------------------------------------------------ viewer
  $("pageSelect").addEventListener("change", (e) => showPage(+e.target.value));
  $("prevPage").addEventListener("click", () => showPage(Math.max(0, state.page - 1)));
  $("nextPage").addEventListener("click", () => showPage(Math.min(state.report.pages.length - 1, state.page + 1)));
  $("zoomIn").addEventListener("click", () => setScale(state.scale * 1.25));
  $("zoomOut").addEventListener("click", () => setScale(state.scale / 1.25));
  $("zoomFit").addEventListener("click", () => fit());

  // clicking a box on the sheet selects its finding
  $("overlay").addEventListener("click", (e) => {
    const r = e.target.closest(".mark");
    if (r) select(+r.dataset.n, +r.dataset.mi);
  });

  // drag to pan, Ctrl + wheel to zoom around the pointer
  const cv = $("canvas");
  let pan = null;
  cv.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".mark")) return;
    pan = { x: e.clientX, y: e.clientY, l: cv.scrollLeft, t: cv.scrollTop, id: e.pointerId, moved: false };
  });
  cv.addEventListener("pointermove", (e) => {
    if (!pan || e.pointerId !== pan.id) return;
    const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
    if (!pan.moved && Math.hypot(dx, dy) < 4) return;
    if (!pan.moved) { pan.moved = true; cv.classList.add("panning"); cv.setPointerCapture(e.pointerId); }
    cv.scrollLeft = pan.l - dx;
    cv.scrollTop = pan.t - dy;
  });
  const endPan = () => { pan = null; cv.classList.remove("panning"); };
  cv.addEventListener("pointerup", endPan);
  cv.addEventListener("pointercancel", endPan);
  cv.addEventListener("wheel", (e) => {
    if (!e.ctrlKey || !state.report) return;
    e.preventDefault();
    const rect = cv.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const px = (cv.scrollLeft + mx - 16) / state.scale, py = (cv.scrollTop + my - 16) / state.scale;
    setScale(state.scale * (e.deltaY < 0 ? 1.2 : 1 / 1.2)).then(() => {
      cv.scrollLeft = px * state.scale + 16 - mx;
      cv.scrollTop = py * state.scale + 16 - my;
    });
  }, { passive: false });

  const meta = (i) => state.report.pages[i];

  async function showPage(i, focus) {
    state.page = i;
    $("pageSelect").value = String(i);
    updateNav();
    if (!state.fitted) {
      state.fitted = true;
      state.scale = (cv.clientWidth - 32) / meta(i).width;
    }
    if (focus && state.scale < 1.6) state.scale = 1.8;
    await render();
    drawMarks(focus);
    if (focus) scrollToMark(focus);
  }

  function fit() {
    return setScale((cv.clientWidth - 32) / meta(state.page).width);
  }

  function setScale(s) {
    state.scale = Math.max(0.3, Math.min(s, 6));
    return render().then(() => drawMarks());
  }

  async function render() {
    const seq = ++state.renderSeq;
    const p = meta(state.page);
    const page = await state.pdf.getPage(state.page + 1);
    if (seq !== state.renderSeq) return;
    const dpr = window.devicePixelRatio || 1;
    let s = state.scale * dpr;
    if (p.width * p.height * s * s > MAX_CANVAS_PIXELS) s = Math.sqrt(MAX_CANVAS_PIXELS / (p.width * p.height));
    const vp = page.getViewport({ scale: s });
    const canvas = $("pageCanvas");
    if (state.renderTask) { try { state.renderTask.cancel(); } catch (e) { /* already done */ } }
    const off = document.createElement("canvas");
    off.width = Math.floor(vp.width);
    off.height = Math.floor(vp.height);
    const task = page.render({ canvasContext: off.getContext("2d"), viewport: vp });
    state.renderTask = task;
    try { await task.promise; } catch (e) { return; }
    if (seq !== state.renderSeq) return;
    canvas.width = off.width;
    canvas.height = off.height;
    canvas.getContext("2d").drawImage(off, 0, 0);
    canvas.style.width = `${p.width * state.scale}px`;
    canvas.style.height = `${p.height * state.scale}px`;
    $("zoomText").textContent = `${Math.round(state.scale * 100)}%`;
  }

  function drawMarks(focus) {
    if (!state.report) return;
    const p = meta(state.page);
    const svg = $("overlay");
    svg.setAttribute("viewBox", `0 0 ${p.width} ${p.height}`);
    const sel = state.report.findings[state.selected - 1];
    const others = [], mine = [];
    for (const f of state.report.findings) {
      f.marks.forEach((m, mi) => {
        if (m.page !== state.page) return;
        const [x0, y0, x1, y1] = m.bbox;
        const isSel = f === sel;
        const cls = `mark ${f.severity}${isSel ? "" : " other"}${isDone(f) ? " done" : ""}${focus && m === focus ? " focus" : ""}`;
        (isSel ? mine : others).push(`<rect class="${cls}" data-n="${f.n}" data-mi="${mi}" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="1.5" vector-effect="non-scaling-stroke"><title>#${f.n} ${esc(f.message)}</title></rect>`);
      });
    }
    svg.innerHTML = others.concat(mine).join("");
  }

  function scrollToMark(m) {
    const [x0, y0, x1, y1] = m.bbox;
    cv.scrollTo({
      left: ((x0 + x1) / 2) * state.scale - cv.clientWidth / 2 + 16,
      top: ((y0 + y1) / 2) * state.scale - cv.clientHeight / 2 + 16,
      behavior: "smooth",
    });
  }

  // ------------------------------------------------------------------ exports
  function baseName() { return state.fileName.replace(/\.pdf$/i, ""); }

  function download(data, name, type) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function csvRows() {
    const rows = [["#", "ระดับ", "หมวด", "ประเภท", "หน้า PDF", "SHEET", "รายละเอียด", "สิ่งที่ต้องแก้ไข", "สถานะ"]];
    for (const f of state.report.findings) {
      rows.push([f.n, f.severity === "error" ? "ผิดพลาด" : "เตือน", catOf(f.code).label, TYPE_LABEL[f.code] || f.code, f.page + 1,
        f.sheet === null ? "" : f.sheet, f.message, f.fix, isFalse(f) ? "ไม่ใช่ข้อผิด (โปรแกรมแจ้งผิด)" : isDone(f) ? "แก้แล้ว" : ""]);
    }
    return rows;
  }

  $("dlCsv").addEventListener("click", () => {
    const csv = csvRows().map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    download("﻿" + csv, `${baseName()}_report.csv`, "text/csv;charset=utf-8"); // BOM: Excel reads Thai correctly
  });

  async function annotatedPdf() {
    const { PDFDocument, StandardFonts, rgb, degrees, PDFHexString } = PDFLib;
    const doc = await PDFDocument.load(state.bytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const colors = { error: [0.86, 0.1, 0.1], warning: [0.95, 0.55, 0] };
    for (const f of state.report.findings) {
      const c = colors[f.severity] || colors.error;
      f.marks.forEach((m, k) => {
        const page = doc.getPage(m.page);
        const inv = invert(state.report.viewports[m.page]);
        const [x0, y0, x1, y1] = m.bbox;
        const pts = [[x0 - 1.5, y0 - 1.5], [x1 + 1.5, y0 - 1.5], [x1 + 1.5, y1 + 1.5], [x0 - 1.5, y1 + 1.5]].map((p) => apply(inv, p));
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const rx0 = Math.min(...xs), ry0 = Math.min(...ys), rx1 = Math.max(...xs), ry1 = Math.max(...ys);
        page.drawRectangle({ x: rx0, y: ry0, width: rx1 - rx0, height: ry1 - ry0, borderColor: rgb(...c), borderWidth: 1.2 });
        // number label right of the box (labels sit left of their symbols, so this side is
        // usually free), drawn upright on the rotated sheet
        const lp = apply(inv, [x1 + 2.5, (y0 + y1) / 2 + 2]);
        page.drawText(`#${f.n}`, { x: lp[0], y: lp[1], size: 5.5, font, color: rgb(...c), rotate: degrees(page.getRotation().angle) });
        if (k === 0) {
          const annot = doc.context.obj({
            Type: "Annot", Subtype: "Square", Rect: [rx0, ry0, rx1, ry1], C: c, F: 4, Border: [0, 0, 0],
            T: PDFHexString.fromText(`#${f.n} ${f.code}`),
            Contents: PDFHexString.fromText(`${f.message}\nแก้ไข: ${f.fix}`),
          });
          page.node.addAnnot(doc.context.register(annot));
        }
      });
    }
    return doc.save();
  }

  function invert(m) {
    const [a, b, c, d, e, f] = m;
    const det = a * d - b * c;
    return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
  }
  const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

  async function busy(btn, fn) {
    btn.disabled = true;
    try { await fn(); } catch (e) { console.error(e); toast(`ไม่สำเร็จ: ${e && e.message ? e.message : e}`); } finally { btn.disabled = false; }
  }

  $("dlPdf").addEventListener("click", () => busy($("dlPdf"), async () => {
    download(await annotatedPdf(), `${baseName()}_checked.pdf`, "application/pdf");
  }));

  // Apps Script only: save to the user's Google Drive / Sheets
  function gs(fn, ...args) {
    return new Promise((resolve, reject) => google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)[fn](...args));
  }

  $("toSheet").addEventListener("click", () => busy($("toSheet"), async () => {
    const url = await gs("saveReportToSheet", `${baseName()} - ผลตรวจ Schematic`, csvRows());
    toast(`บันทึกแล้ว: <a href="${url}" target="_blank" rel="noopener">เปิด Google Sheets</a>`, true);
  }));

  $("toDrive").addEventListener("click", () => busy($("toDrive"), async () => {
    const bytes = await annotatedPdf();
    const url = await gs("savePdfToDrive", `${baseName()}_checked.pdf`, toBase64(bytes));
    toast(`บันทึกแล้ว: <a href="${url}" target="_blank" rel="noopener">เปิดไฟล์ใน Google Drive</a>`, true);
  }));

  function toBase64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  let toastTimer = null;
  function toast(html, keep) {
    const t = $("toast");
    t.innerHTML = html;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), keep ? 15000 : 6000);
  }

  // ------------------------------------------------------------------ utils
  function pad(n) { return String(n).padStart(2, "0"); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
})();
