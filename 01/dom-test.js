/* آزمون DOM پروژهٔ ۵۰۴ با jsdom — اجرا: node dom-test.js */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

// فایل‌های برنامه در همین پوشه‌اند
const dir = __dirname;
// فایل اکسل موقت جای دیگری ساخته می‌شود تا پوشهٔ پروژه تمیز بماند
const tmpXlsx = path.join(require("os").tmpdir(), "out504-all.xlsx");

let pass = 0, fail = 0;
const failures = [];
function ok(cond, name) {
  if (cond) { pass++; console.log("  \u2713 " + name); }
  else { fail++; failures.push(name); console.log("  \u2717 " + name); }
}

async function boot(theme) {
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const dom = new JSDOM(html, {
    url: "http://localhost/504/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;

  const store = new Map();
  if (theme) store.set("vocab504-theme-v1", theme);
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    },
  });

  window.scrollTo = () => {};
  if (!window.matchMedia) {
    window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  }

  // ذخیرهٔ فایل‌های ساخته‌شده به جای دانلود واقعی
  window.__saved = [];
  window.URL.createObjectURL = () => "blob:mock";
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) window.__saved.push({ name: this.download });
  };

  const dataJs = fs.readFileSync(path.join(dir, "data.js"), "utf8");
  const xlsxJs = fs.readFileSync(path.join(dir, "xlsx.js"), "utf8");
  const appJs = fs.readFileSync(path.join(dir, "app.js"), "utf8");

  // اسکریپت درون‌خطی <head> (ست‌کردن تم پیش از رنگ‌آمیزی) — jsdom با
  // runScripts:"outside-only" آن را اجرا نمی‌کند، پس خودمان اجرا می‌کنیم
  const headScript = (html.match(/<script>([\s\S]*?)<\/script>/) || [])[1];
  if (headScript) window.eval(headScript);

  // در مرورگر هر <script> یک حوزهٔ سراسری مشترک دارد؛ پس داده، اکسل و منطق
  // را در یک eval ترکیب می‌کنیم (evalهای جدا، constها را از هم جدا می‌کنند)
  const expose = `
    window.WORDS = WORDS;
    window.__XLSX = XLSX;
    window.__t = {
      ioHeaderRow, ioStatusOf, ioStatusKey, ioSheetAll, ioSheetMarked, ioSheetSummary,
      ioReadSheet, ioApply, ioParseId, ioNormName, ioNormText, doExport, doImportFile,
      progress: () => progress, setProgress: (p) => { progress = p; saveProgress(); },
      currentTheme, applyTheme, toggleTheme, TOTAL_WORDS, toFa, showView
    };
  `;
  window.eval(dataJs + "\n" + xlsxJs + "\n" + appJs + "\n" + expose);
  // jsdom خودش DOMContentLoaded را (پس از این eval) شلیک می‌کند؛ دستی
  // شلیک‌کردن باعث اجرای دوبارهٔ init و اتصال تکراری رویدادها می‌شد
  for (let i = 0; i < 40 && !window.__t; i++) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 60));
  return { window, store, dom };
}

// FileReader واقعی jsdom نیاز به File/Blob واقعی دارد
function makeFile(window, bytes, name) {
  return new window.File([new Uint8Array(bytes)], name || "test.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

/* فایل‌های واقعی اکسل همیشه با deflate فشرده‌اند، ولی jsdom و برخی
   مرورگرها DecompressionStream ندارند. این تابع یک ZIP بدون فشرده‌سازی را
   دوباره با deflate می‌نویسد تا مسیر بازکردن داخلی هم آزموده شود. */
function rezipDeflate(bytes) {
  const zlib = require("zlib");
  const buf = Buffer.from(bytes);
  const u16 = (b, o) => b.readUInt16LE(o);
  const u32 = (b, o) => b.readUInt32LE(o);

  // EOCD را از انتها پیدا می‌کنیم
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (u32(buf, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("EOCD پیدا نشد");

  const count = u16(buf, eocd + 10);
  let cd = u32(buf, eocd + 16);

  const locals = [];
  const centrals = [];
  let offset = 0;

  for (let i = 0; i < count; i++) {
    if (u32(buf, cd) !== 0x02014b50) throw new Error("دایرکتوری مرکزی نامعتبر");
    const method = u16(buf, cd + 10);
    const crc = u32(buf, cd + 16);
    const compSize = u32(buf, cd + 20);
    const uncompSize = u32(buf, cd + 24);
    const nameLen = u16(buf, cd + 28);
    const extraLen = u16(buf, cd + 30);
    const cmtLen = u16(buf, cd + 32);
    const localOff = u32(buf, cd + 42);
    const name = buf.subarray(cd + 46, cd + 46 + nameLen);

    const lNameLen = u16(buf, localOff + 26);
    const lExtraLen = u16(buf, localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const stored = buf.subarray(dataStart, dataStart + compSize);
    const raw = method === 0 ? stored : zlib.inflateRawSync(stored);
    const packed = zlib.deflateRawSync(raw, { level: 9 });

    // سرصفحهٔ محلی (بدون extra)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);   // نام‌ها UTF-8 هستند
    lh.writeUInt16LE(8, 8);        // method = deflate
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(packed.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameLen, 26);
    lh.writeUInt16LE(0, 28);

    locals.push(lh, name, packed);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(packed.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameLen, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);

    offset += 30 + name.length + packed.length;
    cd += 46 + nameLen + extraLen + cmtLen;
  }

  const localPart = Buffer.concat(locals);
  const centralPart = Buffer.concat(centrals);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralPart.length, 12);
  end.writeUInt32LE(localPart.length, 16);

  return Buffer.concat([localPart, centralPart, end]);
}

(async () => {
  console.log("\n== راه‌اندازی و تم ==");
  const { window, store, dom } = await boot();
  const doc = window.document;
  const t = window.__t;
  const XLSX = window.__XLSX;

  ok(window.WORDS.length === 504, "۵۰۴ واژه بارگذاری شد");
  ok(!!doc.querySelector("#view-data"), "بخش #view-data در DOM هست");
  ok(doc.querySelectorAll(".nav-item").length === 6, "شش آیتم ناوبری");
  ok(!!doc.querySelector('[data-nav="data"]'), "آیتم ناوبری اکسل");
  ok(doc.querySelector("#view-home").hidden === false, "نمای خانه پیش‌فرض فعال است");

  doc.querySelector('[data-nav="data"]').click();
  ok(doc.querySelector("#view-data").hidden === false, "نمای اکسل باز شد");
  ok(doc.querySelector('[data-nav="data"]').classList.contains("active"), "آیتم اکسل فعال شد");

  // ---------- تم ----------
  const htmlEl = doc.documentElement;
  const before = htmlEl.getAttribute("data-theme");
  ok(before === "light" || before === "dark", "تم اولیه ست شده: " + before);
  const toggleBtn = doc.querySelector("#themeToggle");
  const beforeLabel = doc.querySelector("#themeLabel").textContent;
  toggleBtn.click();
  const after = htmlEl.getAttribute("data-theme");
  ok(after !== before, "کلیک روی کلید تم، تم را عوض کرد: " + before + " → " + after);
  ok(store.get("vocab504-theme-v1") === after, "تم در localStorage ذخیره شد");
  ok(doc.querySelector("#themeLabel").textContent !== beforeLabel, "برچسب دکمهٔ تم عوض شد: " + doc.querySelector("#themeLabel").textContent);
  ok(toggleBtn.getAttribute("aria-pressed") === String(after === "dark"), "aria-pressed درست است");
  ok(doc.querySelector('meta[name="theme-color"]').getAttribute("content") === (after === "dark" ? "#10132a" : "#f4f6fb"), "theme-color به‌روز شد");
  toggleBtn.click();
  ok(htmlEl.getAttribute("data-theme") === before, "کلیک دوم تم را برگرداند");

  const dark = await boot("dark");
  ok(dark.window.document.documentElement.getAttribute("data-theme") === "dark", "تم تاریک از localStorage بازیابی شد");
  ok(dark.window.document.querySelector("#themeLabel").textContent === "روشن", "برچسب در حالت تاریک «روشن» است");

  // ---------- برون‌بری ----------
  console.log("\n== برون‌بری اکسل ==");
  const s = t.ioSheetAll();
  ok(JSON.stringify(s.rows[0]) === JSON.stringify(["شماره", "کلمه", "ترجمه", "وضعیت"]), "سرصفحه: " + JSON.stringify(s.rows[0]));
  ok(s.rows.length === 505, "۵۰۴ سطر داده + سرصفحه");
  ok(s.rows[1][0] === 1 && s.rows[1][3] === "یادگرفته‌نشده", "سطر اول: " + JSON.stringify(s.rows[1]));

  t.setProgress(Object.assign(t.progress(), { learned: [1, 2], weak: [3, 5] }));
  ok(t.ioStatusOf(1) === "یادگرفته‌شده", "وضعیت یادگرفته‌شده");
  ok(t.ioStatusOf(3) === "نیاز به تمرین", "وضعیت نیاز به تمرین");
  ok(t.ioStatusOf(9) === "یادگرفته‌نشده", "وضعیت یادگرفته‌نشده");
  const marked = t.ioSheetMarked();
  ok(marked.rows.length === 5, "شیت علامت‌خورده ۴ واژه دارد: " + (marked.rows.length - 1));

  const built = await XLSX.build([t.ioSheetAll(), t.ioSheetSummary()]);
  ok(built && typeof built !== "string" && built.length > 1000, "فایل xlsx ساخته شد (" + built.length + " بایت)");
  fs.writeFileSync(tmpXlsx, Buffer.from(built));

  const parsed = await XLSX.parse(built);
  ok(parsed.sheets.length === 2, "دو شیت خوانده شد: " + parsed.sheets.map((x) => x.name).join(" | "));
  ok(parsed.sheets[0].rows.length === 505, "سطرهای شیت واژه‌ها درست است");
  ok(String(parsed.sheets[0].rows[0][0]) === "شماره", "سرصفحه بعد از رفت‌وبرگشت درست است");
  ok(String(parsed.sheets[0].rows[1][3]) === "یادگرفته‌شده", "وضعیت بعد از رفت‌وبرگشت درست است");
  ok(parsed.sheets[1].name === "خلاصهٔ پیشرفت", "نام شیت خلاصه: " + parsed.sheets[1].name);

  doc.querySelector("#btnExportAll").click();
  await new Promise((r) => setTimeout(r, 250));
  ok(window.__saved.length === 1, "دانلود از دکمهٔ «همه» آغاز شد: " + JSON.stringify(window.__saved));
  ok(/^504-words-all-\d{4}-\d{2}-\d{2}\.xlsx$/.test(window.__saved[0].name), "نام فایل درست است: " + window.__saved[0].name);
  const statusEl = doc.querySelector("#ioStatus");
  ok(!statusEl.hidden && statusEl.classList.contains("ok"), "پیام موفقیت برون‌بری: " + statusEl.textContent);

  doc.querySelector("#btnExportMarked").click();
  await new Promise((r) => setTimeout(r, 250));
  ok(window.__saved.length === 2 && /marked/.test(window.__saved[1].name), "برون‌بری علامت‌خورده: " + window.__saved[1].name);

  // ---------- درون‌بری ----------
  console.log("\n== درون‌بری اکسل ==");
  t.setProgress(Object.assign(t.progress(), { learned: [], weak: [] }));

  // ستون‌ها به ترتیب متفاوت + ارقام فارسی + نام‌های انگلیسی
  const rows = [
    ["وضعیت", "Word", "شماره", "ترجمه"],
    ["یادگرفته شده", "abandon", "۱", "رها کردن"],
    ["نیاز به تمرین", "ability", "۲", "توانایی"],
    ["learned", "about", "۳", "درباره"],
    ["", "above", "۴", "بالا"],
    ["یادگرفته‌نشده", "abroad", "۵", "خارج"],
  ];
  const r1 = t.ioReadSheet(rows);
  ok(r1.updates.size === 4, "چهار به‌روزرسانی خوانده شد: " + JSON.stringify([...r1.updates]));
  ok(r1.updates.get(1) === "learned", "ارقام فارسی + «یادگرفته شده» → learned");
  ok(r1.updates.get(2) === "weak", "«نیاز به تمرین» → weak");
  ok(r1.updates.get(3) === "learned", "learned انگلیسی → learned");
  ok(!r1.updates.has(4), "وضعیت خالی نادیده گرفته شد");
  ok(r1.updates.get(5) === "new", "«یادگرفته‌نشده» → new");

  t.ioApply(r1.updates);
  ok(t.progress().learned.join(",") === "1,3", "learned: " + t.progress().learned.join(","));
  ok(t.progress().weak.join(",") === "2", "weak: " + t.progress().weak.join(","));

  // ادغام: وضعیت‌های موجود حفظ می‌شوند
  t.setProgress(Object.assign(t.progress(), { learned: [10, 11], weak: [] }));
  t.ioApply(t.ioReadSheet([
    ["شماره", "کلمه", "ترجمه", "وضعیت"],
    [1, "abandon", "رها کردن", "یادگرفته‌شده"],
  ]).updates);
  ok(t.progress().learned.includes(10) && t.progress().learned.includes(11), "واژه‌های بیرون از فایل حفظ شدند");
  ok(t.progress().learned.includes(1), "واژهٔ فایل اضافه شد");

  t.setProgress(Object.assign(t.progress(), { learned: [], weak: [7] }));
  t.ioApply(t.ioReadSheet([["شماره", "وضعیت"], [7, "یادگرفته‌شده"]]).updates);
  ok(t.progress().learned.includes(7) && !t.progress().weak.includes(7), "یادگرفته‌شده از فهرست دشوار حذف شد");

  t.setProgress(Object.assign(t.progress(), { learned: [8], weak: [] }));
  t.ioApply(t.ioReadSheet([["شماره", "وضعیت"], [8, "نیاز به تمرین"]]).updates);
  ok(!t.progress().learned.includes(8) && t.progress().weak.includes(8), "«نیاز به تمرین» از learned حذف کرد");

  // شمارهٔ نامعتبر / وضعیت ناشناخته
  const bad = t.ioReadSheet([
    ["شماره", "وضعیت"],
    [999, "یادگرفته‌شده"],
    ["x", "یادگرفته‌شده"],
    [2, "چیزی نامعلوم"],
    [3, "یادگرفته‌شده"],
  ]);
  ok(bad.badId === 2, "شمارهٔ نامعتبر شمرده شد: " + bad.badId);
  ok(bad.badStatus === 1, "وضعیت ناشناخته شمرده شد: " + bad.badStatus);
  ok(bad.updates.get(3) === "learned", "سطر معتبر اعمال شد");

  // رفت‌وبرگشت کامل از فایل ساخته‌شده
  const fileLike = makeFile(window, fs.readFileSync(tmpXlsx), "roundtrip.xlsx");
  t.setProgress(Object.assign(t.progress(), { learned: [], weak: [] }));
  await t.doImportFile(fileLike);
  await new Promise((r) => setTimeout(r, 80));
  const st2 = doc.querySelector("#ioStatus");
  ok(!st2.hidden && st2.classList.contains("ok"), "درون‌بری فایل ساخته‌شده موفق بود: " + st2.textContent);
  ok(t.progress().learned.includes(1) && t.progress().weak.includes(3), "وضعیت‌ها بازگردانده شدند (learned: " + t.progress().learned.length + ", weak: " + t.progress().weak.length + ")");

  // فایل واقعی اکسل (deflate) — مسیر بازکردن بدون DecompressionStream
  const deflated = rezipDeflate(await XLSX.build([{
    name: "واژه‌ها",
    rows: [
      ["شماره", "کلمه", "ترجمه", "وضعیت"],
      [7, "abandon", "رها کردن", "یادگرفته‌شده"],
      [8, "keen", "مشتاق", "نیاز به تمرین"],
      [9, "tact", "درایت", ""],
    ],
  }]));
  t.setProgress(Object.assign(t.progress(), { learned: [], weak: [] }));
  await t.doImportFile(makeFile(window, deflated, "deflate.xlsx"));
  await new Promise((r) => setTimeout(r, 120));
  ok(st2.classList.contains("ok"), "فایل deflate (اکسل واقعی) درون‌بری شد: " + st2.textContent);
  ok(t.progress().learned.includes(7) && t.progress().weak.includes(8),
    "وضعیت‌های فایل deflate اعمال شد (learned: " + JSON.stringify(t.progress().learned) + ", weak: " + JSON.stringify(t.progress().weak) + ")");
  ok(!t.progress().learned.includes(9) && !t.progress().weak.includes(9), "وضعیت خالی در فایل deflate چیزی را تغییر نداد");

  await t.doImportFile(makeFile(window, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], "junk.xlsx"));
  await new Promise((r) => setTimeout(r, 80));
  ok(st2.classList.contains("err"), "فایل نامعتبر پیام خطا داد: " + st2.textContent);

  await t.doImportFile(makeFile(window, [], "empty.xlsx"));
  await new Promise((r) => setTimeout(r, 50));
  ok(st2.classList.contains("err") && /خالی/.test(st2.textContent), "فایل خالی رد شد: " + st2.textContent);

  let threw = false;
  try {
    await t.doImportFile(makeFile(window, await XLSX.build([{ name: "s", rows: [["شماره", "کلمه"], [1, "abandon"]] }]), "nostatus.xlsx"));
  } catch (e) { threw = true; }
  await new Promise((r) => setTimeout(r, 80));
  ok(!threw && st2.classList.contains("err"), "فایل بدون وضعیت پیام خطا داد: " + st2.textContent);

  // ---------- امکانات قبلی ----------
  console.log("\n== بررسی نشکستن امکانات قبلی ==");
  doc.querySelector('[data-nav="lessons"]').click();
  ok(doc.querySelector("#view-lessons").hidden === false, "نمای درس‌ها کار می‌کند");
  ok(doc.querySelectorAll(".lesson-card").length > 0, "کارت‌های درس رندر شد: " + doc.querySelectorAll(".lesson-card").length);
  doc.querySelector('[data-nav="flashcards"]').click();
  ok(doc.querySelector("#view-flashcards").hidden === false, "نمای فلش‌کارت کار می‌کند");
  ok(doc.querySelector("#fcWord").textContent.length > 0, "فلش‌کارت واژه نشان می‌دهد: " + doc.querySelector("#fcWord").textContent);
  doc.querySelector('[data-nav="quiz"]').click();
  ok(doc.querySelector("#view-quiz").hidden === false, "نمای آزمون کار می‌کند");
  doc.querySelector('[data-nav="search"]').click();
  const si = doc.querySelector("#searchInput");
  si.value = "abandon";
  si.dispatchEvent(new window.Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 40));
  ok(doc.querySelectorAll("#searchResults .word-card").length >= 1, "جستجو نتیجه می‌دهد");
  doc.querySelector('[data-nav="home"]').click();
  ok(doc.querySelector("#view-home").hidden === false, "خانه کار می‌کند");

  console.log("\n----------------------------------------");
  console.log(pass + " موفق، " + fail + " ناموفق");
  if (fail) { console.log("ناموفق‌ها:"); failures.forEach((f) => console.log("  - " + f)); }
  dom.window.close();
  dark.dom.window.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
