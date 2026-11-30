import {
  NEW_PER_DAY,
  PASS_SCORE,
  addedLabel,
  answersMatch,
  blankCountFor,
  buildChoices,
  buildSession,
  comparePronunciation,
  emptyStats,
  escapeHtml,
  gradeBlanks,
  isoDate,
  loadProgress,
  pickBlankIndexes,
  recordAttempt,
  saveProgress,
  sentenceParts,
  tokenize,
  wordAt,
} from "./logic.js";

const RATE_KEY = "maeil-english-rate-v1";
const VIEWS = new Set(["home", "listen", "choice", "type", "speak", "pronounce", "progress", "today"]);
const PRACTICE = new Set(["listen", "choice", "type", "speak", "pronounce", "today"]);
const VIEW_TITLE = {
  home: "오늘",
  listen: "듣기",
  choice: "빈칸 고르기",
  type: "빈칸 쓰기",
  speak: "따라 말하기",
  pronounce: "발음 확인",
  progress: "진도",
  today: "오늘의 연습",
};
const MODE_LABEL = {
  listen: "듣기",
  choice: "빈칸 고르기",
  type: "빈칸 쓰기",
  speak: "따라 말하기",
  pronounce: "발음 확인",
};

const nativeAudio = new Audio();
nativeAudio.preload = "auto";
nativeAudio.preservesPitch = true;
const userAudio = new Audio();
let mediaTicket = 0;

const state = {
  ready: false,
  loadError: false,
  skipped: 0,
  expressions: [],
  progress: {},
  view: "home",
  practice: null,
  rate: "1",
  filter: "all",
  levelFilter: 0,
  tagFilter: "",
  banner: "",
  recorder: null,
  stream: null,
  recordingUrl: null,
  recordingFor: null,
  recognition: null,
  listening: false,
  cached: false,
  installPrompt: null,
};

let ignoreHash = false;

function rateNumber() {
  return state.rate === "0.7" ? 0.7 : 1;
}

function viewFromHash(hash) {
  const name = String(hash || "").replace(/^#/, "");
  return VIEWS.has(name) ? name : "home";
}

function navKey(view) {
  if (view === "choice" || view === "type") return "blank";
  if (view === "speak" || view === "pronounce") return "talk";
  if (view === "listen" || view === "progress") return view;
  return "home";
}

function currentItem() {
  const deck = state.practice;
  if (!deck || deck.done) return null;
  return deck.queue[deck.index] || null;
}

function statsFor(id) {
  return state.progress[id] || emptyStats();
}

function freshItem(expr, mode, kind) {
  return { expr, mode, kind: kind || "new", built: false, phase: "ask", marked: false, outcome: null };
}

function startSession(mode) {
  const session = buildSession(state.expressions, state.progress, {
    mode: mode || null,
    online: navigator.onLine,
    level: state.levelFilter || 0,
    tag: state.tagFilter || "",
  });
  state.practice = {
    queue: session.cards.map((card) => freshItem(card.expr, card.mode, card.kind)),
    index: 0,
    done: false,
    mixed: !mode,
    summary: session,
  };
}

function wordPool() {
  const words = [];
  for (const expr of state.expressions) {
    for (const token of tokenize(expr.english)) words.push(token.text);
  }
  return words;
}

function ensureBuilt(item) {
  if (!item || item.built) return;
  item.built = true;
  if (item.mode !== "choice" && item.mode !== "type") return;
  const count = blankCountFor(item.expr.english, item.mode);
  let blanks = pickBlankIndexes(item.expr.english, count);
  if (!blanks.length && tokenize(item.expr.english).length) blanks = [0];
  item.blanks = blanks;
  if (item.mode === "choice" && blanks.length) {
    item.choices = buildChoices(wordAt(item.expr.english, blanks[0]), wordPool());
  }
}

function mark(item, outcome) {
  if (!item || item.marked) return;
  item.marked = true;
  item.outcome = outcome;
  state.progress = recordAttempt(state.progress, item.expr.id, outcome);
}

function abortRecognition() {
  const rec = state.recognition;
  state.recognition = null;
  state.listening = false;
  if (!rec) return;
  rec.onresult = null;
  rec.onerror = null;
  rec.onend = null;
  try {
    rec.abort();
  } catch {
    // Already stopped.
  }
}

function releaseTake() {
  mediaTicket += 1;
  const recorder = state.recorder;
  state.recorder = null;
  if (recorder && recorder.state === "recording") {
    recorder.onstop = () => {
      if (state.stream) {
        state.stream.getTracks().forEach((track) => track.stop());
        state.stream = null;
      }
    };
    try {
      recorder.stop();
    } catch {
      // Already stopped.
    }
  } else if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
  }
  if (state.recordingUrl) URL.revokeObjectURL(state.recordingUrl);
  state.recordingUrl = null;
  state.recordingFor = null;
  userAudio.pause();
}

function cleanupMedia() {
  nativeAudio.pause();
  abortRecognition();
  releaseTake();
}

function openView(view, { fromHash = false, force = false } = {}) {
  if (!VIEWS.has(view)) view = "home";
  if (!force && fromHash && view === state.view && state.ready) return;
  if (!fromHash) {
    const next = `#${view}`;
    if (location.hash !== next) {
      ignoreHash = true;
      location.hash = next;
    }
  }
  cleanupMedia();
  state.view = view;
  state.banner = "";
  if (!state.ready) {
    render();
    return;
  }
  if (state.loadError || !state.expressions.length) {
    state.practice = null;
    render();
    return;
  }
  if (view === "today") startSession(null);
  else if (PRACTICE.has(view)) startSession(view);
  else state.practice = null;
  render();
}

function render() {
  document.getElementById("main").innerHTML = viewHtml();
  const banner = document.getElementById("banner");
  if (banner) {
    banner.hidden = !state.banner;
    banner.textContent = state.banner;
  }
  const title = VIEW_TITLE[state.view] || "오늘";
  document.getElementById("view-title").textContent = title;
  document.title = `${title} · 매일 영어`;
  const active = navKey(state.view);
  document.querySelectorAll(".tabs [data-nav]").forEach((button) => {
    const on = button.dataset.nav === active;
    button.classList.toggle("on", on);
    button.setAttribute("aria-current", on ? "page" : "false");
  });
  paintStatus();
  syncPlayButton();
}

function viewHtml() {
  if (!state.ready) {
    return `<section data-screen="loading" class="panel"><p>표현을 불러오는 중이에요…</p></section>`;
  }
  if (state.loadError || !state.expressions.length) return errorHtml();
  if (state.view === "home") return homeHtml();
  if (state.view === "progress") return progressHtml();
  if (PRACTICE.has(state.view)) return practiceHtml();
  return homeHtml();
}

function errorHtml() {
  return `
    <section data-screen="error" class="panel">
      <h2>표현을 불러오지 못했어요</h2>
      <p>인터넷에 연결한 뒤 다시 시도해 주세요. 한 번 저장된 뒤에는 오프라인에서도 열려요.</p>
      <button type="button" class="primary" data-action="retry">다시 시도</button>
    </section>`;
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 11) return "좋은 아침이에요";
  if (hour < 18) return "오늘도 짧게 해볼까요";
  return "오늘 하루 고생했어요";
}

function totals() {
  const sum = { practiced: 0, correct: 0, missed: 0, total: state.expressions.length };
  for (const expr of state.expressions) {
    const stats = statsFor(expr.id);
    if (stats.seen > 0) sum.practiced += 1;
    sum.correct += stats.correct;
    sum.missed += stats.missed;
  }
  return sum;
}

function homeSummary() {
  return buildSession(state.expressions, state.progress, {
    online: navigator.onLine,
    level: state.levelFilter || 0,
    tag: state.tagFilter || "",
    rng: () => 0.5,
  });
}

function levelsInData() {
  const levels = new Set();
  for (const expr of state.expressions) {
    const level = Number(expr.level);
    if (level >= 1 && level <= 5) levels.add(level);
  }
  return [...levels].sort((a, b) => a - b);
}

function tagsInData() {
  const tags = [];
  for (const expr of state.expressions) {
    for (const tag of expr.tags || []) {
      if (tag && !tags.includes(tag)) tags.push(tag);
    }
  }
  return tags;
}

function homeHtml() {
  const summary = homeSummary();
  const sum = totals();
  const pct = summary.total ? Math.round((summary.learnedCount / summary.total) * 100) : 0;
  const missed = state.expressions
    .map((expr) => ({ expr, stats: statsFor(expr.id) }))
    .filter((row) => row.stats.missed > 0)
    .sort((a, b) => b.stats.missed - a.stats.missed)
    .slice(0, 3);
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  const focused = Boolean(state.levelFilter || state.tagFilter);
  return `
    <section data-screen="home">
      <div class="hero">
        <div class="ring" style="--pct:${pct}"><div><strong>${summary.learnedCount}</strong><span>/ ${summary.total}</span></div></div>
        <div>
          <h2>${greeting()}</h2>
          <p class="quiet">맞히면 다음 복습이 늦어지고, 틀리면 내일 다시 나와요. 새 표현은 하루에 ${NEW_PER_DAY}개까지예요.</p>
        </div>
      </div>
      <div class="stat-row home-stats">
        <div><strong data-count="due">${summary.dueCount}</strong><span>오늘 복습</span></div>
        <div><strong data-count="new">${summary.newCount}</strong><span>새 표현</span></div>
        <div><strong data-count="learned">${summary.learnedCount}</strong><span>익힌 표현</span></div>
      </div>
      ${filterHtml()}
      <button type="button" class="primary block" data-action="goto" data-goto="today">오늘의 연습 시작</button>
      <p class="quiet center">오늘은 복습 ${summary.takenDue}개, 새 표현 ${summary.takenNew}개${focused ? " · 고른 범위만" : ""}</p>
      ${state.skipped ? `<p class="callout">표현 ${state.skipped}개를 읽지 못했어요. data/expressions.json을 확인해 주세요.</p>` : ""}
      ${window.isSecureContext ? "" : `<p class="callout">이 주소는 보안 연결이 아니라서 설치, 녹음, 오프라인 저장이 되지 않아요. https 주소로 열어 주세요.</p>`}
      <div class="mode-list">
        ${modeLink("listen", "듣기", "원어민 소리를 듣고 문장을 확인해요")}
        ${modeLink("choice", "빈칸 고르기", "빠진 단어를 보기에서 골라요")}
        ${modeLink("type", "빈칸 쓰기", "빠진 단어를 직접 적어요")}
        ${modeLink("speak", "따라 말하기", "녹음해서 원어민과 나란히 들어요")}
        ${modeLink("pronounce", "발음 확인", "말한 단어를 맞힘과 놓침으로 표시해요")}
      </div>
      <section class="panel inset">
        <h3>다시 볼 표현</h3>
        ${missed.length ? missed.map((row) => `
          <button type="button" class="link-row" data-action="play-id" data-id="${escapeHtml(row.expr.id)}">
            <span lang="en">${escapeHtml(row.expr.english)}</span>
            <small>${row.stats.missed}번 놓침</small>
          </button>`).join("") : `<p class="quiet">아직 틀린 표현이 없어요.</p>`}
      </section>
      <p class="quiet">맞힌 횟수 ${sum.correct} · 놓친 횟수 ${sum.missed}</p>
      ${standalone ? "" : `<p class="quiet">크롬 메뉴에서 “앱 설치” 또는 “홈 화면에 추가”를 누르면 폰 앱처럼 열려요. 처음 한 번은 인터넷에 연결해 소리를 저장하세요.</p>`}
    </section>`;
}

function filterHtml() {
  const levels = levelsInData();
  const tags = tagsInData();
  if (!levels.length && !tags.length) return "";
  const levelButtons = [`<button type="button" data-action="level" data-level="0" class="${state.levelFilter ? "" : "on"}">전체</button>`]
    .concat(levels.map((level) => (
      `<button type="button" data-action="level" data-level="${level}" class="${state.levelFilter === level ? "on" : ""}">${level}</button>`
    ))).join("");
  const tagButtons = [`<button type="button" class="chip-btn${state.tagFilter ? "" : " on"}" data-action="tag" data-tag="">전체</button>`]
    .concat(tags.map((tag) => (
      `<button type="button" class="chip-btn${state.tagFilter === tag ? " on" : ""}" data-action="tag" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`
    ))).join("");
  return `
    <div class="filters">
      ${levels.length ? `<div class="seg" role="group" aria-label="난이도">${levelButtons}</div>` : ""}
      ${tags.length ? `<div class="tag-row" role="group" aria-label="태그">${tagButtons}</div>` : ""}
    </div>`;
}

function modeLink(view, title, text) {
  return `<button type="button" class="mode" data-action="goto" data-goto="${view}"><strong>${title}</strong><span>${text}</span></button>`;
}

function progressHtml() {
  const sum = totals();
  const rows = filteredRows();
  return `
    <section data-screen="progress">
      <div class="stat-row">
        <div><strong>${sum.practiced}</strong><span>연습한 표현</span></div>
        <div><strong>${sum.correct}</strong><span>맞힘</span></div>
        <div><strong>${sum.missed}</strong><span>놓침</span></div>
      </div>
      <div class="seg" role="group" aria-label="필터">
        ${filterButton("all", "전체")}
        ${filterButton("missed", "놓친 것")}
        ${filterButton("unseen", "아직 안 본 것")}
      </div>
      <div class="list">
        ${rows.length ? rows.map(progressRow).join("") : `<p class="quiet">해당하는 표현이 없어요.</p>`}
      </div>
      <button type="button" class="ghost danger" data-action="reset">기록 지우기</button>
    </section>`;
}

function filterButton(id, label) {
  return `<button type="button" data-action="filter" data-filter="${id}" class="${state.filter === id ? "on" : ""}">${label}</button>`;
}

function filteredRows() {
  const rows = state.expressions.map((expr) => ({ expr, stats: statsFor(expr.id) }));
  if (state.filter === "missed") return rows.filter((row) => row.stats.missed > 0);
  if (state.filter === "unseen") return rows.filter((row) => row.stats.seen === 0);
  return rows;
}

function progressRow(row) {
  const { expr, stats } = row;
  return `
    <article class="row${stats.missed ? " missed-row" : ""}">
      <div>
        <p class="row-en" lang="en">${escapeHtml(expr.english)}</p>
        <p class="row-ko">${escapeHtml(expr.korean)}</p>
        <p class="quiet">본 ${stats.seen} · 맞힘 ${stats.correct} · 놓침 ${stats.missed} · ${escapeHtml(dueLabel(stats))} · ${escapeHtml(addedLabel(expr.added))}</p>
      </div>
      <button type="button" data-action="play-id" data-id="${escapeHtml(expr.id)}" aria-label="${escapeHtml(expr.english)} 듣기">듣기</button>
    </article>`;
}

function dueLabel(stats) {
  if (!stats?.due) return "아직 안 배움";
  const today = isoDate(new Date());
  if (stats.due <= today) return "오늘 복습";
  const [year, month, day] = stats.due.split("-");
  const sameYear = String(new Date().getFullYear()) === year;
  return sameYear ? `다음 복습 ${Number(month)}월 ${Number(day)}일` : `다음 복습 ${year}년 ${Number(month)}월 ${Number(day)}일`;
}

function practiceHtml() {
  const deck = state.practice;
  if (!deck) {
    return `<section data-screen="error" class="panel"><h2>표현이 없어요</h2><p>data/expressions.json을 확인해 주세요.</p></section>`;
  }
  if (!deck.queue.length) {
    return `
      <section data-screen="empty" class="panel">
        <h2>오늘 연습할 표현이 없어요</h2>
        <p>복습 날이 된 표현과, 아직 안 본 새 표현이 여기에 모여요. 범위를 바꾸거나 내일 다시 열어 주세요.</p>
        <button type="button" class="primary block" data-action="goto" data-goto="home">홈으로</button>
      </section>`;
  }
  if (deck.done) return doneHtml(deck);
  const item = deck.queue[deck.index];
  ensureBuilt(item);
  return `
    <section data-screen="practice" data-mode="${item.mode}" data-id="${escapeHtml(item.expr.id)}">
      ${modeSwitchHtml()}
      ${deckBar(deck, item)}
      ${cardHtml(item)}
      ${extraHtml(item)}
      ${pager(deck)}
    </section>`;
}

function modeSwitchHtml() {
  if (state.practice?.mixed) return "";
  if (state.view === "choice" || state.view === "type") {
    return `<div class="seg" role="group" aria-label="빈칸 방식">
      <button type="button" data-action="goto" data-goto="choice" class="${state.view === "choice" ? "on" : ""}">고르기</button>
      <button type="button" data-action="goto" data-goto="type" class="${state.view === "type" ? "on" : ""}">직접 입력</button>
    </div>`;
  }
  if (state.view === "speak" || state.view === "pronounce") {
    return `<div class="seg" role="group" aria-label="말하기 방식">
      <button type="button" data-action="goto" data-goto="speak" class="${state.view === "speak" ? "on" : ""}">녹음 비교</button>
      <button type="button" data-action="goto" data-goto="pronounce" class="${state.view === "pronounce" ? "on" : ""}">발음 확인</button>
    </div>`;
  }
  return "";
}

function deckBar(deck, item) {
  const total = deck.queue.length;
  const current = Math.min(deck.index + 1, total);
  const pct = total ? Math.round((deck.index / total) * 100) : 0;
  return `
    <div class="deck-bar">
      <div class="deck-label">
        <strong>${current} / ${total}</strong>
        ${deck.mixed ? `<span class="chip">${MODE_LABEL[item.mode]}</span>` : ""}
      </div>
      <button type="button" class="text-btn" data-action="shuffle">${deck.mixed ? "다시 뽑기" : "다시 섞기"}</button>
    </div>
    <div class="meter" aria-hidden="true"><span style="width:${pct}%"></span></div>`;
}

function cardHtml(item) {
  const expr = item.expr;
  const hideExtra = ((item.mode === "choice" || item.mode === "type") && item.phase !== "result")
    || (item.mode === "pronounce" && !item.pronounce);
  const showPlayer = item.mode !== "speak";
  return `
    <article class="card">
      ${badgeHtml(expr)}
      <p class="korean">${escapeHtml(expr.korean)}</p>
      ${englishBlock(item)}
      ${hideExtra ? "" : extraInfo(expr)}
      ${showPlayer ? playerHtml(item.mode === "listen" ? "듣기" : "문장 듣기") : ""}
    </article>`;
}

function badgeHtml(expr) {
  const stats = statsFor(expr.id);
  const bits = [];
  if (Number(expr.level) >= 1 && Number(expr.level) <= 5) bits.push(`<span class="chip">Lv.${Number(expr.level)}</span>`);
  if (!stats.due) bits.push(`<span class="chip new">새 표현</span>`);
  else if (stats.due <= isoDate(new Date())) bits.push(`<span class="chip miss">오늘 복습</span>`);
  if (stats.missed > 0) bits.push(`<span class="chip miss">${stats.missed}번 놓침</span>`);
  return `<div class="badges">${bits.join("")}<span class="added">${escapeHtml(addedLabel(expr.added))}</span></div>`;
}

function englishBlock(item) {
  const showGap = (item.mode === "choice" || item.mode === "type") && item.phase !== "result" && item.blanks?.length;
  if (!showGap) return `<p class="english" lang="en">${escapeHtml(item.expr.english)}</p>`;
  const html = sentenceParts(item.expr.english, item.blanks).map((part) => {
    if (part.type === "blank") return `<span class="gap"><span class="sr-only">빈칸</span></span>`;
    return escapeHtml(part.text);
  }).join("");
  return `<p class="english" lang="en">${html}</p>`;
}

function extraInfo(expr) {
  return `
    ${expr.example ? `<p class="example"><span>예문</span><span lang="en">${escapeHtml(expr.example)}</span></p>` : ""}
    ${expr.notes ? `<p class="notes">${escapeHtml(expr.notes)}</p>` : ""}`;
}

function playerHtml(label) {
  return `<div class="player"><button type="button" class="play" data-action="play">${label}</button>${speedHtml()}</div>`;
}

function speedHtml() {
  return `
    <div class="seg" role="group" aria-label="재생 속도">
      <button type="button" data-action="rate" data-rate="1" class="${state.rate === "1" ? "on" : ""}">보통</button>
      <button type="button" data-action="rate" data-rate="0.7" class="${state.rate === "0.7" ? "on" : ""}">천천히</button>
    </div>`;
}

function extraHtml(item) {
  if (item.mode === "listen") return listenExtra(item);
  if (item.mode === "choice") return choiceExtra(item);
  if (item.mode === "type") return typeExtra(item);
  if (item.mode === "speak") return speakExtra(item);
  if (item.mode === "pronounce") return pronounceExtra(item);
  return "";
}

function listenExtra(item) {
  if (item.phase === "result") {
    const line = item.outcome === "correct"
      ? "맞았어요. 다음 복습까지 간격이 늘어났어요."
      : "아쉬워요. 내일 다시 짧게 복습해요.";
    return `<p class="quiet">${line}</p>`;
  }
  return `
    <p class="quiet">이 표현이 익숙한가요?</p>
    <div class="judge">
      <button type="button" class="ghost" data-action="judge" data-outcome="missed">아직 몰라요</button>
      <button type="button" class="ghost good-btn" data-action="judge" data-outcome="correct">알아요</button>
    </div>`;
}

function choiceExtra(item) {
  const expected = wordAt(item.expr.english, item.blanks[0]);
  const buttons = (item.choices || []).map((choice, index) => {
    let cls = "choice";
    if (item.phase === "result") {
      if (answersMatch(choice, expected)) cls += " good";
      else if (index === item.picked) cls += " bad";
    }
    const disabled = item.phase === "result" ? "disabled" : "";
    return `<button type="button" class="${cls}" data-action="choose" data-index="${index}" ${disabled}>${escapeHtml(choice)}</button>`;
  }).join("");
  const note = item.phase === "result"
    ? (item.gradeOk
      ? `<p class="quiet good-text">정답이에요.</p>`
      : `<p class="quiet bad-text">아쉬워요. 정답은 “${escapeHtml(expected)}”이에요.</p>`)
    : `<p class="quiet">빈칸에 들어갈 말을 골라 주세요. 문장 듣기로 전체를 들을 수 있어요.</p>`;
  return `${note}<div class="choices">${buttons}</div><button type="button" class="text-btn" data-action="reroll">다른 단어 가리기</button>`;
}

function typeExtra(item) {
  if (item.phase === "result") {
    const lines = (item.details || []).map((detail) => (
      detail.ok
        ? `<li>맞았어요: ${escapeHtml(detail.expected)}</li>`
        : `<li>정답은 “${escapeHtml(detail.expected)}”이에요.</li>`
    )).join("");
    return `
      <p class="quiet ${item.gradeOk ? "good-text" : "bad-text"}">${item.gradeOk ? "정답이에요." : "다시 확인해 보세요."}</p>
      <ul class="grade-list">${lines}</ul>
      <button type="button" class="text-btn" data-action="reroll">다른 단어 가리기</button>`;
  }
  const count = item.blanks.length;
  const fields = item.blanks.map((_, index) => `
    <label class="field">
      <span>${count > 1 ? `${index + 1}번 빈칸` : "빈칸"}</span>
      <input name="blank" lang="en" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="영어 단어">
    </label>`).join("");
  return `
    <p class="quiet">빈칸에 들어갈 영어를 적어 주세요. 문장 듣기로 전체를 들을 수 있어요.</p>
    <form>
      ${fields}
      <div class="form-actions">
        <button type="button" class="text-btn" data-action="reroll">다른 단어 가리기</button>
        <button type="submit" class="primary">확인</button>
      </div>
    </form>`;
}

function speakExtra(item) {
  const recording = state.recorder && state.recorder.state === "recording" && state.recordingFor === item.expr.id;
  const hasTake = Boolean(state.recordingUrl && state.recordingFor === item.expr.id);
  return `
    ${speedHtml()}
    <div class="compare">
      <button type="button" class="ghost" data-action="play">원어민</button>
      <button type="button" class="ghost" data-action="play-user" ${hasTake ? "" : "disabled"}>내 목소리</button>
    </div>
    <button type="button" class="record${recording ? " live" : ""}" data-action="record">${recording ? "녹음 중지" : "녹음하기"}</button>
    <p class="quiet">${hasTake ? "원어민 소리와 내 목소리를 번갈아 들어 보세요." : "원어민을 들은 다음, 같은 문장을 녹음해 보세요. 인터넷 없이도 돼요."}</p>`;
}

function pronounceExtra(item) {
  const supported = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  const offline = !navigator.onLine;
  const result = item.pronounce;
  const words = result
    ? result.words.map((word) => `<span class="word ${word.match ? "ok" : "miss"}" lang="en">${escapeHtml(word.word)}</span>`).join("")
    : "";
  return `
    ${offline ? `<p class="callout">오프라인 상태예요. 발음 확인은 인터넷이 필요해요. 안드로이드 크롬에서 온라인일 때 사용해 주세요. 듣기, 빈칸, 녹음은 그대로 쓸 수 있어요.</p>` : ""}
    ${supported ? "" : `<p class="callout">이 브라우저는 음성 인식을 지원하지 않아요. 안드로이드 폰의 크롬에서 열어 주세요.</p>`}
    ${result ? `
      <div class="score ${result.score >= PASS_SCORE ? "good" : "bad"}"><strong>${result.score}</strong><span>점</span></div>
      <p class="words">${words}</p>
      <p class="quiet">들은 말: <span lang="en">${escapeHtml(result.transcript)}</span></p>
      <p class="quiet">${result.matched}/${result.total} 단어를 맞혔어요. ${result.score >= PASS_SCORE ? "잘했어요." : "빨간 단어를 다시 읽어 보세요."}</p>
    ` : `<p class="quiet">문장을 소리 내어 읽으면 맞힌 단어와 놓친 단어를 표시해요. ${PASS_SCORE}점 이상이면 맞힌 것으로 기록해요. 인식이 빗나갈 때도 있어요.</p>`}
    <button type="button" class="primary block" data-action="pronounce" ${!supported || offline || state.listening ? "disabled" : ""}>
      ${state.listening ? "듣는 중…" : result ? "다시 말하기" : "말하고 확인"}
    </button>`;
}

function pager(deck) {
  const last = deck.index >= deck.queue.length - 1;
  return `
    <div class="pager">
      <button type="button" class="ghost" data-action="prev" ${deck.index === 0 ? "disabled" : ""}>이전</button>
      <button type="button" class="primary" data-action="next">${last ? "마치기" : "다음"}</button>
    </div>`;
}

function doneHtml(deck) {
  const graded = deck.queue.filter((item) => item.outcome === "correct" || item.outcome === "missed");
  const correct = graded.filter((item) => item.outcome === "correct").length;
  const body = graded.length
    ? `${deck.queue.length}문제 중 ${graded.length}문제를 채점했고, ${correct}개 맞았어요.`
    : `${deck.queue.length}개 표현을 끝까지 봤어요.`;
  return `
    <section data-screen="done" class="panel">
      <h2>${deck.mixed ? "오늘 연습 끝" : "한 바퀴 끝"}</h2>
      <p>${body}</p>
      <button type="button" class="primary block" data-action="shuffle">한 번 더</button>
      <button type="button" class="ghost" data-action="goto" data-goto="home">홈으로</button>
    </section>`;
}

function showBanner(text) {
  state.banner = text || "";
  const el = document.getElementById("banner");
  if (!el) return;
  el.hidden = !state.banner;
  el.textContent = state.banner;
}

function syncPlayButton() {
  const playing = Boolean(nativeAudio.getAttribute("data-src") && !nativeAudio.paused && !nativeAudio.ended);
  document.querySelectorAll("[data-action='play']").forEach((button) => {
    button.classList.toggle("is-playing", playing);
  });
}

async function playNative(expr) {
  if (!expr) return;
  mediaTicket += 1;
  userAudio.pause();
  const url = new URL(`audio/${expr.id}.mp3`, document.baseURI).href;
  if (nativeAudio.getAttribute("data-src") !== url) {
    nativeAudio.src = url;
    nativeAudio.setAttribute("data-src", url);
  } else {
    try {
      nativeAudio.currentTime = 0;
    } catch {
      // Metadata may not be ready yet.
    }
  }
  nativeAudio.playbackRate = rateNumber();
  nativeAudio.preservesPitch = true;
  try {
    await nativeAudio.play();
    showBanner("");
  } catch {
    showBanner("소리를 재생하지 못했어요. 온라인에서 한 번 연 다음 다시 열어 주세요.");
  }
}

function setRate(rate) {
  state.rate = rate === "0.7" ? "0.7" : "1";
  nativeAudio.playbackRate = rateNumber();
  nativeAudio.preservesPitch = true;
  localStorage.setItem(RATE_KEY, state.rate);
  document.querySelectorAll("[data-action='rate']").forEach((button) => {
    button.classList.toggle("on", button.dataset.rate === state.rate);
  });
}

async function playUser() {
  if (!state.recordingUrl) return;
  const url = state.recordingUrl;
  const ticket = mediaTicket;
  nativeAudio.pause();
  userAudio.src = url;
  try {
    await userAudio.play();
  } catch {
    if (ticket !== mediaTicket || state.recordingUrl !== url) return;
    showBanner("내 녹음을 재생하지 못했어요. 다시 녹음해 주세요.");
  }
}

async function toggleRecord(item) {
  if (!item) return;
  if (state.recorder && state.recorder.state === "recording") {
    state.recorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    showBanner("이 브라우저는 녹음을 지원하지 않아요. 안드로이드 크롬을 써 주세요.");
    return;
  }
  nativeAudio.pause();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    showBanner("마이크를 쓸 수 없어요. 주소창의 자물쇠에서 마이크를 허용해 주세요.");
    return;
  }
  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => {
    try {
      return MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  });
  let recorder;
  try {
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    showBanner("이 브라우저에서는 녹음을 시작하지 못했어요.");
    return;
  }
  const chunks = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size) chunks.push(event.data);
  };
  recorder.onstop = () => {
    stream.getTracks().forEach((track) => track.stop());
    if (state.stream === stream) state.stream = null;
    const blob = new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" });
    if (state.recordingUrl) URL.revokeObjectURL(state.recordingUrl);
    state.recordingUrl = URL.createObjectURL(blob);
    state.recordingFor = item.expr.id;
    if (state.recorder === recorder) state.recorder = null;
    mark(item, "seen");
    render();
  };
  state.stream = stream;
  state.recorder = recorder;
  state.recordingFor = item.expr.id;
  recorder.start();
  state.banner = "";
  render();
}

function startPronounce(item) {
  if (!item) return;
  if (!navigator.onLine) {
    state.banner = "오프라인 상태예요. 발음 확인은 인터넷이 필요해요. 안드로이드 크롬에서 온라인일 때 사용해 주세요.";
    render();
    return;
  }
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) {
    state.banner = "이 브라우저는 음성 인식을 지원하지 않아요. 안드로이드 폰의 크롬에서 열어 주세요.";
    render();
    return;
  }
  abortRecognition();
  const rec = new Ctor();
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 5;
  rec.continuous = false;
  state.recognition = rec;
  let gotResult = false;
  rec.onresult = (event) => {
    gotResult = true;
    const alternatives = event.results[0];
    let best = null;
    for (let index = 0; index < alternatives.length; index += 1) {
      const transcript = alternatives[index].transcript;
      const compared = comparePronunciation(item.expr.english, transcript);
      if (!best || compared.score > best.score) best = { ...compared, transcript };
    }
    item.pronounce = best;
    item.phase = "result";
    item.marked = false;
    mark(item, best.score >= PASS_SCORE ? "correct" : "missed");
    state.listening = false;
    render();
  };
  rec.onerror = (event) => {
    if (state.recognition !== rec || event.error === "aborted") return;
    gotResult = true;
    state.listening = false;
    const code = event.error;
    if (code === "network" || !navigator.onLine) {
      state.banner = "음성 인식 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요. 발음 확인만 온라인이 필요해요.";
    } else if (code === "not-allowed" || code === "service-not-allowed") {
      state.banner = "마이크 권한이 필요해요. 브라우저 설정에서 마이크를 허용해 주세요.";
    } else if (code === "no-speech") {
      state.banner = "음성이 들리지 않았어요. 마이크에 가깝게 다시 말해 주세요.";
    } else if (code === "audio-capture") {
      state.banner = "마이크를 찾지 못했어요. 안드로이드 크롬에서 마이크를 허용해 주세요.";
    } else {
      state.banner = "음성 인식을 시작하지 못했어요. 인터넷에 연결된 안드로이드 크롬인지 확인해 주세요.";
    }
    render();
  };
  rec.onend = () => {
    if (state.recognition !== rec) return;
    state.listening = false;
    if (!gotResult) {
      state.banner = "말이 들리지 않아 끝냈어요. 다시 말해 주세요.";
      render();
    }
  };
  try {
    rec.start();
    state.listening = true;
    state.banner = "";
    render();
  } catch {
    state.listening = false;
    state.banner = "음성 인식을 시작하지 못했어요. 잠시 뒤에 다시 눌러 주세요.";
    render();
  }
}

function gradeChoice(index) {
  const item = currentItem();
  if (!item || item.phase === "result" || !item.choices) return;
  const expected = wordAt(item.expr.english, item.blanks[0]);
  item.picked = index;
  item.phase = "result";
  item.gradeOk = answersMatch(item.choices[index], expected);
  mark(item, item.gradeOk ? "correct" : "missed");
  render();
}

function gradeType(form) {
  const item = currentItem();
  if (!item || item.phase === "result" || !item.blanks) return;
  const typed = [...form.querySelectorAll("input")].map((input) => input.value);
  const expected = item.blanks.map((index) => wordAt(item.expr.english, index));
  const grade = gradeBlanks(expected, typed);
  item.details = grade.details;
  item.phase = "result";
  item.gradeOk = grade.ok;
  mark(item, grade.ok ? "correct" : "missed");
  render();
}

function judge(outcome) {
  const item = currentItem();
  if (!item || item.marked) return;
  mark(item, outcome);
  item.phase = "result";
  render();
}

function reroll() {
  const item = currentItem();
  if (!item) return;
  item.built = false;
  item.blanks = null;
  item.choices = null;
  item.phase = "ask";
  item.picked = null;
  item.details = null;
  item.marked = false;
  state.banner = "";
  ensureBuilt(item);
  render();
}

function go(delta) {
  const deck = state.practice;
  if (!deck || deck.done) return;
  const item = deck.queue[deck.index];
  if (delta < 0) {
    if (deck.index === 0) return;
    cleanupMedia();
    state.banner = "";
    deck.index -= 1;
    render();
    return;
  }
  if (item && item.mode === "listen" && !item.marked) mark(item, "seen");
  cleanupMedia();
  state.banner = "";
  if (deck.index >= deck.queue.length - 1) deck.done = true;
  else deck.index += 1;
  render();
}

function shuffleDeck() {
  cleanupMedia();
  state.banner = "";
  if (state.view === "today" || state.practice?.mixed) startSession(null);
  else startSession(state.view);
  render();
}

function resetProgress() {
  if (!confirm("연습 기록을 지울까요? 표현과 소리는 그대로 남아요.")) return;
  state.progress = {};
  saveProgress({});
  render();
}

async function retryLoad() {
  state.ready = false;
  state.loadError = false;
  render();
  await loadExpressions();
  state.ready = true;
  openView(state.view, { force: true, fromHash: true });
}

function handleNav(button) {
  const key = button.dataset.nav;
  let view = key;
  if (key === "blank") view = state.view === "type" ? "type" : "choice";
  if (key === "talk") view = state.view === "pronounce" ? "pronounce" : "speak";
  if (key === "home") view = "home";
  if (view === state.view) return;
  openView(view);
}

function onClick(event) {
  const nav = event.target.closest("[data-nav]");
  if (nav) {
    handleNav(nav);
    return;
  }
  const button = event.target.closest("[data-action], [data-goto]");
  if (!button || !document.getElementById("main").contains(button)) return;
  const action = button.dataset.action || (button.dataset.goto ? "goto" : "");
  if (action === "play") playNative(currentItem()?.expr);
  else if (action === "play-id") playNative(state.expressions.find((expr) => expr.id === button.dataset.id));
  else if (action === "play-user") playUser();
  else if (action === "rate") setRate(button.dataset.rate);
  else if (action === "next") go(1);
  else if (action === "prev") go(-1);
  else if (action === "shuffle") shuffleDeck();
  else if (action === "goto" && button.dataset.goto !== state.view) openView(button.dataset.goto);
  else if (action === "choose") gradeChoice(Number(button.dataset.index));
  else if (action === "reroll") reroll();
  else if (action === "judge") judge(button.dataset.outcome);
  else if (action === "record") toggleRecord(currentItem());
  else if (action === "pronounce") startPronounce(currentItem());
  else if (action === "retry") retryLoad();
  else if (action === "reset") resetProgress();
  else if (action === "filter") {
    state.filter = button.dataset.filter || "all";
    render();
  } else if (action === "level") {
    state.levelFilter = Number(button.dataset.level) || 0;
    render();
  } else if (action === "tag") {
    state.tagFilter = button.dataset.tag || "";
    render();
  }
}

function paintStatus() {
  const el = document.getElementById("net");
  const bar = document.getElementById("offline-bar");
  if (!el || !bar) return;
  if (!navigator.onLine) {
    el.textContent = "오프라인";
    el.classList.add("off");
    bar.hidden = false;
    return;
  }
  el.classList.remove("off");
  bar.hidden = true;
  if (!("serviceWorker" in navigator)) el.textContent = "온라인";
  else el.textContent = state.cached ? "저장됨" : "저장 중";
}

function signature(list) {
  return JSON.stringify(list.map((expr) => [
    expr.id,
    expr.english,
    expr.korean,
    expr.added,
    expr.example || "",
    expr.notes || "",
    expr.level || "",
    (expr.tags || []).join("\n"),
  ]));
}

async function refreshData() {
  try {
    const response = await fetch("data/expressions.json", { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    const next = (data.expressions || []).filter((item) => item && item.id && item.english && item.korean);
    if (signature(next) === signature(state.expressions)) return;
    const bar = document.getElementById("update-bar");
    bar.hidden = false;
    bar.querySelector("p").textContent = "새 표현이 있어요. 새로고침하면 반영돼요.";
  } catch {
    // Keep the set already on screen.
  }
}

async function loadExpressions() {
  try {
    const response = await fetch("data/expressions.json");
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    if (!Array.isArray(data.expressions)) throw new Error("shape");
    const expressions = [];
    let skipped = 0;
    for (const item of data.expressions) {
      if (item && item.id && item.english && item.korean) expressions.push(item);
      else skipped += 1;
    }
    state.expressions = expressions;
    state.skipped = skipped;
    state.loadError = expressions.length === 0;
  } catch {
    state.loadError = true;
    state.expressions = [];
  }
}

async function installApp() {
  if (!state.installPrompt) return;
  state.installPrompt.prompt();
  await state.installPrompt.userChoice;
  state.installPrompt = null;
  document.getElementById("install").hidden = true;
}

function registerSW() {
  if (!("serviceWorker" in navigator)) {
    paintStatus();
    return;
  }
  let hadController = Boolean(navigator.serviceWorker.controller);
  const bootedAt = Date.now();
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) {
      hadController = true;
      state.cached = true;
      paintStatus();
      return;
    }
    const early = Date.now() - bootedAt < 4000;
    if (early || state.view === "home") location.reload();
    else {
      const bar = document.getElementById("update-bar");
      bar.hidden = false;
      bar.querySelector("p").textContent = "새 표현이 준비됐어요. 편할 때 새로고침해 주세요.";
    }
  });
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((registration) => {
    state.cached = Boolean(navigator.serviceWorker.controller);
    paintStatus();
    registration.update();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") registration.update();
    });
  }).catch(() => {
    paintStatus();
  });
  navigator.serviceWorker.ready.then(() => {
    state.cached = true;
    paintStatus();
  });
}

function bind() {
  document.getElementById("app").addEventListener("click", onClick);
  document.getElementById("main").addEventListener("submit", (event) => {
    event.preventDefault();
    gradeType(event.target);
  });
  document.getElementById("install").addEventListener("click", installApp);
  document.getElementById("reload-app").addEventListener("click", () => location.reload());
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.installPrompt = event;
    document.getElementById("install").hidden = false;
  });
  window.addEventListener("hashchange", () => {
    if (ignoreHash) {
      ignoreHash = false;
      return;
    }
    openView(viewFromHash(location.hash), { fromHash: true });
  });
  nativeAudio.addEventListener("play", syncPlayButton);
  nativeAudio.addEventListener("pause", syncPlayButton);
  nativeAudio.addEventListener("ended", syncPlayButton);
  nativeAudio.addEventListener("error", () => {
    if (!nativeAudio.getAttribute("data-src")) return;
    showBanner("소리 파일을 불러오지 못했어요. 온라인에서 한 번 연 다음 다시 열어 주세요.");
  });
}

async function boot() {
  bind();
  state.progress = loadProgress();
  state.rate = localStorage.getItem(RATE_KEY) === "0.7" ? "0.7" : "1";
  if (!location.hash) history.replaceState(null, "", "#home");
  state.view = viewFromHash(location.hash);
  state.ready = false;
  render();
  await loadExpressions();
  state.ready = true;
  openView(state.view, { force: true, fromHash: true });
  registerSW();
  window.addEventListener("online", () => {
    paintStatus();
    refreshData();
    if (state.view === "pronounce" || currentItem()?.mode === "pronounce") render();
  });
  window.addEventListener("offline", () => {
    paintStatus();
    if (state.view === "pronounce" || currentItem()?.mode === "pronounce") render();
  });
}

window.__study = {
  get state() {
    return state;
  },
  current: currentItem,
  playNative,
  nativeAudio,
  userAudio,
  wordAt,
  NEW_PER_DAY,
  buildSession,
};

boot();
