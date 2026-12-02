/* ============================================================
   ۵۰۴ واژه ضروری انگلیسی — منطق برنامه
   ============================================================ */
"use strict";

/* ---------- ابزار کمکی ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* اعداد فارسی */
const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
function toFa(num) {
  return String(num).replace(/\d/g, (d) => FA_DIGITS[+d]);
}

/* مرتب‌سازی شافل (فیشر-یتس) */
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- ذخیره‌سازی پیشرفت (localStorage) ---------- */
const LS_KEY = "vocab504-progress-v1";

function defaultProgress() {
  return {
    learned: [],      // id کلمه‌های یادگرفته‌شده
    weak: [],         // id کلمه‌های نیازمند تمرین
    quizResults: [],  // نتایج آزمون‌ها { date, scopeLesson, total, correct }
    streak: 0,
    lastStudyDate: null
  };
}

let progress = loadProgress();

function loadProgress() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return defaultProgress();
    const data = JSON.parse(raw);
    return Object.assign(defaultProgress(), data);
  } catch (e) {
    return defaultProgress();
  }
}

function saveProgress() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(progress));
  } catch (e) { /* ignore */ }
}

/* استریک روزانه: در اولین باز شدن در هر روز، اگر دیروز هم باز بوده، +۱ */
function updateStreak() {
  const today = new Date().toDateString();
  if (progress.lastStudyDate !== today) {
    const yesterday = new Date(Date.now() - 86400000).toDateString();
    progress.streak = progress.lastStudyDate === yesterday ? progress.streak + 1 : 1;
    progress.lastStudyDate = today;
    saveProgress();
  }
}

/* ---------- دسترسی به داده ---------- */
function wordsOfLesson(lesson) {
  return WORDS.filter((w) => w.lesson === lesson);
}
function wordById(id) {
  return WORDS.find((w) => w.id === id);
}
function isLearned(id) { return progress.learned.includes(id); }
function isWeak(id) { return progress.weak.includes(id); }

const TOTAL_WORDS = WORDS.length;

/* ---------- تلفظ با Web Speech API ---------- */
let speechSupported = "speechSynthesis" in window;
let speechVoice = null;

function initSpeech() {
  if (!speechSupported) return;
  const pick = () => {
    const voices = speechSynthesis.getVoices();
    speechVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("en")) || voices[0] || null;
  };
  pick();
  speechSynthesis.onvoiceschanged = pick;
}

function speakWord(word) {
  if (!speechSupported) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(word);
  u.lang = "en-US";
  u.rate = 0.88;
  if (speechVoice) u.voice = speechVoice;
  speechSynthesis.speak(u);
}

/* ---------- ناوبری (SPA) ---------- */
const VIEWS = ["home", "lessons", "lesson", "flashcards", "quiz", "search", "data"];
let currentView = "home";
let currentLesson = 1;

function showView(name) {
  currentView = name;
  VIEWS.forEach((v) => {
    $("#view-" + v).hidden = v !== name;
  });
  $$(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.nav === name);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
  // بستن منوی موبایل
  $("#navToggle").classList.remove("open");
  $(".main-nav").classList.remove("open");
  $("#navToggle").setAttribute("aria-expanded", "false");

  if (name === "home") renderHome();
  if (name === "lessons") renderLessons();
  if (name === "flashcards") initFlashcards();
  if (name === "quiz") { initQuizSetup(); }
  if (name === "search") { $("#searchInput").focus(); }
}

/* ---------- رندر نوار پیشرفت هدر ---------- */
function renderHeaderProgress() {
  const pct = Math.round((progress.learned.length / TOTAL_WORDS) * 100);
  $("#headerPct").textContent = toFa(pct) + "٪";
  const circ = 2 * Math.PI * 15.5; // ≈ 97.4
  const offset = circ - (pct / 100) * circ;
  $("#ringFg").style.strokeDashoffset = offset;
}

/* ============================================================
   صفحه خانه
   ============================================================ */
function renderHome() {
  const learnedCount = progress.learned.length;
  const pct = Math.round((learnedCount / TOTAL_WORDS) * 100);

  // آمار
  $("#statTotal").textContent = toFa(TOTAL_WORDS);
  $("#statLearned").textContent = toFa(learnedCount);
  $("#statPct").textContent = toFa(pct) + "٪";
  $("#statStreak").textContent = toFa(progress.streak);

  // ادامه یادگیری: اولین درسی که ناقص است
  let nextLesson = 1;
  for (let L = 1; L <= LESSON_COUNT; L++) {
    const all = wordsOfLesson(L);
    const done = all.filter((w) => isLearned(w.id)).length;
    if (done < WORDS_PER_LESSON) { nextLesson = L; break; }
  }
  const doneInNext = wordsOfLesson(nextLesson).filter((w) => isLearned(w.id)).length;
  $("#nextLessonNum").textContent = "درس " + toFa(nextLesson);
  $("#nextLessonText").textContent =
    doneInNext === 0
      ? "برای شروع، این درس را باز کنید."
      : toFa(doneInNext) + " از " + toFa(WORDS_PER_LESSON) + " کلمهٔ این درس آموخته شده است.";
  $("#btnContinue").onclick = () => openLesson(nextLesson);
}

/* ============================================================
   درس‌ها
   ============================================================ */
function renderLessons() {
  const grid = $("#lessonsGrid");
  grid.innerHTML = "";
  for (let L = 1; L <= LESSON_COUNT; L++) {
    const all = wordsOfLesson(L);
    const done = all.filter((w) => isLearned(w.id)).length;
    const card = document.createElement("button");
    card.className = "lesson-card" + (done === WORDS_PER_LESSON ? " done" : "");
    card.innerHTML = `
      <span class="lesson-num">درس ${toFa(L)}</span>
      <div class="lesson-name">کلمات درس ${toFa(L)}</div>
      <div class="lesson-meta">
        <span>${toFa(done)} / ${toFa(WORDS_PER_LESSON)}</span>
        <span>${done === WORDS_PER_LESSON ? "✓ کامل شد" : "یادگرفته"}</span>
      </div>
    `;
    card.onclick = () => openLesson(L);
    grid.appendChild(card);
  }
}

function openLesson(lesson) {
  currentLesson = lesson;
  $("#lessonTitle").textContent = "درس " + toFa(lesson);
  $("#lessonSubtitle").textContent =
    toFa(WORDS_PER_LESSON) + " کلمه — برای مرور آن‌ها فلش‌کارت را باز کنید.";

  const list = $("#wordList");
  list.innerHTML = "";
  wordsOfLesson(lesson).forEach((w, i) => {
    const learned = isLearned(w.id);
    const card = document.createElement("div");
    card.className = "word-card" + (learned ? " learned" : "");
    card.style.animationDelay = (i * 30) + "ms";
    card.innerHTML = `
      <div class="wc-main">
        <div class="wc-en">
          <span>${w.word}</span>
          <button class="speak-mini" data-speak="${w.word}" title="تلفظ">🔊</button>
        </div>
        <div class="wc-fa">${w.meaning}</div>
      </div>
      <button class="check-toggle${learned ? " checked" : ""}" data-learn="${w.id}" title="علامت به‌عنوان آموخته‌شده">✓</button>
    `;
    list.appendChild(card);
  });

  $$("#wordList .speak-mini").forEach((b) => {
    b.onclick = (e) => { e.stopPropagation(); speakWord(b.dataset.speak); };
  });
  $$("#wordList .check-toggle").forEach((b) => {
    b.onclick = () => toggleLearned(Number(b.dataset.learn), b);
  });

  $("#btnLessonFlashcards").onclick = () => {
    populateLessonSelects(); // ساخت گزینه‌ها قبل از ست‌کردن مقدار (مهم برای مرورگر)
    $("#fcLessonSelect").value = String(lesson);
    showView("flashcards");
  };
  $("#btnLessonQuiz").onclick = () => {
    populateLessonSelects(); // ساخت گزینه‌ها قبل از ست‌کردن مقدار
    $("#quizScope").value = String(lesson);
    showView("quiz");
  };

  showView("lesson");
}

function toggleLearned(id, btnEl) {
  if (isLearned(id)) {
    progress.learned = progress.learned.filter((x) => x !== id);
  } else {
    progress.learned.push(id);
    // اگر یاد گرفته شد، از لیست ضعیف خارج می‌شود
    progress.weak = progress.weak.filter((x) => x !== id);
  }
  saveProgress();
  renderHeaderProgress();

  if (btnEl) {
    btnEl.classList.toggle("checked", isLearned(id));
    const card = btnEl.closest(".word-card");
    if (card) card.classList.toggle("learned", isLearned(id));
  }
}

/* ---------- پرکردن انتخاب‌گرهای درس (فلش‌کارت و آزمون) ---------- */
let selectsPopulated = false;
function populateLessonSelects() {
  if (selectsPopulated) return;
  selectsPopulated = true;

  for (let L = 1; L <= LESSON_COUNT; L++) {
    const opt1 = document.createElement("option");
    opt1.value = String(L);
    opt1.textContent = "درس " + toFa(L);
    $("#fcLessonSelect").appendChild(opt1);

    const opt2 = document.createElement("option");
    opt2.value = String(L);
    opt2.textContent = "درس " + toFa(L) + " (" + toFa(WORDS_PER_LESSON) + " کلمه)";
    $("#quizScope").appendChild(opt2);
  }

  $("#fcLessonSelect").onchange = rebuildFlashcards;
  $("#fcModeSelect").onchange = rebuildFlashcards;
  $("#fcShuffle").onchange = rebuildFlashcards;
}

/* ============================================================
   فلش‌کارت
   ============================================================ */
let fcList = [];        // لیست کلمات جاری
let fcIndex = 0;

function initFlashcards() {
  populateLessonSelects();
  rebuildFlashcards();
}

function rebuildFlashcards() {
  const lesson = Number($("#fcLessonSelect").value);
  const mode = $("#fcModeSelect").value;
  const shuffleOn = $("#fcShuffle").checked;

  let list = lesson === 0 ? [...WORDS] : wordsOfLesson(lesson);

  if (mode === "learned") list = list.filter((w) => isLearned(w.id));
  else if (mode === "unlearned") list = list.filter((w) => !isLearned(w.id));
  else if (mode === "weak") list = list.filter((w) => isWeak(w.id));

  fcList = shuffleOn ? shuffle(list) : list;
  fcIndex = 0;
  renderFlashcard();
}

function renderFlashcard() {
  const empty = fcList.length === 0;
  $("#fcArea").style.display = empty ? "none" : "";
  $("#fcEmpty").hidden = !empty;
  if (empty) return;

  const w = fcList[fcIndex];
  $("#fcPos").textContent = toFa(fcIndex + 1) + " / " + toFa(fcList.length);
  $("#fcBar").style.width = ((fcIndex + 1) / fcList.length) * 100 + "%";
  $("#fcLessonTag").textContent = "درس " + toFa(w.lesson);
  $("#fcWord").textContent = w.word;
  $("#fcMeaning").textContent = w.meaning;
  $("#flashcard").classList.remove("flipped");

  // وضعیت دکمه‌ها
  const learned = isLearned(w.id);
  $("#fcLearned").textContent = learned ? "✓ آموخته شده" : "✓ یاد گرفتم";
  $("#fcLearned").classList.toggle("btn-success", !learned);
  $("#fcLearned").classList.toggle("btn-secondary", learned);
}

/* ناوبری فلش‌کارت */
function fcPrev() {
  if (!fcList.length) return;
  fcIndex = (fcIndex - 1 + fcList.length) % fcList.length;
  renderFlashcard();
}
function fcNext() {
  if (!fcList.length) return;
  fcIndex = (fcIndex + 1) % fcList.length;
  renderFlashcard();
}

function wireFlashcards() {
  const card = $("#flashcard");
  card.onclick = () => card.classList.toggle("flipped");
  card.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); card.classList.toggle("flipped"); }
  });
  $("#fcSpeak").onclick = (e) => { e.stopPropagation(); speakWord(fcList[fcIndex].word); };
  $("#fcFlipHint").onclick = () => card.classList.add("flipped");
  $("#fcPrev").onclick = fcPrev;
  $("#fcNext").onclick = fcNext;

  $("#fcLearned").onclick = () => {
    if (!fcList.length) return;
    const w = fcList[fcIndex];
    toggleLearned(w.id, null);
    renderFlashcard();
  };

  $("#fcWeak").onclick = () => {
    if (!fcList.length) return;
    const w = fcList[fcIndex];
    if (!progress.weak.includes(w.id)) {
      progress.weak.push(w.id);
      saveProgress();
    }
    renderFlashcard();
  };
}

/* ============================================================
   آزمون
   ============================================================ */
let quizSession = null; // { questions: [{word, meaning, options:[{text, correct}]}], index, correct }

function initQuizSetup() {
  populateLessonSelects();

  // حذف جعبهٔ مرور قبلی
  $("#quizReviewBox")?.remove();

  // نمایش دوبارهٔ صفحهٔ تنظیمات
  $("#quizSetup").hidden = false;
  $("#quizRun").hidden = true;
  $("#quizResult").hidden = true;
  $("#btnQuizNext").hidden = true;
  $("#quizFeedback").hidden = true;
}

function startQuiz() {
  const scope = Number($("#quizScope").value);
  let count = Number($("#quizCount").value);
  const dir = $("#quizDir").value;

  let pool = scope === 0 ? [...WORDS] : wordsOfLesson(scope);
  count = Math.min(count, pool.length);

  // ساخت سؤال‌ها
  const questions = shuffle(pool).slice(0, count).map((w) => {
    // انتخاب جهت
    const qDir = dir === "mixed" ? (Math.random() < 0.5 ? "en2fa" : "fa2en") : dir;
    // گزینه‌های اشتباه: چند کلمهٔ تصادفی دیگر
    const distractors = shuffle(pool.filter((p) => p.id !== w.id)).slice(0, 3);
    const opts = [];
    const addOpt = (text, correct) => opts.push({ text, correct });
    if (qDir === "en2fa") {
      addOpt(w.meaning, true);
      distractors.forEach((d) => addOpt(d.meaning, false));
    } else {
      addOpt(w.word, true);
      distractors.forEach((d) => addOpt(d.word, false));
    }
    // مخلوط کردن گزینه‌ها
    const mixed = shuffle(opts).map((o, i) => Object.assign(o, { key: "abcd"[i] }));
    return { word: w, meaning: w.meaning, dir: qDir, options: mixed };
  });

  quizSession = { questions, index: 0, correct: 0 };
  $("#quizSetup").hidden = true;

  renderQuizQuestion();
}

function renderQuizQuestion() {
  const q = quizSession.questions[quizSession.index];
  const total = quizSession.questions.length;
  $("#quizRun").hidden = false;
  $("#quizResult").hidden = true;

  $("#quizCountLabel").textContent = "سؤال " + toFa(quizSession.index + 1) + " از " + toFa(total);
  $("#quizBar").style.width = ((quizSession.index) / total) * 100 + "%";
  $("#quizScoreLabel").textContent = toFa(quizSession.correct) + " امتیاز";

  // متن سؤال
  const target = q.dir === "en2fa" ? q.word.word : q.meaning;
  $("#quizQuestion").innerHTML =
    q.dir === "en2fa"
      ? `معنی کلمهٔ <span class="q-word" lang="en">«${q.word.word}»</span> چیست؟`
      : `کدام کلمه معنی «${q.meaning}» را دارد؟`;

  // گزینه‌ها
  const box = $("#quizOptions");
  box.innerHTML = "";
  q.options.forEach((o) => {
    const btn = document.createElement("button");
    btn.className = "quiz-option";
    btn.dataset.key = o.key;
    btn.dataset.correct = o.correct ? "1" : "0";
    btn.innerHTML = `<span class="opt-key">${o.key}</span><span class="opt-text">${o.text}</span>`;
    btn.addEventListener("click", () => answerQuiz(btn, o));
    box.appendChild(btn);
  });

  // بعد از انتخاب، دکمهٔ بعدی
  $("#quizFeedback").hidden = true;
  $("#quizFeedback").className = "quiz-feedback";
  $("#btnQuizNext").hidden = true;
  $("#btnQuizNext").textContent = quizSession.index + 1 >= total ? "مشاهدهٔ نتیجه 🏁" : "سؤال بعدی ←";
}

function answerQuiz(btnEl, chosen) {
  const q = quizSession.questions[quizSession.index];
  const buttons = $$("#quizOptions .quiz-option");

  buttons.forEach((b) => (b.disabled = true));
  const correctBtn = buttons.find((b) => b.dataset.correct === "1");

  if (chosen.correct) {
    quizSession.correct++;
    btnEl.classList.add("correct");
  } else {
    btnEl.classList.add("wrong");
    if (correctBtn) correctBtn.classList.add("correct");
  }

  const fb = $("#quizFeedback");
  fb.hidden = false;
  if (chosen.correct) {
    fb.className = "quiz-feedback ok";
    fb.textContent = "✓ آفرین! پاسخ درست بود.";
  } else {
    const rightText = q.options.find((o) => o.correct).text;
    fb.className = "quiz-feedback no";
    fb.textContent = "✗ پاسخ درست: «" + rightText + "»";
  }

  $("#btnQuizNext").hidden = false;
  $("#quizScoreLabel").textContent = toFa(quizSession.correct) + " امتیاز";
  $("#quizBar").style.width = ((quizSession.index + 1) / quizSession.questions.length) * 100 + "%";
}

function nextQuizQuestion() {
  if (quizSession.index + 1 >= quizSession.questions.length) {
    finishQuiz();
    return;
  }
  quizSession.index++;
  renderQuizQuestion();
}

function finishQuiz() {
  const total = quizSession.questions.length;
  const correct = quizSession.correct;
  $("#quizRun").hidden = true;

  // ثبت نتیجه در تاریخچه
  progress.quizResults.push({
    date: new Date().toISOString().slice(0, 10),
    scopeLesson: Number($("#quizScope").value),
    total,
    correct
  });
  if (progress.quizResults.length > 100) progress.quizResults = progress.quizResults.slice(-100);
  saveProgress();

  renderQuizResult(correct, total);
}

function renderQuizResult(correct, total) {
  const pct = Math.round((correct / total) * 100);
  $("#quizResult").hidden = false;

  let emoji, title;
  if (pct >= 90) { emoji = "🏆"; title = "فوق‌العاده! استادانه!"; }
  else if (pct >= 70) { emoji = "🎉"; title = "آفرین! عالی بود!"; }
  else if (pct >= 50) { emoji = "👍"; title = "خوب بود، ادامه بده!"; }
  else { emoji = "💪"; title = "نیاز به تمرین بیشتر داری!"; }

  $("#resultEmoji").textContent = emoji;
  $("#resultTitle").textContent = title;
  $("#resultScore").textContent = toFa(correct) + " از " + toFa(total);
  $("#resultPercent").textContent = toFa(pct) + "٪ پاسخ درست";

  $("#btnQuizAgain").onclick = () => {
    $("#quizSetup").hidden = false;
    $("#quizRun").hidden = true;
    $("#quizResult").hidden = true;
    $("#quizReviewBox")?.remove();
  };
  $("#btnQuizReview").onclick = showQuizReview;
}

function showQuizReview() {
  // مرور پاسخ‌ها: لیست سادهٔ سؤال و پاسخ درست
  let html = "";
  quizSession.questions.forEach((q, i) => {
    const right = q.options.find((o) => o.correct).text;
    const tag = q.dir === "en2fa" ? "معنی" : "کلمه";
    html += `<div class="word-card" style="animation:none"><div class="wc-main"><div class="wc-en">${toFa(i + 1)}. ${q.word.word}</div><div class="wc-fa">${tag}: ${right}</div></div></div>`;
  });
  $("#quizResult").hidden = true;
  $("#quizRun").hidden = true;
  showView("quiz");
  // نمایش حالت مرور به‌جای تنظیمات
  $("#quizSetup").hidden = true;
  const oldBox = $("#quizReviewBox");
  if (oldBox) oldBox.remove();
  const reviewBox = document.createElement("div");
  reviewBox.id = "quizReviewBox";
  reviewBox.className = "panel";
  reviewBox.style.marginBottom = "18px";
  reviewBox.innerHTML = `<h2 class="panel-title">مرور پاسخ‌ها</h2>${html}`;
  const back = document.createElement("button");
  back.className = "btn btn-primary";
  back.textContent = "بازگشت";
  back.style.marginTop = "14px";
  back.onclick = () => {
    reviewBox.remove();
    $("#quizSetup").hidden = false;
  };
  reviewBox.appendChild(back);
  $("#quizSetup").after(reviewBox);
}

/* ============================================================
   جستجو
   ============================================================ */
function initSearch() {
  $("#searchInput").addEventListener("input", () => {
    renderSearch();
  });
}

const NORM_MAP = { "آ": "ا", "ي": "ی", "ك": "ک", "ة": "ه" };
function normalize(str) {
  return String(str).toLowerCase().replace(/[آأإ]/g, "ا").replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/ة/g, "ه");
}

function renderSearch() {
  const q = normalize($("#searchInput").value);
  const results = $("#searchResults");
  $("#btnSearchClear").hidden = q === "";

  if (q === "") {
    results.innerHTML = "";
    $("#searchStats").textContent = "";
    $("#searchEmpty").hidden = true;
    return;
  }

  const found = WORDS.filter((w) =>
    normalize(w.word).includes(q) || normalize(w.meaning).includes(q)
  );

  $("#searchStats").textContent = toFa(found.length) + " نتیجه برای «" + $("#searchInput").value.trim() + "»";
  $("#searchEmpty").hidden = found.length > 0;

  results.innerHTML = "";
  found.forEach((w) => {
    const learned = isLearned(w.id);
    const card = document.createElement("div");
    card.className = "word-card" + (learned ? " learned" : "");
    card.innerHTML = `
      <div class="wc-main">
        <div class="wc-en">
          <span>${w.word}</span>
          <button class="speak-mini" data-speak="${w.word}" title="تلفظ">🔊</button>
        </div>
        <div class="wc-fa">${w.meaning}</div>
        <div class="lesson-meta" style="font-size:11px;color:var(--ink-faint);margin-top:4px">درس ${toFa(w.lesson)}</div>
      </div>
      <button class="check-toggle${learned ? " checked" : ""}" data-learn="${w.id}" title="علامت به‌عنوان آموخته‌شده">✓</button>
    `;
    results.appendChild(card);
  });

  $$("#searchResults .speak-mini").forEach((b) => {
    b.onclick = (e) => { e.stopPropagation(); speakWord(b.dataset.speak); };
  });
  $$("#searchResults .check-toggle").forEach((b) => {
    b.onclick = () => toggleLearned(Number(b.dataset.learn), b);
  });
}

/* ============================================================
   حذف پیشرفت (مودال، در دسترس از کنسول / دکمهٔ فوتر)
   ============================================================ */
function resetProgress() {
  progress = defaultProgress();
  saveProgress();
  renderHeaderProgress();
  if (currentView === "home") renderHome();
  if (currentView === "lessons") renderLessons();
  if (currentView === "flashcards") initFlashcards();
}

/* ============================================================
   تم روشن / تاریک
   ============================================================ */
const THEME_KEY = "vocab504-theme-v1";

function currentTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function applyTheme(theme, persist) {
  const t = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", t);

  const btn = $("#themeToggle");
  if (btn) {
    const dark = t === "dark";
    btn.setAttribute("aria-pressed", String(dark));
    btn.title = dark ? "تغییر به تم روشن" : "تغییر به تم تاریک";
    $("#themeIcon").textContent = dark ? "☀️" : "🌙";
    $("#themeLabel").textContent = dark ? "روشن" : "تاریک";
  }
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t === "dark" ? "#10132a" : "#f4f6fb");

  if (persist) {
    try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* ignore */ }
  }
}

function toggleTheme() {
  applyTheme(currentTheme() === "dark" ? "light" : "dark", true);
}

function wireTheme() {
  applyTheme(currentTheme(), false);
  const btn = $("#themeToggle");
  if (btn) btn.addEventListener("click", toggleTheme);
}

/* ============================================================
   برون‌بری و درون‌بری اکسل
   ------------------------------------------------------------
   ستون‌ها: شماره | کلمه | ترجمه | وضعیت
   وضعیت: «یادگرفته‌شده» / «نیاز به تمرین» / «یادگرفته‌نشده»
   ============================================================ */
const IO_SHEET_WORDS = "واژه‌ها";
const IO_SHEET_SUMMARY = "خلاصهٔ پیشرفت";
const IO_COLS = [{ w: 8 }, { w: 26 }, { w: 40 }, { w: 20 }];
const IO_STATUS_LEARNED = "یادگرفته‌شده";
const IO_STATUS_WEAK = "نیاز به تمرین";
const IO_STATUS_NEW = "یادگرفته‌نشده";

/* وضعیت فعلی یک واژه */
function ioStatusOf(id) {
  if (isLearned(id)) return IO_STATUS_LEARNED;
  if (isWeak(id)) return IO_STATUS_WEAK;
  return IO_STATUS_NEW;
}

/* تبدیل متن آزاد به کلید وضعیت: learned | weak | new | "" (خالی = دست نزن) */
function ioStatusKey(raw) {
  const s = ioNormText(raw);
  if (!s) return "";
  if (/^(یادگرفته ?شده|یاد گرفته ?شده|آموخته ?شده|آموخته|حفظ ?شده|بلد(م|ی)?|learned|learn|done|ok|yes|true|✓|✔|۱|1)$/.test(s)) return "learned";
  if (/^(نیاز به تمرین|نیازمند تمرین|نیاز به تکرار|دشوار|سخت|ضعیف|فراموش ?شده|نمی ?دانم|مشکل ?دار|weak|hard|difficult|again|no|false|✗|✘|۲|2)$/.test(s)) return "weak";
  if (/^(یادگرفته ?نشده|یاد نگرفته|نخوانده|نشده|جدید|بدون وضعیت|خالی|new|none|not ?learned|0|۳|3)$/.test(s)) return "new";
  return "";
}

/* یکسان‌سازی متن: ارقام لاتین، حروف عربی → فارسی، حذف فاصله‌های اضافی */
function ioNormText(v) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  s = s.replace(/[\u200c\u200e\u200f\u202a-\u202e]/g, ""); // نویسه‌های کنترلی و نیم‌فاصله
  s = s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  s = s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  s = s.replace(/[يی]/g, "ی").replace(/ك/g, "ک").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه");
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/* نام سرصفحه بدون فاصله برای تطبیق آسان‌تر */
function ioNormName(v) {
  return ioNormText(v).replace(/[\s_\-ٔ]/g, "").replace(/[«»"'()]/g, "");
}

/* شمارهٔ واژه از سلول: ارقام فارسی/عربی/لاتین، «واژه ۱۲» و امثال آن */
function ioParseId(v) {
  if (typeof v === "number" && isFinite(v)) return Math.trunc(v);
  const s = ioNormText(v);
  if (!s) return NaN;
  const digits = s.replace(/[^\d]/g, "");
  if (!digits) return NaN;
  return parseInt(digits, 10);
}

function ioHeaderRow() {
  return ["شماره", "کلمه", "ترجمه", "وضعیت"];
}

function ioRow(w) {
  return [w.id, w.word, w.meaning, ioStatusOf(w.id)];
}

/* شیت همهٔ واژه‌ها (۵۰۴ سطر) */
function ioSheetAll() {
  const rows = [ioHeaderRow()];
  WORDS.forEach((w) => rows.push(ioRow(w)));
  return { name: IO_SHEET_WORDS, cols: IO_COLS, rows };
}

/* شیت واژه‌های علامت‌خورده (آموخته‌شده یا نیازمند تمرین) */
function ioSheetMarked() {
  const rows = [ioHeaderRow()];
  WORDS.forEach((w) => {
    const st = ioStatusOf(w.id);
    if (st !== IO_STATUS_NEW) rows.push([w.id, w.word, w.meaning, st]);
  });
  return { name: IO_SHEET_WORDS, cols: IO_COLS, rows };
}

/* شیت خلاصهٔ پیشرفت — برای مرجع کاربر، درون‌بری نمی‌شود */
function ioSheetSummary() {
  const learned = progress.learned.length;
  const weak = progress.weak.filter((id) => !isLearned(id)).length;
  const pct = TOTAL_WORDS ? Math.round((learned / TOTAL_WORDS) * 100) : 0;
  const lastQuiz = progress.quizResults.length
    ? progress.quizResults[progress.quizResults.length - 1]
    : null;

  const rows = [
    ["عنوان", "مقدار"],
    ["مجموع واژه‌ها", TOTAL_WORDS],
    ["یادگرفته‌شده", learned],
    ["نیاز به تمرین", weak],
    ["یادگرفته‌نشده", Math.max(0, TOTAL_WORDS - learned - weak)],
    ["درصد پیشرفت", pct + "٪"],
    ["روزهای متوالی", progress.streak || 0],
    ["آزمون‌های ثبت‌شده", progress.quizResults.length],
    ["آخرین آزمون", lastQuiz ? toFa(lastQuiz.correct) + " از " + toFa(lastQuiz.total) + " — " + lastQuiz.date : "—"],
    ["تاریخ برون‌بری", ioDateStamp()],
  ];
  return { name: IO_SHEET_SUMMARY, cols: [{ w: 20 }, { w: 34 }], rows };
}

/* تاریخ و ساعت فارسی برای نام فایل و شیت خلاصه */
function ioDateStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "/" + p(d.getMonth() + 1) + "/" + p(d.getDate()) +
    " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

function ioFileStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

/* پیام وضعیت زیر بخش اکسل */
function ioSetStatus(text, kind) {
  const el = $("#ioStatus");
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle("ok", kind === "ok");
  el.classList.toggle("err", kind === "err");
}

/* دکمه در حال کار */
function ioBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.textContent;
    btn.textContent = label || "در حال انجام…";
    btn.disabled = true;
    btn.classList.add("is-busy");
  } else {
    if (btn.dataset.label) btn.textContent = btn.dataset.label;
    btn.disabled = false;
    btn.classList.remove("is-busy");
  }
}

/* ---------- برون‌بری ---------- */
async function doExport(markedOnly) {
  const btn = markedOnly ? $("#btnExportMarked") : $("#btnExportAll");
  ioSetStatus("");
  ioBusy(btn, true, "در حال ساخت فایل…");
  try {
    if (typeof XLSX === "undefined") throw new Error("موتور اکسل بارگذاری نشده است.");

    const wordsSheet = markedOnly ? ioSheetMarked() : ioSheetAll();
    const count = wordsSheet.rows.length - 1;
    if (!count) {
      ioSetStatus("هیچ واژه‌ای علامت نخورده است؛ ابتدا چند واژه را یاد بگیرید یا «همه» را برون‌بری کنید.", "err");
      return;
    }

    const bytes = await XLSX.build([wordsSheet, ioSheetSummary()]);
    const name = "504-words-" + (markedOnly ? "marked-" : "all-") + ioFileStamp() + ".xlsx";
    XLSX.saveAs(bytes, name);

    const kb = Math.max(1, Math.round(bytes.length / 1024));
    ioSetStatus(
      "فایل «" + name + "» آماده شد: " + toFa(count) + " واژه و حجم " + toFa(kb) + " کیلوبایت.",
      "ok"
    );
  } catch (e) {
    ioSetStatus("برون‌بری انجام نشد: " + (e && e.message ? e.message : String(e)), "err");
  } finally {
    ioBusy(btn, false);
  }
}

/* ---------- خواندن سرصفحه و ستون‌ها ---------- */
const IO_HEAD_ID = /^(شماره|شمارهواژه|شمارهکلمه|شمارهلغت|شمارهایدی|شمارهردیف|ردیف|id|no|number|num)$/;
const IO_HEAD_WORD = /^(کلمه|واژه|لغت|انگلیسی|کلمهانگلیسی|واژهانگلیسی|word|english|term)$/;
const IO_HEAD_MEANING = /^(ترجمه|معنی|معنا|فارسی|ترجمهفارسی|معنیفارسی|ترجمهمعنی|meaning|translation|persian|fa)$/;
const IO_HEAD_STATUS = /^(وضعیت|وضعیتیادگیری|وضعیتآموزش|یادگیری|status|state|learned)$/;

/**
 * سطرها را می‌خواند و ستون‌ها را بر اساس نام سرصفحه پیدا می‌کند.
 * خروجی: { updates: Map<id, key>, rows, badId, badStatus, unknownStatus }
 */
function ioReadSheet(rows) {
  const updates = new Map();
  const result = { updates, rows: 0, badId: 0, badStatus: 0, textMismatch: 0, ignored: 0 };

  if (!rows || !rows.length) return result;

  // یافتن سطر سرصفحه در ۱۰ سطر نخست
  let headerIdx = -1;
  let map = null;
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const cells = rows[r] || [];
    const found = { id: -1, word: -1, meaning: -1, status: -1 };
    cells.forEach((c, i) => {
      const n = ioNormName(c);
      if (!n) return;
      if (found.id < 0 && IO_HEAD_ID.test(n)) found.id = i;
      else if (found.word < 0 && IO_HEAD_WORD.test(n)) { found.word = i; }
      else if (found.meaning < 0 && IO_HEAD_MEANING.test(n)) { found.meaning = i; }
      else if (found.status < 0 && IO_HEAD_STATUS.test(n)) { found.status = i; }
    });
    if (found.id >= 0 && found.status >= 0) { headerIdx = r; map = found; break; }
  }

  // اگر سرصفحه پیدا نشد، حالت پیش‌فرض: ستون ۰ = شماره، ستون ۳ = وضعیت
  if (!map) {
    map = { id: 0, word: 1, meaning: 2, status: 3 };
    headerIdx = -1;
  }

  const start = headerIdx + 1;

  for (let r = start; r < rows.length; r++) {
    const cells = rows[r] || [];
    if (!cells.length) continue;

    const id = ioParseId(cells[map.id]);
    if (!isFinite(id)) {
      // سطر کاملاً خالی را خطا حساب نکنیم
      const anyText = cells.some((c) => ioNormText(c) !== "");
      if (anyText) result.badId++;
      continue;
    }
    if (!wordById(id)) { result.badId++; continue; }

    result.rows++;

    const rawStatus = map.status >= 0 ? cells[map.status] : "";
    if (ioNormText(rawStatus) === "") { continue; } // خالی = دست نزن

    const key = ioStatusKey(rawStatus);
    if (!key) { result.badStatus++; continue; }

    // اگر ستون کلمه/ترجمه پر است ولی با دادهٔ ما نمی‌خواند، هشدار بده
    const w = wordById(id);
    const fileWord = map.word >= 0 ? ioNormText(cells[map.word]) : "";
    if (fileWord && w && fileWord !== ioNormText(w.word)) result.textMismatch++;

    updates.set(id, key);
  }

  return result;
}

/* ---------- اعمال تغییرات (ادغام، نه بازنویسی) ---------- */
function ioApply(updates) {
  const out = { learned: 0, weak: 0, cleared: 0 };

  updates.forEach((key, id) => {
    const wasLearned = isLearned(id);
    const wasWeak = isWeak(id);

    if (key === "learned") {
      if (!wasLearned) { progress.learned.push(id); out.learned++; }
      progress.weak = progress.weak.filter((x) => x !== id);
    } else if (key === "weak") {
      if (wasLearned) { progress.learned = progress.learned.filter((x) => x !== id); out.cleared++; }
      if (!wasWeak) { progress.weak.push(id); out.weak++; }
    } else if (key === "new") {
      if (wasLearned) progress.learned = progress.learned.filter((x) => x !== id);
      if (wasWeak) progress.weak = progress.weak.filter((x) => x !== id);
      if (wasLearned || wasWeak) out.cleared++;
    }
  });

  // حذف تکرارها و مرتب‌سازی
  progress.learned = [...new Set(progress.learned)].sort((a, b) => a - b);
  progress.weak = [...new Set(progress.weak)].sort((a, b) => a - b);
  saveProgress();
  renderHeaderProgress();

  return out;
}

/* ---------- درون‌بری ---------- */
async function doImportFile(file) {
  if (!file) return;
  ioSetStatus("در حال خواندن «" + file.name + "»…", "");
  try {
    if (typeof XLSX === "undefined") throw new Error("موتور اکسل بارگذاری نشده است.");
    if (file.size === 0) throw new Error("فایل خالی است.");

    const wb = await XLSX.readFile(file);
    if (!wb || !wb.sheets || !wb.sheets.length) throw new Error("این فایل هیچ شیتی ندارد.");

    // شیت واژه‌ها را ترجیح می‌دهیم
    const sheet =
      wb.sheets.find((s) => ioNormName(s.name).indexOf("واژه") >= 0) ||
      wb.sheets.find((s) => ioNormName(s.name).indexOf("کلمات") >= 0) ||
      wb.sheets[0];

    const res = ioReadSheet(sheet.rows || []);
    if (!res.updates.size && !res.rows) {
      throw new Error("هیچ سطر معتبری پیدا نشد. مطمئن شوید ستون «شماره» و «وضعیت» وجود دارد.");
    }
    if (!res.updates.size) {
      throw new Error("ستون «وضعیت» خالی است؛ چیزی برای به‌روزرسانی نبود.");
    }

    const applied = ioApply(res.updates);

    // نمایش تغییرات فوری
    if (currentView === "home") renderHome();
    if (currentView === "lessons") renderLessons();
    if (currentView === "lesson") openLesson(currentLesson);
    if (currentView === "flashcards") initFlashcards();

    const bits = [toFa(res.updates.size) + " واژه خوانده شد"];
    if (applied.learned) bits.push(toFa(applied.learned) + " آموخته‌شده");
    if (applied.weak) bits.push(toFa(applied.weak) + " نیاز به تمرین");
    if (applied.cleared) bits.push(toFa(applied.cleared) + " پاک‌شده");

    let msg = "درون‌بری کامل شد: " + bits.join(" · ") + ".";
    if (res.badId) msg += " " + toFa(res.badId) + " سطر شمارهٔ نامعتبر داشت و رد شد.";
    if (res.badStatus) msg += " " + toFa(res.badStatus) + " سطر وضعیت ناشناخته داشت و رد شد.";
    if (res.textMismatch) msg += " " + toFa(res.textMismatch) + " سطر متن کلمه با شماره هم‌خوان نبود (فقط شماره اعمال شد).";

    ioSetStatus(msg, "ok");
  } catch (e) {
    ioSetStatus("درون‌بری انجام نشد: " + (e && e.message ? e.message : String(e)), "err");
  }
}

function wireExcelIO() {
  $("#btnExportAll").addEventListener("click", () => doExport(false));
  $("#btnExportMarked").addEventListener("click", () => doExport(true));

  $("#btnImportPick").addEventListener("click", () => $("#importFile").click());
  $("#importFile").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    // پاک‌کردن مقدار تا انتخاب دوبارهٔ همان فایل هم رویداد بدهد
    e.target.value = "";
    doImportFile(file);
  });
}

/* ============================================================
   اتصال رویدادها و راه‌اندازی
   ============================================================ */
function wireGlobal() {
  // ناوبری
  $$("[data-nav]").forEach((el) => {
    el.addEventListener("click", () => showView(el.dataset.nav));
  });

  // منوی موبایل
  const toggle = $("#navToggle");
  toggle.addEventListener("click", () => {
    const open = toggle.classList.toggle("open");
    $(".main-nav").classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", String(open));
  });

  // دکمه‌های فلش‌کارت
  wireFlashcards();

  // تم و اکسل
  wireTheme();
  wireExcelIO();

  // آزمون
  $("#btnStartQuiz").addEventListener("click", startQuiz);
  $("#btnQuizNext").addEventListener("click", nextQuizQuestion);

  // جستجو
  initSearch();
  $("#btnSearchClear").addEventListener("click", () => {
    $("#searchInput").value = "";
    renderSearch();
    $("#searchInput").focus();
  });

  // بازگشت به درس‌ها
  $("#btnBackLessons").addEventListener("click", () => showView("lessons"));

  // مودال پاک‌کردن
  $("#btnModalCancel").addEventListener("click", () => {
    $("#modalBackdrop").hidden = true;
  });
  $("#btnModalConfirm").addEventListener("click", () => {
    resetProgress();
    $("#modalBackdrop").hidden = true;
  });
  $("#btnResetFooter").addEventListener("click", () => {
    $("#modalBackdrop").hidden = false;
  });

  // میان‌برهای صفحه‌کلید
  document.addEventListener("keydown", (e) => {
    // در آزمون: ۱-۴ برای گزینه‌ها
    if (currentView === "quiz" && !$("#quizRun").hidden && $("#btnQuizNext").hidden) {
      const keys = ["1", "2", "3", "4"];
      if (keys.includes(e.key)) {
        const btns = $$("#quizOptions .quiz-option").filter((b) => !b.disabled);
        const idx = keys.indexOf(e.key);
        if (btns[idx]) btns[idx].click();
      }
      if (e.key === "Enter" && !$("#btnQuizNext").hidden) $("#btnQuizNext").click();
    }
    // فلش‌کارت: ناوبری با جهت
    if (currentView === "flashcards" && fcList.length && $("#fcArea").style.display !== "none") {
      if (e.key === "ArrowLeft") fcNext();
      if (e.key === "ArrowRight") fcPrev();
    }
  });
}

/* اگر کاربر بخواهد پیشرفت را پاک کند (از طریق دکمهٔ پیشرفته) */
window.resetAllProgress = () => {
  $("#modalBackdrop").hidden = false;
};

function init() {
  initSpeech();
  updateStreak();
  renderHeaderProgress();
  wireGlobal();
  renderHome();
  showView("home");
}

/* replay شدن مرور پاسخ‌ها بعد از رفرش */
document.addEventListener("DOMContentLoaded", init);