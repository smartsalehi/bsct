/* ============================================================
   xlsx.js — ساخت و خواندن فایل اکسل (XLSX) بدون هیچ کتابخانهٔ بیرونی
   ------------------------------------------------------------
   چرا خودمان؟ این سایت کاملاً آفلاین و بدون build اجرا می‌شود؛
   نمی‌توان SheetJS را از CDN آورد. پس ZIP و OOXML را خودمان
   می‌سازیم و می‌خوانیم. فشرده‌سازی با CompressionStream مرورگر
   انجام می‌شود (Chrome 80+, Firefox 113+, Safari 16.4+).
   اگر مرورگر پشتیبانی نکند، فایل بدون فشرده‌سازی (stored) ساخته
   می‌شود و همچنان معتبر است — فقط حجمش بیشتر است.

   خواندن فایل هم به همین API وابسته نیست: همهٔ فایل‌های واقعی اکسل
   با deflate فشرده شده‌اند، پس یک بازکنندهٔ deflate خالص جاوااسکریپت
   (RFC 1951) هم درون همین فایل هست. بنابراین درون‌بری حتی در
   مرورگرهای قدیمی‌تر هم کار می‌کند.

   API:
     XLSX.build(sheets)   → Promise<Uint8Array>
     XLSX.parse(bytes)    → Promise<{ sheets: [{ name, rows }] }>
     XLSX.saveAs(bytes, filename)
     XLSX.readFile(file)  → Promise<{ sheets }>

   ساختار sheets برای build:
     [{ name, cols: [{ w }], rows: [[cell, ...], ...] }]
     cell: string | number | null  (null = خانهٔ خالی)
   ============================================================ */
const XLSX = (function () {
  "use strict";

  /* ---------- CRC-32 (لازمهٔ هر عضو ZIP) ---------- */
  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");

  function utf8(str) {
    return encoder.encode(str);
  }

  /* ---------- فشرده‌سازی / بازکردن (اختیاری) ---------- */
  function canDeflate() {
    return (
      typeof CompressionStream === "function" &&
      typeof DecompressionStream === "function" &&
      typeof Response === "function" &&
      typeof Blob === "function"
    );
  }

  async function deflateRaw(bytes) {
    if (!canDeflate()) return null;
    try {
      const cs = new CompressionStream("deflate-raw");
      const stream = new Blob([bytes]).stream().pipeThrough(cs);
      const out = await new Response(stream).arrayBuffer();
      return new Uint8Array(out);
    } catch (e) {
      return null;
    }
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "function" && typeof Response === "function" && typeof Blob === "function") {
      try {
        const ds = new DecompressionStream("deflate-raw");
        const stream = new Blob([bytes]).stream().pipeThrough(ds);
        const out = await new Response(stream).arrayBuffer();
        return new Uint8Array(out);
      } catch (e) {
        /* در صورت شکست، با پیاده‌سازی داخلی ادامه می‌دهیم */
      }
    }
    return inflateRawJS(bytes);
  }

  /* ---------- بازکردن deflate با جاوااسکریپت خالص ----------
     مرورگرهایی که DecompressionStream ندارند (مثلاً Safari پیش از ۱۶٫۴)
     باید بتوانند فایل‌های واقعی اکسل را بخوانند؛ این پیاده‌سازی بر پایهٔ
     RFC 1951 نوشته شده و به هیچ API مرورگری وابسته نیست. */
  function inflateRawJS(src) {
    const MAXBITS = 15;
    const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

    let pos = 0;
    let bitBuf = 0;
    let bitCnt = 0;

    function bits(n) {
      let v = 0;
      for (let i = 0; i < n; i++) {
        if (bitCnt === 0) {
          if (pos >= src.length) throw new Error("دادهٔ فشرده ناقص است");
          bitBuf = src[pos++];
          bitCnt = 8;
        }
        v |= (bitBuf & 1) << i;
        bitBuf >>= 1;
        bitCnt--;
      }
      return v;
    }

    let out = new Uint8Array(Math.max(4096, src.length * 5));
    let outLen = 0;

    function ensure(n) {
      if (outLen + n <= out.length) return;
      let cap = out.length;
      while (cap < outLen + n) cap *= 2;
      const nb = new Uint8Array(cap);
      nb.set(out.subarray(0, outLen));
      out = nb;
    }

    // ساخت جدول هافمن (الگوریتم puff)
    function build(lengths, n) {
      const count = new Array(MAXBITS + 1).fill(0);
      for (let i = 0; i < n; i++) count[lengths[i]]++;
      count[0] = 0;

      let left = 1;
      for (let len = 1; len <= MAXBITS; len++) {
        left = (left << 1) - count[len];
        if (left < 0) throw new Error("کد هافمن نامعتبر است");
      }

      const offs = new Array(MAXBITS + 2).fill(0);
      for (let len = 1; len < MAXBITS; len++) offs[len + 1] = offs[len] + count[len];

      const symbol = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        if (lengths[i]) symbol[offs[lengths[i]]++] = i;
      }
      return { count, symbol };
    }

    function decode(h) {
      let code = 0;
      let first = 0;
      let index = 0;
      for (let len = 1; len <= MAXBITS; len++) {
        code |= bits(1);
        const count = h.count[len];
        if (code - count < first) return h.symbol[index + (code - first)];
        index += count;
        first = (first + count) << 1;
        code <<= 1;
      }
      throw new Error("کد هافمن نامعتبر است");
    }

    function inflateBlock(litH, distH) {
      for (;;) {
        const sym = decode(litH);
        if (sym < 256) {
          ensure(1);
          out[outLen++] = sym;
        } else if (sym === 256) {
          return;
        } else {
          const li = sym - 257;
          if (li >= 29) throw new Error("کد طول نامعتبر است");
          const len = LBASE[li] + bits(LEXT[li]);
          const dsym = decode(distH);
          if (dsym >= 30) throw new Error("کد فاصله نامعتبر است");
          const dist = DBASE[dsym] + bits(DEXT[dsym]);
          if (dist > outLen) throw new Error("فاصلهٔ نامعتبر در دادهٔ فشرده");
          ensure(len);
          let from = outLen - dist;
          for (let i = 0; i < len; i++) out[outLen++] = out[from++];
        }
      }
    }

    // جدول‌های ثابت (بلوک نوع ۱)
    const fixedLit = new Array(288);
    for (let i = 0; i < 144; i++) fixedLit[i] = 8;
    for (let i = 144; i < 256; i++) fixedLit[i] = 9;
    for (let i = 256; i < 280; i++) fixedLit[i] = 7;
    for (let i = 280; i < 288; i++) fixedLit[i] = 8;
    const fixedDist = new Array(32).fill(5);

    let last = 0;
    do {
      last = bits(1);
      const type = bits(2);

      if (type === 0) {
        // بلوک بدون فشرده‌سازی: رفتن به مرز بایت
        bitBuf = 0;
        bitCnt = 0;
        if (pos + 4 > src.length) throw new Error("دادهٔ فشرده ناقص است");
        const len = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        if (pos + len > src.length) throw new Error("دادهٔ فشرده ناقص است");
        ensure(len);
        out.set(src.subarray(pos, pos + len), outLen);
        outLen += len;
        pos += len;
      } else if (type === 1) {
        inflateBlock(build(fixedLit, 288), build(fixedDist, 32));
      } else if (type === 2) {
        const hlit = bits(5) + 257;
        const hdist = bits(5) + 1;
        const hclen = bits(4) + 4;

        const clens = new Array(19).fill(0);
        for (let i = 0; i < hclen; i++) clens[ORDER[i]] = bits(3);
        const clh = build(clens, 19);

        const all = [];
        while (all.length < hlit + hdist) {
          const sym = decode(clh);
          if (sym < 16) {
            all.push(sym);
          } else if (sym === 16) {
            if (!all.length) throw new Error("کد هافمن نامعتبر است");
            const prev = all[all.length - 1];
            const rep = 3 + bits(2);
            for (let i = 0; i < rep; i++) all.push(prev);
          } else if (sym === 17) {
            const rep = 3 + bits(3);
            for (let i = 0; i < rep; i++) all.push(0);
          } else {
            const rep = 11 + bits(7);
            for (let i = 0; i < rep; i++) all.push(0);
          }
        }

        inflateBlock(build(all.slice(0, hlit), hlit), build(all.slice(hlit, hlit + hdist), hdist));
      } else {
        throw new Error("نوع بلوک فشرده‌سازی نامعتبر است");
      }
    } while (!last);

    return out.subarray(0, outLen);
  }

  /* ---------- نوشتن ZIP ---------- */
  // files: [{ name, data: Uint8Array }]
  async function zipWrite(files) {
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const f of files) {
      const nameBytes = utf8(f.name);
      const crc = crc32(f.data);
      let body = f.data;
      let method = 0;

      const comp = await deflateRaw(f.data);
      if (comp && comp.length < f.data.length) {
        body = comp;
        method = 8;
      }

      // سرصفحهٔ محلی
      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true); // نسخهٔ لازم
      lv.setUint16(6, 0x0800, true); // نام فایل UTF-8
      lv.setUint16(8, method, true);
      lv.setUint16(10, 0, true); // ساعت
      lv.setUint16(12, 0x21, true); // تاریخ ۱۹۸۰-۰۱-۰۱
      lv.setUint32(14, crc, true);
      lv.setUint32(18, body.length, true);
      lv.setUint32(22, f.data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      locals.push(lh, body);

      // فهرست مرکزی
      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true); // ساخته‌شده با
      cv.setUint16(6, 20, true); // نسخهٔ لازم
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, method, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, body.length, true);
      cv.setUint32(24, f.data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true); // extra
      cv.setUint16(32, 0, true); // comment
      cv.setUint16(34, 0, true); // disk
      cv.setUint16(36, 0, true); // internal attrs
      cv.setUint32(38, 0, true); // external attrs
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centrals.push(ch);

      offset += lh.length + body.length;
    }

    let centralSize = 0;
    for (const c of centrals) centralSize += c.length;

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    let total = offset + centralSize + eocd.length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of locals) { out.set(p, pos); pos += p.length; }
    for (const c of centrals) { out.set(c, pos); pos += c.length; }
    out.set(eocd, pos);
    return out;
  }

  /* ---------- خواندن ZIP ---------- */
  function u16(dv, at) { return dv.getUint16(at, true); }
  function u32(dv, at) { return dv.getUint32(at, true); }

  async function zipRead(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const len = bytes.byteLength;

    // یافتن EOCD از انتها
    let eocd = -1;
    const stop = Math.max(0, len - 22 - 65535);
    for (let i = len - 22; i >= stop; i--) {
      if (u32(dv, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("فایل اکسل معتبر نیست (سرصفحهٔ ZIP یافت نشد)");

    const count = u16(dv, eocd + 10);
    let ptr = u32(dv, eocd + 16);

    const entries = {};
    for (let i = 0; i < count; i++) {
      if (u32(dv, ptr) !== 0x02014b50) break;
      const method = u16(dv, ptr + 10);
      const compSize = u32(dv, ptr + 20);
      const nameLen = u16(dv, ptr + 28);
      const extraLen = u16(dv, ptr + 30);
      const cmtLen = u16(dv, ptr + 32);
      const localOff = u32(dv, ptr + 42);
      const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));

      // سرصفحهٔ محلی برای یافتن آغاز داده
      const lNameLen = u16(dv, localOff + 26);
      const lExtraLen = u16(dv, localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const raw = bytes.subarray(dataStart, dataStart + compSize);

      entries[name] = { method, raw };
      ptr += 46 + nameLen + extraLen + cmtLen;
    }

    return entries;
  }

  async function entryText(entries, name) {
    const e = entries[name];
    if (!e) return null;
    if (e.method === 0) return decoder.decode(e.raw);
    if (e.method === 8) return decoder.decode(await inflateRaw(e.raw));
    throw new Error("روش فشرده‌سازی پشتیبانی نمی‌شود: " + e.method);
  }

  /* ---------- XML ---------- */
  function esc(s) {
    let out = String(s);
    // کاراکترهای غیرمجاز در XML 1.0
    out = out.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
    return out
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function colName(i) {
    // 0 → A ، 25 → Z ، 26 → AA
    let n = i + 1;
    let s = "";
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const NS_PKG = "http://schemas.openxmlformats.org/package/2006/relationships";

  /* ---------- ساخت XLSX ---------- */
  async function build(sheets) {
    if (!sheets || !sheets.length) throw new Error("دست‌کم یک شیت لازم است");

    // جدول رشته‌های مشترک — متن تکراری یک بار ذخیره می‌شود
    const shared = [];
    const sharedIndex = new Map();

    function shareIdx(str) {
      if (sharedIndex.has(str)) return sharedIndex.get(str);
      const i = shared.length;
      shared.push(str);
      sharedIndex.set(str, i);
      return i;
    }

    const sheetXmls = [];

    sheets.forEach((sheet, si) => {
      const rows = sheet.rows || [];
      const cols = sheet.cols || [];
      const body = [];

      rows.forEach((row, ri) => {
        if (!row) return;
        const cells = [];
        for (let ci = 0; ci < row.length; ci++) {
          const v = row[ci];
          if (v === null || v === undefined || v === "") continue;
          const ref = colName(ci) + (ri + 1);
          const style = ri === 0 ? 1 : 2; // سرصفحه یا بدنه
          if (typeof v === "number" && isFinite(v)) {
            cells.push('<c r="' + ref + '" s="' + style + '"><v>' + v + "</v></c>");
          } else {
            const idx = shareIdx(String(v));
            cells.push('<c r="' + ref + '" s="' + style + '" t="s"><v>' + idx + "</v></c>");
          }
        }
        if (!cells.length) return;
        const ht = ri === 0 ? ' ht="34" customHeight="1"' : "";
        body.push('<row r="' + (ri + 1) + '"' + ht + ">" + cells.join("") + "</row>");
      });

      const maxCol = cols.length || 1;
      const maxRow = rows.length || 1;
      const dim = "A1:" + colName(maxCol - 1) + maxRow;

      let colXml = "";
      if (cols.length) {
        colXml =
          "<cols>" +
          cols
            .map(
              (c, i) =>
                '<col min="' + (i + 1) + '" max="' + (i + 1) +
                '" width="' + (c.w || 12) + '" customWidth="1"/>'
            )
            .join("") +
          "</cols>";
      }

      const tab = si === 0 ? ' tabSelected="1"' : "";
      const pane =
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
        '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>';

      sheetXmls.push(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="' + NS_MAIN + '">' +
        "<dimension ref=\"" + dim + "\"/>" +
        '<sheetViews><sheetView rightToLeft="1"' + tab + ' workbookViewId="0">' +
        pane + "</sheetView></sheetViews>" +
        '<sheetFormatPr defaultRowHeight="16"/>' +
        colXml +
        "<sheetData>" + body.join("") + "</sheetData>" +
        '<autoFilter ref="' + dim + '"/>' +
        "</worksheet>"
      );
    });

    const files = [];

    files.push({
      name: "[Content_Types].xml",
      data: utf8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        sheets
          .map(
            (_, i) =>
              '<Override PartName="/xl/worksheets/sheet' + (i + 1) +
              '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
          )
          .join("") +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
        "</Types>"
      ),
    });

    files.push({
      name: "_rels/.rels",
      data: utf8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="' + NS_PKG + '">' +
        '<Relationship Id="rId1" Type="' + NS_REL + '/officeDocument" Target="xl/workbook.xml"/>' +
        "</Relationships>"
      ),
    });

    files.push({
      name: "xl/workbook.xml",
      data: utf8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="' + NS_MAIN + '" xmlns:r="' + NS_REL + '">' +
        "<sheets>" +
        sheets
          .map(
            (s, i) =>
              '<sheet name="' + esc(safeSheetName(s.name, i)) + '" sheetId="' + (i + 1) +
              '" r:id="rId' + (i + 1) + '"/>'
          )
          .join("") +
        "</sheets></workbook>"
      ),
    });

    files.push({
      name: "xl/_rels/workbook.xml.rels",
      data: utf8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="' + NS_PKG + '">' +
        sheets
          .map(
            (_, i) =>
              '<Relationship Id="rId' + (i + 1) + '" Type="' + NS_REL +
              '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'
          )
          .join("") +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + NS_REL +
        '/styles" Target="styles.xml"/>' +
        '<Relationship Id="rId' + (sheets.length + 2) + '" Type="' + NS_REL +
        '/sharedStrings" Target="sharedStrings.xml"/>' +
        "</Relationships>"
      ),
    });

    files.push({
      name: "xl/styles.xml",
      data: utf8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="' + NS_MAIN + '">' +
        '<fonts count="2">' +
        '<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>' +
        "</fonts>" +
        '<fills count="3">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/><bgColor indexed="64"/></patternFill></fill>' +
        "</fills>" +
        '<borders count="2">' +
        "<border><left/><right/><top/><bottom/><diagonal/></border>" +
        '<border><left style="thin"><color rgb="FFD5E2E0"/></left>' +
        '<right style="thin"><color rgb="FFD5E2E0"/></right>' +
        '<top style="thin"><color rgb="FFD5E2E0"/></top>' +
        '<bottom style="thin"><color rgb="FFD5E2E0"/></bottom><diagonal/></border>' +
        "</borders>" +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="3">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        // ۱: سرصفحه — پررنگ، پس‌زمینهٔ سبز، وسط‌چین، راست‌به‌چپ
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">' +
        '<alignment horizontal="center" vertical="center" readingOrder="2" wrapText="1"/></xf>' +
        // ۲: بدنه — کادر، راست‌به‌چپ، متن شکسته
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1">' +
        '<alignment horizontal="right" vertical="top" readingOrder="2" wrapText="1"/></xf>' +
        "</cellXfs>" +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        "</styleSheet>"
      ),
    });

    files.push({
      name: "xl/sharedStrings.xml",
      data: utf8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<sst xmlns="' + NS_MAIN + '" count="' + shared.length +
        '" uniqueCount="' + shared.length + '">' +
        shared.map((s) => "<si><t xml:space=\"preserve\">" + esc(s) + "</t></si>").join("") +
        "</sst>"
      ),
    });

    sheetXmls.forEach((xml, i) => {
      files.push({ name: "xl/worksheets/sheet" + (i + 1) + ".xml", data: utf8(xml) });
    });

    return zipWrite(files);
  }

  /* نام شیت در اکسل محدودیت دارد: حداکثر ۳۱ نویسه و بدون : \ / ? * [ ] */
  function safeSheetName(name, i) {
    let s = String(name || "Sheet" + (i + 1));
    s = s.replace(/[:\\\/\?\*\[\]]/g, " ");
    s = s.replace(/\s+/g, " ").trim();
    if (s.length > 31) s = s.slice(0, 31);
    return s || "Sheet" + (i + 1);
  }

  /* ---------- خواندن XLSX ---------- */
  function parseXml(text) {
    if (typeof DOMParser === "undefined") {
      throw new Error("DOMParser در این محیط موجود نیست");
    }
    const doc = new DOMParser().parseFromString(text, "application/xml");
    const err = doc.querySelector("parsererror");
    if (err) throw new Error("XML معتبر نیست: " + err.textContent.slice(0, 120));
    return doc;
  }

  function tags(node, name) {
    return Array.prototype.slice.call(node.getElementsByTagName(name));
  }

  /** متن کامل یک <si> یا <is> — ممکن است چند <t> در <r> داشته باشد */
  function richText(node) {
    const parts = tags(node, "t");
    if (!parts.length) return "";
    return parts.map((t) => t.textContent || "").join("");
  }

  function refToCol(ref) {
    // "AB12" → 27 (صفر-پایه)
    let n = 0;
    for (let i = 0; i < ref.length; i++) {
      const c = ref.charCodeAt(i);
      if (c < 65 || c > 90) break;
      n = n * 26 + (c - 64);
    }
    return n - 1;
  }

  function refToRow(ref) {
    const m = /(\d+)$/.exec(ref);
    return m ? parseInt(m[1], 10) - 1 : 0;
  }

  async function parse(bytes) {
    const entries = await zipRead(bytes);

    const wbXml = await entryText(entries, "xl/workbook.xml");
    if (!wbXml) throw new Error("این فایل اکسل نیست یا شیت ندارد");

    const relsXml = await entryText(entries, "xl/_rels/workbook.xml.rels");
    const relMap = {};
    if (relsXml) {
      const rdoc = parseXml(relsXml);
      tags(rdoc, "Relationship").forEach((r) => {
        relMap[r.getAttribute("Id")] = r.getAttribute("Target");
      });
    }

    // رشته‌های مشترک
    let sharedStrings = [];
    const sstXml =
      (await entryText(entries, "xl/sharedStrings.xml")) ||
      (await entryText(entries, "xl/SharedStrings.xml"));
    if (sstXml) {
      const sdoc = parseXml(sstXml);
      sharedStrings = tags(sdoc, "si").map(richText);
    }

    const wbDoc = parseXml(wbXml);
    const sheetEls = tags(wbDoc, "sheet");

    const out = [];

    for (const sEl of sheetEls) {
      const name = sEl.getAttribute("name") || "Sheet";
      const rid =
        sEl.getAttribute("r:id") ||
        sEl.getAttributeNS(NS_REL, "id") ||
        sEl.getAttribute("id");

      let target = relMap[rid];
      if (!target) continue;
      target = target.replace(/^\/?xl\//, "").replace(/^\.\//, "");
      const path = "xl/" + target;

      let sheetXml = await entryText(entries, path);
      if (!sheetXml) {
        // بعضی فایل‌ها مسیر را جور دیگری می‌نویسند
        const alt = Object.keys(entries).find(
          (k) => k.toLowerCase().replace(/^xl\//, "") === target.toLowerCase()
        );
        if (alt) sheetXml = await entryText(entries, alt);
      }
      if (!sheetXml) continue;

      const sdoc = parseXml(sheetXml);
      const rows = [];

      tags(sdoc, "row").forEach((rEl) => {
        const rIdx = parseInt(rEl.getAttribute("r") || rows.length + 1, 10) - 1;
        const row = [];
        tags(rEl, "c").forEach((cEl) => {
          const ref = cEl.getAttribute("r");
          const ci = ref ? refToCol(ref) : row.length;
          const t = cEl.getAttribute("t") || "n";
          let val = null;

          if (t === "s") {
            const vEl = cEl.getElementsByTagName("v")[0];
            const idx = vEl ? parseInt(vEl.textContent, 10) : NaN;
            val = isNaN(idx) ? "" : sharedStrings[idx] || "";
          } else if (t === "inlineStr") {
            const isEl = cEl.getElementsByTagName("is")[0];
            val = isEl ? richText(isEl) : "";
          } else if (t === "str") {
            const vEl = cEl.getElementsByTagName("v")[0];
            val = vEl ? vEl.textContent || "" : "";
          } else if (t === "b") {
            const vEl = cEl.getElementsByTagName("v")[0];
            val = vEl && vEl.textContent === "1";
          } else {
            const vEl = cEl.getElementsByTagName("v")[0];
            if (!vEl) val = "";
            else {
              const num = Number(vEl.textContent);
              val = isNaN(num) ? vEl.textContent || "" : num;
            }
          }

          row[ci] = val;
        });
        rows[rIdx] = row;
      });

      // سطرهای خالی میان‌داده را حذف نکنیم ولی آرایه را فشرده می‌کنیم
      const compact = [];
      for (let i = 0; i < rows.length; i++) compact.push(rows[i] || []);

      out.push({ name, rows: compact });
    }

    return { sheets: out };
  }

  /* ---------- کمکی‌های مرورگر ---------- */
  function saveAs(bytes, filename) {
    const blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 0);
  }

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = async () => {
        try {
          resolve(await parse(new Uint8Array(fr.result)));
        } catch (e) {
          reject(e);
        }
      };
      fr.onerror = () => reject(new Error("خواندن فایل ممکن نشد"));
      fr.readAsArrayBuffer(file);
    });
  }

  return { build, parse, saveAs, readFile };
})();
