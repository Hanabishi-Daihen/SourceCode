// The regression drawing set: every drawing convention met so far, with known mistakes.
//
// Each block says which real drawing the case came from.  `expected` lists the findings
// the checker must report, and nothing else may be reported.
import { Sheet } from "./synth.mjs";

export function build() {
  const s5 = new Sheet(5), s6 = new Sheet(6), s7 = new Sheet(7), s8 = new Sheet(8), s50 = new Sheet(50);
  const expected = [];
  const expect = (code, ...has) => expected.push({ code, has });
  const zones = []; // [tag, sheet, zone]: where a contact must be located
  const located = (tag, sheet, zone) => zones.push([tag, sheet, zone]);

  // 1. plain relay: one row right, one row a column off (PP1006D -KL2: /09.F8 for a contact in F7)
  s5.coil("K1", "G1", [["13", "14", "/06.C1"], ["23", "24", "/06.C2"]], { label: "FAN START" });
  s6.contact("K1", "C1", "/05.G1", ["13", "14"]);
  s6.contact("K1", "C3", "/05.G1", ["23", "24"]);
  expect("COIL_TABLE_ZONE", "-K1", "23-24", "/06.C2", "แก้ /06.C2 เป็น /06.C3");

  // 2. the contact names the wrong coil position (PP1006D -88F4: /07.G4 for a coil in G3)
  s5.coil("K2", "G2", [["13", "14", "/06.E1"]]);
  s6.contact("K2", "E1", "/05.G3", ["13", "14"]);
  expect("BACKREF_ZONE", "-K2", "/05.G3", "แก้ /05.G3 เป็น /05.G2");

  // 3. latching relay drawn as two boxes, next to another coil (PP1006D -LKL beside -KL7)
  s5.coil("LKL", "G4", [["4", "3", "/06.E3"], ["8", "9", "/06.E4"]], { double: true, label: "FAN SET" });
  s5.coil("K7", "G5", [["5", "9", "/06.E5"]], { fx: 0.62, label: "FAN" });
  s6.contact("LKL", "E3", "/05.G4", ["4", "3"]);
  s6.contact("LKL", "E4", "/05.G4", ["8", "9"]);
  s6.contact("K7", "E5", "/05.G5", ["5", "9"]);

  // 4. two tables so close that a reference is followed by the next table's terminal
  //    ("/06.F3 3" must not become /06.F33)
  s5.coil("K3", "G7", [["1", "2", "/06.F3"], ["3", "4", "/06.F3"]], { fx: 0.15, tableDx: 12 });
  s5.coil("K5", "G7", [["1", "2", "/06.F5"], ["3", "4", "/06.F5"]], { fx: 0.15 + 78 / 107.1, tableDx: -12 });
  s6.contact("K3", "F3", "/05.G7", ["1", "2"]);
  s6.contact("K5", "F5", "/05.G7", ["1", "2"]);

  // 5. the table names the wrong sheet; the contact with those terminals is elsewhere
  //    (PP1006D -88FX1: /06.E5 for contacts on sheet 05; PP1005B -KS1: /14.E4 for /16.E4)
  s5.coil("K8", "G9", [["1", "2", "/07.E6"]]);
  s6.contact("K8", "E6", "/05.G9", ["1", "2"]);
  expect("COIL_TABLE_ZONE", "-K8", "/07.E6", "แก้ /07.E6 เป็น /06.E6");

  // 6. a table row for a sheet that is not in the set
  s5.coil("K9", "G10", [["13", "14", "/33.A1"]], { fx: 0.45 });
  expect("XREF_SHEET_MISSING", "-K9", "SHEET 33");

  // 7. relay drawn as an outline with its number inside and the table above it, next to
  //    a breaker (PP1043A -47 beside -QL1)
  s5.coil("47", "C2", [["11", "14", "/06.A2"], ["21", "22", "/06.A3"]], { inside: true, tableAbove: true, fx: 0.4 });
  s5.breaker("QL1", "C3", [], { fx: 0.35, fy: 0.45 });
  s6.contact("47", "A2", "/05.C2", ["11", "14"]);
  s6.contact("47", "A3", "/05.C2", ["21", "22"]);

  // 8. wires leaving the sheet are not contact references (PP1005B "DC+.2 > /18.A1")
  s5.arrow(1120, 100, "/06.A1");
  s5.arrow(40, 300, "/04.D6", { left: true });
  expect("WIRE_SHEET_MISSING", "/04.D6"); // and there is no sheet 04
  s5.dashed(1090, 60, 1090, 700); // a dashed frame line passing by
  s6.arrow(40, 100, "/05.A10", { left: true });

  // 9. a contact that no row of its coil's table points at, while the table's own row is fine
  s7.coil("K6", "G2", [["13", "14", "/06.C9"]]);
  s6.contact("K6", "C9", "/07.G2", ["13", "14"]);
  s6.contact("K6", "C10", "/07.G2", ["43", "44"], { fx: 0.45 });
  expect("CONTACT_NOT_LISTED", "-K6", "/06.C10");

  // 10. back-references to a sheet that does not exist / a sheet without the device
  s6.contact("KX1", "G8", "/44.B2", ["13", "14"]);
  expect("BACKREF_SHEET_MISSING", "-KX1", "SHEET 44");
  s6.contact("KX2", "G9", "/07.B2", ["13", "14"]);
  expect("BACKREF_NOT_FOUND", "-KX2", "/07.B2");

  // 11. a label written without the dash (PP1005B "51-1" over "/15.E2")
  s7.coil("51-1", "E2", [["14", "11", "/06.A6"]]);
  s6.contact("51-1", "A6", "/07.E2", ["14", "11"], { dash: false });

  // 12. a label written vertically (PP1006D -26WL)
  s7.coil("26WL", "C8", [["24", "21", "/06.A8"]]);
  s6.contact("26WL", "A8", "/07.C8", ["24", "21"], { vertical: true });

  // 13. breaker whose poles reach into the next zone, with an auxiliary contact drawn
  //     sideways and labelled above it, a wire of the next zone close by (QM8 cases)
  s7.breaker("QM8", "E4", [["21", "22", "/08.E4"]], { fx: 0.72 });
  s8.contactSideways("QM8", "E4", "/07.E5", ["22", "21"], { fx: 0.55 });
  { const z = Sheet.zone("E5"); s8.line([z.x0 + 4, z.y0 - 60], [z.x0 + 4, z.y1 + 60]); }
  located("QM8", 8, "E4");

  // 14. equipment list with a symbol per row: the reference points at the symbol
  //     (PP1043A -HL /50.E7); one that points into another row is wrong
  s50.text(500, 62, "DESTINATION", 7);
  s50.text(820, 62, "POSITION IN SCHEMATIC", 7);
  // the row rules are drawn cell by cell, as table grids often are
  for (const y of [90, 300, 440, 575]) for (const [a, b] of [[80, 130], [130, 495], [495, 600], [600, 1110]]) s50.line([a, y], [b, y]);
  // inside a row, a rule over its last line: more than half the sheet wide, but it starts
  // at the name column
  for (const y of [278, 418, 550]) s50.line([495, y], [1110, y]);
  s50.text(505, 425, "-23HL", 7.3);
  s50.text(505, 556, "-HL", 7.3);
  { const [x, y] = Sheet.at("E8"); s50.rect(x - 4, y - 16, x + 4, y + 16).line([x, y - 30], [x, y - 16]).line([x, y + 16], [x, y + 30]); }
  s8.contact("HL", "G6", "/50.E8", ["1", "2"]);
  s8.contact("23HL", "F6", "/50.G8", ["1", "2"]);
  expect("LIST_ZONE", "-23HL", "/50.G8");

  // 14b. the same kind of list recognised without its headings, by the "12/G6" positions
  const s51 = new Sheet(51);
  for (const y of [90, 230, 370, 510]) s51.line([80, y], [1110, y]);
  [["-FL", 215, "08/C6"], ["-CONL", 355, "08/D6"], ["-92L", 495, "08/E6"]].forEach(([name, y, pos]) => {
    s51.text(700, y, name, 7.3);
    s51.text(800, y, "SHEET", 6);
    s51.text(880, y, pos, 6);
  });
  { const [x, y] = Sheet.at("B8"); s51.rect(x - 4, y - 12, x + 4, y + 12); }
  s8.contact("FL", "C6", "/51.B8", ["1", "2"]);
  s8.contact("CONL", "D6", "/51.B8", ["1", "2"]); // B8 is in the row of -FL, not of -CONL
  expect("LIST_ZONE", "-CONL", "/51.B8");

  // 16. the breaker's rating between its name and its reference to the equipment list
  //     (PP1043A: -QL1 / 32A. / /49.B7)
  { const [x, y] = Sheet.at("C3", 0.35, 0.45); s5.text(x, y + 6, "32A.", 5.5, { align: "right" }); s5.text(x, y + 14, "/50.B8", 7, { align: "right" }); }
  s50.text(505, 285, "-QL1", 7.3);
  { const [x, y] = Sheet.at("B8"); s50.rect(x - 12, y - 14, x + 12, y + 14).line([x, y - 30], [x, y - 14]); }

  // 17. a contact table with no device near it is reported as unchecked, not skipped
  s7.tableRow(900, 150, "13", "14", "/06.B5");
  s7.tableRow(900, 158.2, "23", "24", "/06.B6");
  expect("TABLE_NO_COIL", "2 แถว", "/06.B5");

  // 15. a second drawing series in the same file: sheet numbers start again and a name
  //     used there is another device (terminal drawings CD-...-4T next to CD-...-4S)
  const t5 = new Sheet(5, { series: "CD-PPTEST-4T" }), t6 = new Sheet(6, { series: "CD-PPTEST-4T" });
  t5.coil("K1", "G5", [["13", "14", "/06.B2"]]);
  t6.contact("K1", "B2", "/05.G5", ["13", "14"]);

  // ---- a client's title block and lettering (PP0972D, PP0978D) ----
  const client = (n) => new Sheet(n, { titled: false }).clientTitle("CD-PPCLNT-3S", n, "10.11");
  const c40 = client(40), c41 = client(41), c56 = client(56);

  // 18. references count the drawing number (-40, -41), not "THIS SHEET: 10.11"; every
  //     device names its row in the equipment list under its tag, and is still the device
  c40.coil("K1", "E2", [["13", "14", "/41.C2"], ["21", "22", "/41.C4"]]);
  { const [x, y] = Sheet.at("E2"); c40.real(x - 14, y + 8, "/56.B4", 5, { align: "right" }); }
  c41.contact("K1", "C2", "/40.E2", ["13", "14"]);
  c41.contact("K1", "C4", "/40.E2", ["21", "22"]);
  c56.real(320, 60, "APPARATUS", 6).real(320, 70, "DESIGNATION", 6).real(60, 65, "QTY", 6);
  for (const y of [90, 330, 560]) c56.line([50, y], [1100, y]);
  c56.line([310, 300], [1100, 300]);
  c56.real(330, 312, "-K1", 6).real(560, 312, "40/E2", 6).real(330, 540, "-K2", 6).real(560, 540, "41/E6", 6);
  { const [x, y] = Sheet.at("B4"); c56.rect(x - 14, y - 7, x + 14, y + 7).line([x, y - 30], [x, y - 7]).line([x, y + 7], [x, y + 30]); }

  // 19. ... and a device that points into the row of another one
  c41.coil("K2", "E6", [["13", "14", "/40.C7"]]);
  { const [x, y] = Sheet.at("E6"); c41.real(x - 14, y + 8, "/56.B4", 5, { align: "right" }); }
  c40.contact("K2", "C7", "/41.E6", ["13", "14"]);
  expect("LIST_ZONE", "-K2", "/56.B4");

  // 20. a zone corrected by hand: "/40." in stroke text, "C" in a font, "8" in stroke text
  c41.coil("K3", "E8", [["13", "14", ""]]);
  { const row = c41.lastRow; c41.text(row.x + 31, row.y, "/40.", 4.5); c41.real(row.x + 46, row.y, "C", 4.5); c41.text(row.x + 50, row.y, "8", 4.5); }
  c40.contact("K3", "C8", "/41.E8", ["13", "14"]);

  // 21. the switch position "ON" at the height of a contact label is not a terminal number,
  //     nor is a piece of a dashed frame (PP0961B -LK1)
  s8.contact("K21", "B9", "/07.G5", ["9", "8"]);
  { const [x, y] = Sheet.at("B9"); s8.text(x - 95, y + 0.5, "0N", 7.2); }
  s7.coil("K21", "G5", [["9", "8", "/08.B9"]]);

  // 22. the zone in the table holds another contact of the relay; the numbers tell them
  //     apart (PP0978D -QL13: /44.D4 for a contact on sheet 45)
  s7.coil("K22", "B4", [["5", "9", "/08.A2"], ["6", "10", "/08.A2"]]);
  s8.contact("K22", "A2", "/07.B4", ["9", "5"]);
  s8.contact("K22", "A6", "/07.B4", ["10", "6"]);
  expect("COIL_TABLE_ZONE", "-K22", "6-10", "/08.A2", "แก้ /08.A2 เป็น /08.A6");

  // 23. a symbol just across the border from the zone named: a question, not an error
  s7.coil("K23", "B6", [["5", "9", "/08.A8"]]);
  s8.contact("K23", "A9", "/07.B6", ["9", "5"], { fx: 0.13 });
  expect("NEAR_ZONE", "-K23", "/08.A8", "/08.A9");

  // ---- references to the part list by the centre of the symbol's frame (MEA, PP1043A) ----
  const m = (n) => new Sheet(n, { series: "CD-PPMEA-4S" });
  const m20 = m(20), m21 = m(21), m59 = m(59);
  m59.text(500, 62, "DESTINATION", 7); m59.text(820, 62, "POSITION IN SCHEMATIC", 7);
  for (const x of [80, 495, 600, 1050, 1110]) m59.line([x, 80], [x, 680]);
  // six items, each with its symbol over two zones and the names of its devices under it
  // (the positions in the rows: K4 names a wrong zone, Q1 a wrong sheet)
  const AT = { K1: "20/C2", K2: "20/C4", K3: "20/C6", K4: "20/D5", KT1: "20/F6", Q1: "26/F2", "LL1-LL3": "20/F4", K5: "20/F8" };
  expect("LIST_POSITION", "-K4", "20/D5", "แก้ 20/D5 เป็น 20/C8");
  expect("LIST_POSITION", "-Q1", "26/F2", "แก้ 26/F2 เป็น 20/F2");
  const items = [["K1", "K2", "K3"], ["K4"], ["KT1"], ["Q1"], ["LL1-LL3"], ["K5"]].map((names, k) => {
    const top = 80 + 100 * k;
    m59.line([80, top], [1110, top]);
    for (let j = 0; j <= names.length; j++) m59.line([495, top + 96 - 11 * j], [1110, top + 96 - 11 * j]);
    names.forEach((n, j) => { m59.text(505, top + 87 - 11 * j, `-${n}`, 5.6); m59.text(680, top + 87 - 11 * j, AT[n], 5.6); if (n === "K1") m59.text(760, top + 87, "21/C2", 5.6); });
    const y = top + 32;
    m59.rect(690, y - 10, 730, y + 10).dashed(730, y, 890, y).line([850, y - 14], [860, y + 14]).rect(870, y - 12, 890, y + 12);
    return [790, y];
  });
  m59.line([80, 680], [1110, 680]);
  const centre = (k) => { const g = Sheet.zoneAt(...items[k]); return `/59.${g}`; };
  const device = (sheet, tag, z, ref, opts = {}) => {
    sheet.coil(tag, z, opts.rows || [], opts);
    const [x, y] = Sheet.at(z, opts.fx, opts.fy);
    sheet.text(x - 22, y + 7, ref, 5.4, { align: "right" });
  };

  // 24. every relay of a kind names the same place, the middle of the frame, not its row
  device(m20, "K1", "C2", centre(0), { rows: [["13", "14", "/21.C2"]] });
  device(m20, "K2", "C4", centre(0));
  device(m20, "K3", "C6", centre(0));
  device(m20, "K4", "C8", centre(1));
  device(m20, "Q1", "F2", centre(3));
  device(m20, "LL2", "F4", centre(4)); // "-LL1-LL3" share one row
  // 25. a zone that holds only an end of the symbol, and one beside it
  { const [x, y] = items[2]; device(m20, "KT1", "F6", `/59.${Sheet.zoneAt(x + 90, y)}`); }
  expect("LIST_CENTRE", "-KT1", centre(2));
  { const [x, y] = items[5]; device(m20, "K5", "F8", `/59.${Sheet.zoneAt(x - 250, y)}`); }
  expect("LIST_ZONE", "-K5", centre(5));

  // 26. a name without its dash, known with the dash elsewhere ("KR9" over "/26.E2")
  m21.contact("K1", "C2", "/20.C2", ["13", "14"], { dash: false });

  // 27. a contact table written sideways beside its breaker
  m21.breaker("QL1", "E3", []);
  { const [x, y] = Sheet.at("E3"); m21.text(x + 52, y + 40, "21", 3.4, { rot: 1 }); m21.text(x + 52, y + 24, "22", 3.4, { rot: 1 }); m21.text(x + 51.5, y + 16, "/20.D9", 4.5, { rot: 1 }); }
  m20.contact("QL1", "D10", "/21.E3", ["21", "22"]);
  expect("COIL_TABLE_ZONE", "-QL1", "/20.D9", "/20.D10");

  // 28. the two coils of a latching relay drawn with single lines
  { const [x, y] = Sheet.at("G5"); const a = x - 40, b = x + 40, t = y - 10, u = y + 10;
    m21.text(a - 5, y - 4.5, "-LK1", 9, { align: "right" }); m21.line([a, t], [a, u], [b, u]).line([b, t], [a, t]).line([b, u], [b, t]).line([x, u], [x, t]);
    m21.tableRow(x - 10, y + 46, "4", "3", "/20.D5"); }
  m20.contact("LK1", "D5", "/21.G5", ["4", "3"]);

  // 29. wires from sheet to sheet: one pair right, one arrow names the wrong zone of the
  //     other end, one ends on a sheet with no arrow back (PP1043A "P2 > /24.D10")
  m20.arrow(1100, 400, "/21.F1", { name: "P1" });
  m21.arrow(70, 520, "/20.E10", { name: "P1", left: true });
  m20.arrow(1100, 640, "/21.C1", { name: "N1" });
  m21.arrow(70, 640, "/20.G10", { name: "N1", left: true });
  expect("WIRE_ZONE", "N1", "/21.C1", "แก้ /21.C1 เป็น /21.G1");

  return { sheets: [m20, m21, m59, t5, t6, s5, s6, s7, s8, s50, s51, c40, c41, c56], expected, zones };
}
