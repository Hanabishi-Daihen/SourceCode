# Schematic Checker บน Google Apps Script

เวอร์ชันนี้ **ไม่ต้องมี server และไม่ต้องมี Google Cloud billing**
การอ่านแบบและการตรวจทั้งหมดทำใน browser ของผู้ใช้ (pdf.js + โค้ดตรวจที่เป็น JavaScript)
Apps Script ทำหน้าที่แค่ส่งหน้าเว็บ และบันทึกผลลง Google Sheets / Google Drive ของผู้ใช้เมื่อกดปุ่ม

ไฟล์ PDF ไม่ถูกส่งออกไปที่ใด ยกเว้นตอนกด "บันทึก PDF ลง Google Drive"

ทุกอย่างมาจากโปรเจค Apps Script เพียงที่เดียว ไลบรารีอ่าน PDF (pdf.js) และสร้าง PDF (pdf-lib)
ถูกรวมไว้ในโปรเจคแล้ว หน้าเว็บจึงไม่ดึงไฟล์จากเว็บไซต์อื่นเลย (ไม่ใช้ CDN และไม่ใช้ Google Fonts)

## ไฟล์ที่ต้องใช้

ไฟล์ที่พร้อมใช้อยู่ใน `dist/apps-script/`:

| ไฟล์ | หน้าที่ |
|---|---|
| `appsscript.json` | การตั้งค่าโปรเจค (manifest) |
| `Code.gs` | ฝั่ง server: ส่งหน้าเว็บ, บันทึกลง Sheets/Drive |
| `Index.html` | โครงหน้าเว็บ |
| `Styles.html` | หน้าตา (CSS) |
| `Core.html` | ตัวอ่านตัวอักษร SHX และตัวตรวจ |
| `Glyphs.html` | คลังรูปทรงตัวอักษร |
| `Ui.html` | การทำงานของหน้าเว็บ |
| `PdfJs1.html`, `PdfJs2.html` | ไลบรารี pdf.js สำหรับอ่าน PDF |
| `PdfWorker1.html` – `PdfWorker4.html` | ส่วนทำงานเบื้องหลังของ pdf.js |
| `PdfLib1.html`, `PdfLib2.html` | ไลบรารี pdf-lib สำหรับสร้าง PDF ที่ทำ highlight |

ไฟล์ไลบรารีเก็บเป็นข้อความเข้ารหัส (base64) บรรทัดละ 100 ตัวอักษร เพื่อให้วางใน editor ของ Apps Script ได้ครบ
และแบ่งไฟล์ไม่ให้ใหญ่เกิน 400 KB ถ้าไฟล์ใดวางไม่ครบ หน้าเว็บจะแจ้งชื่อไฟล์ที่ต้องวางใหม่

`dist/standalone.html` คือหน้าเดียวกันรวมเป็นไฟล์เดียว เปิดใน Chrome/Edge ได้เลยโดยไม่ต้องใช้ Apps Script
(ปุ่มบันทึกลง Google Sheets/Drive จะไม่แสดงในโหมดนี้)

## วิธีติดตั้งบน Apps Script (ผ่านหน้าเว็บ ไม่ต้องติดตั้งโปรแกรม)

1. เข้า https://script.google.com แล้วกด **New project** ตั้งชื่อเช่น `Schematic Checker`
2. ไปที่ **Project Settings** (รูปเฟือง) แล้วติ๊ก **Show "appsscript.json" manifest file in editor**
3. กลับมาที่ **Editor** แล้ว
   - เปิด `appsscript.json` แทนที่เนื้อหาด้วยไฟล์ `dist/apps-script/appsscript.json`
   - เปิด `Code.gs` แทนที่เนื้อหาด้วยไฟล์ `dist/apps-script/Code.gs`
   - กด **+** → **HTML** สร้างไฟล์ชื่อ `Index`, `Styles`, `Core`, `Glyphs`, `Ui`, `PdfJs1`, `PdfJs2`,
     `PdfWorker1`, `PdfWorker2`, `PdfWorker3`, `PdfWorker4`, `PdfLib1`, `PdfLib2`
     (พิมพ์ชื่อโดยไม่ต้องมี `.html` และต้องสะกดตรงตัวพิมพ์ใหญ่-เล็ก)
     แล้ววางเนื้อหาจากไฟล์ชื่อเดียวกันใน `dist/apps-script/` (รวม 13 ไฟล์ HTML)
     ไฟล์ไลบรารีมีขนาดไม่เกิน 400 KB การวางอาจใช้เวลาไม่กี่วินาที
4. กด **Save** (Ctrl+S)
5. กด **Deploy** → **New deployment** → เลือกประเภท **Web app**
   - **Execute as:** `User accessing the web app` (ผลจะถูกบันทึกลง Drive ของแต่ละคน)
   - **Who has access:** `Anyone with Google account` หรือ `Anyone within <ชื่อองค์กร>`
6. กด **Deploy** แล้วอนุญาตสิทธิ์ (Authorize access) จะได้ลิงก์ Web app (`https://script.google.com/macros/s/.../exec`)
   ส่งลิงก์นี้ให้ทีมใช้ได้เลย

ครั้งแรกที่ผู้ใช้แต่ละคนเปิด จะมีหน้าขออนุญาตใช้ Google Drive และ Google Sheets (ใช้เฉพาะตอนกดบันทึก)

### อัปเดตเวอร์ชัน

แก้ไฟล์แล้วไปที่ **Deploy** → **Manage deployments** → แก้ไข (รูปดินสอ) → **Version: New version** → **Deploy**
ลิงก์เดิมยังใช้ได้

ลิงก์ที่ลงท้ายด้วย `/exec` จะแสดงเวอร์ชันที่ Deploy ไว้ล่าสุด ถ้าเพียงแค่กด Save แต่ไม่ได้ Deploy เป็น New version
ลิงก์นี้จะยังเป็นโค้ดเดิม ถ้าต้องการลองโค้ดที่เพิ่ง Save ให้ใช้ **Deploy** → **Test deployments**
ซึ่งจะได้ลิงก์ที่ลงท้ายด้วย `/dev`

### ตรวจว่ากำลังใช้รุ่นไหน

ใต้ชื่อหน้าเว็บจะมีคำว่า "รุ่น xxxxxxxx" ซึ่งต้องตรงกับบรรทัด `const VERSION = "xxxxxxxx"` ใน `Ui.html` (ค้นด้วย Ctrl+F)
ถ้ามีไฟล์ใดในโปรเจกต์ยังเป็นรุ่นเก่า หน้าเว็บจะบอกชื่อไฟล์นั้นให้คัดลอกมาวางใหม่
ถ้าหน้าเว็บไม่มีคำว่า "รุ่น" เลย แปลว่าเบราว์เซอร์ยังได้ `Ui.html` / `Index.html` ชุดเก่า
ให้ตรวจไฟล์ทั้งสอง Deploy เป็น New version แล้วเปิดหน้าใหม่ด้วย Ctrl+F5 หรือหน้าต่างไม่ระบุตัวตน (Incognito)

## วิธีติดตั้งด้วย clasp (สำหรับผู้ที่ใช้ command line)

```bash
npm install -g @google/clasp
clasp login
cd dist/apps-script
clasp create --type webapp --title "Schematic Checker"
clasp push
clasp deploy
```

## การใช้งาน

1. เปิดลิงก์ Web app แล้วลากไฟล์ PDF ชุดแบบมาวาง
2. รอตรวจ (ชุดแบบ 40–70 หน้าใช้เวลาประมาณ 5–15 วินาที ขึ้นกับเครื่อง)
3. ผลตรวจแบ่งเป็นหมวด (แท็บด้านซ้าย): **ตาราง coil** (ตาราง contact ใต้ coil), **contact → coil**
   (ตำแหน่ง coil ที่ contact อ้างถึง และเลขอ้างอิงไปหน้าตารางอุปกรณ์), **ควรดูด้วยตา** และ **BOM**
   รายการจัดกลุ่มตาม SHEET หรือตามประเภทปัญหาได้
   - **ควรดูด้วยตา** คือสิ่งที่โปรแกรมไม่ฟันธง: สัญลักษณ์อยู่ใกล้เส้นแบ่งช่อง, เลขอ้างอิงที่หาเจ้าของไม่พบ
     และแผ่นที่ใช้เลข SHEET คนละชุด (แบบของผู้ผลิต) ซึ่งยังไม่ได้ตรวจ
   - ตำแหน่ง contact นับจากเส้นสายไฟที่ contact ต่ออยู่ ตำแหน่ง coil นับจากกล่อง coil
     (กล่องที่คร่อมเส้นแบ่งช่องใช้ได้ทั้งสองช่อง)
   - เลข SHEET ใช้เลขท้าย DRAWING NO. (เช่น `CD-PPxxxxx-3S-41` คือแผ่น 41) กรอบแบบของลูกค้าที่เขียน `THIS SHEET: 10.11` ใช้ได้
   - การตรวจ BOM ปิดไว้ก่อน (ยังไม่แม่นยำพอ) เปิดได้ที่ช่อง "ตรวจ BOM ด้วย (ทดลอง)" ก่อนเลือกไฟล์
   - หน้าสรุปบอกจำนวนแถวในตารางใต้ coil และจำนวน contact ที่ตรวจแล้วว่าถูกต้อง
   - ถ้าโปรแกรมแจ้งผิด กด **ไม่ใช่ข้อผิด** ที่รายการนั้น สถานะจะไปอยู่ในรายงาน CSV ส่งกลับมาให้ปรับปรุงได้
   - BOM ตรวจทั้ง **ชื่อ** (เช่น `QAM` ต้องมี `-QAM` ใน SHEET ที่ระบุ; `QF1, QF2` → `06,07` แต่ละตัวอยู่ SHEET ใดก็ได้ในรายการ),
     **ช่อง SHEET ที่แบ่งย่อย** (`07 | 05 | 07` ตรวจทีละช่อง) และ **สัญลักษณ์** (รูปในช่อง SCHEMATIC DIAGRAM ต้องตรงกับที่วาดข้างชื่ออุปกรณ์
     ในแบบ ยอมให้ย่อ/ขยาย หมุน หรือกลับด้านได้ ถ้าเหมือนกันไม่ถึง 90% จะขึ้น "เตือน" พร้อมเปอร์เซ็นต์)
   - แผงขั้วต่อ (X1, TB01 ...) ตรวจเฉพาะชื่อและ SHEET เพราะใน BOM เป็นรูปภาพ แต่ในแบบวาดเป็นแถวขั้วต่อ
4. คลิกรายการเพื่อดูจุดบนแบบพร้อมกรอบ highlight หรือคลิกกรอบเส้นประบนแบบเพื่อเลือกรายการนั้น
   แต่ละรายการมีกล่อง **วิธีแก้** และปุ่มไปยังหน้าที่เกี่ยวข้อง
5. ติ๊ก **แก้แล้ว** เมื่อแก้ในแบบเสร็จ (จำไว้ในเบราว์เซอร์สำหรับไฟล์นั้น) ใช้ "ซ่อนที่แก้แล้ว" เพื่อดูเฉพาะที่เหลือ
6. ปุ่ม **ดาวน์โหลด PDF ที่ทำ highlight** อยู่มุมขวาบน ส่วน CSV / Google Sheets / Google Drive อยู่ในเมนู **ส่งออกแบบอื่น**

ปุ่มลัดในหน้าผลตรวจ: `J` / `K` รายการถัดไป / ก่อนหน้า, `Space` ทำเครื่องหมายว่าแก้แล้ว,
ลากบนแบบเพื่อเลื่อน, `Ctrl` + ล้อเมาส์ เพื่อซูม

ต้องใช้ browser รุ่นใหม่ (Chrome, Edge, Firefox, Safari) หน้าเว็บติดต่อเฉพาะ Google
(ตัว Web app และตอนกดบันทึกลง Sheets/Drive) จึงใช้ได้แม้เครือข่ายบริษัทจะบล็อกเว็บภายนอก

## สำหรับนักพัฒนา

โค้ดต้นฉบับอยู่ใน `src/` ส่วน `dist/` สร้างจากคำสั่ง build

```bash
npm install          # pdf.js และ pdf-lib สำหรับทดสอบใน Node
npm run build        # สร้าง dist/apps-script และ dist/standalone.html
npm test             # unit test + ชุดแบบจำลอง (ต้องผ่านก่อน build ทุกครั้ง)
npm run bench        # วัดความเร็วกับแบบจำลองแบบหนาแน่น
npm run test:browser # build แล้วทดสอบทั้งระบบใน Chromium ด้วย PDF จากแบบจำลอง
node test/run-node.mjs drawing.pdf report.json   # ตรวจไฟล์จาก command line
node test/recall.mjs drawing.pdf                 # แก้เลขอ้างอิงให้ผิดทีละจุด แล้ววัดว่าจับได้กี่ %
node test/revisions.mjs old.pdf new.pdf          # จุดที่คนแก้ระหว่างสอง revision ระบบจับได้หรือไม่
```

### ชุดแบบจำลอง (regression drawings)

แบบของลูกค้าไม่ได้เก็บไว้ใน repository การทดสอบจึงใช้แบบที่วาดขึ้นเอง:

- `test/synth.mjs` — วาดแผ่นงาน schematic ทีละเส้นด้วยรูปตัวอักษรที่เก็บมาจากแบบจริง
  (กรอบ + ช่อง zone, title block, coil + ตาราง contact, contact + ตำแหน่งอ้างอิง)
- `test/scenarios.mjs` — หนึ่งกรณีต่อหนึ่งรูปแบบการเขียนแบบที่เคยเจอ พร้อมจุดผิดที่รู้คำตอบ
  โปรแกรมต้องรายงานจุดผิดครบตามนั้นและห้ามรายงานเกิน **เมื่อเจอรูปแบบใหม่หรือแก้ข้อผิดพลาด ให้เพิ่มกรณีที่นี่**
- `test/bench.mjs` — แผ่นงานหนาแน่น (ไม่มีจุดผิด) สำหรับวัดความเร็วและตรวจว่าไม่มีการแจ้งผิด
- `test/make-pdf.mjs` — เขียนทั้งสองชุดเป็น PDF ไว้ที่ `build/` (ใช้ลองกับหน้าเว็บได้)

- `src/core/` — ตัวอ่านและตัวตรวจ (port มาจาก `backend/schcheck/` ที่เป็น Python)
- `src/ui/` — หน้าเว็บ
- `src/gas/` — โค้ดฝั่ง Apps Script
- `build.mjs` รวม pdf.js 3.11.174 และ pdf-lib 1.17.1 จาก `node_modules` เข้าไปในไฟล์ Apps Script
  (ใบอนุญาต: pdf.js — Apache License 2.0, pdf-lib — MIT; ข้อความใบอนุญาตอยู่ในหัวไฟล์ของแต่ละไลบรารี)
- `build-glyphs.mjs` — แปลงคลังตัวอักษร `backend/schcheck/data/glyphs.json` เป็น `build/glyphs.js`
  ถ้าเพิ่มตัวอักษรใหม่ด้วย `backend/tools/topup.py` ให้รัน `npm run build` ใหม่
