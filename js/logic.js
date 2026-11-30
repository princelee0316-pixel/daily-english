// Pure study rules: blanks, scoring, spaced repetition, and saved progress.
// No DOM here, so the daily behavior can be tested without a browser.

export const PROGRESS_KEY = "maeil-english-progress-v1";
export const PASS_SCORE = 80;
export const INTERVALS = [1, 3, 7, 16, 35];
export const NEW_PER_DAY = 10;
export const SESSION_LIMIT = 25;
const INTERVAL_GROWTH = 2.2;

const FALLBACK_WORDS = [
  "today",
  "really",
  "here",
  "very",
  "time",
  "want",
  "good",
  "this",
  "that",
  "with",
  "from",
  "your",
  "have",
  "like",
  "please",
  "water",
];

const MIX_ONLINE = [
  "listen",
  "listen",
  "listen",
  "choice",
  "choice",
  "choice",
  "type",
  "type",
  "speak",
  "speak",
  "pronounce",
  "pronounce",
];

const MIX_OFFLINE = [
  "listen",
  "listen",
  "listen",
  "choice",
  "choice",
  "choice",
  "type",
  "type",
  "speak",
  "speak",
];

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function normalizeWord(word) {
  return String(word ?? "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9']/g, "")
    .replace(/'/g, "");
}

export function tokenize(sentence) {
  const tokens = [];
  const re = /[A-Za-z]+(?:['’][A-Za-z]+)?/g;
  let match;
  while ((match = re.exec(sentence))) {
    tokens.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

export function wordAt(sentence, index) {
  return tokenize(sentence)[index]?.text || "";
}

function shuffleInPlace(items, rng) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function pickBlankIndexes(sentence, count, rng = Math.random) {
  const indexes = tokenize(sentence).map((_, index) => index);
  shuffleInPlace(indexes, rng);
  const n = Math.max(0, Math.min(count, indexes.length));
  return indexes.slice(0, n).sort((a, b) => a - b);
}

export function blankCountFor(sentence, mode, rng = Math.random) {
  const total = tokenize(sentence).length;
  if (total <= 1) return 1;
  if (mode !== "type") return 1;
  if (total >= 5 && rng() < 0.5) return 2;
  return 1;
}

export function sentenceParts(sentence, blankIndexes) {
  const tokens = tokenize(sentence);
  const blanks = new Set(blankIndexes);
  const parts = [];
  let cursor = 0;
  tokens.forEach((token, index) => {
    if (token.start > cursor) {
      parts.push({ type: "text", text: sentence.slice(cursor, token.start) });
    }
    if (blanks.has(index)) {
      parts.push({ type: "blank", answer: token.text, index });
    } else {
      parts.push({ type: "text", text: token.text });
    }
    cursor = token.end;
  });
  if (cursor < sentence.length) {
    parts.push({ type: "text", text: sentence.slice(cursor) });
  }
  return parts;
}

function matchCase(answer, word) {
  const raw = String(word);
  if (!raw) return raw;
  const startsUpper = answer[0] === answer[0]?.toUpperCase() && answer[0] !== answer[0]?.toLowerCase();
  if (startsUpper) return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  return raw.charAt(0).toLowerCase() + raw.slice(1);
}

export function buildChoices(answer, pool, rng = Math.random) {
  const answerNorm = normalizeWord(answer);
  const seen = new Set([answerNorm]);
  const bag = [];
  const order = shuffleInPlace(pool.concat(FALLBACK_WORDS), rng);
  for (const word of order) {
    const norm = normalizeWord(word);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    bag.push(matchCase(answer, word));
    if (bag.length === 3) break;
  }
  return shuffleInPlace([answer, ...bag], rng);
}

export function answersMatch(input, expected) {
  const got = normalizeWord(input);
  const want = normalizeWord(expected);
  return got.length > 0 && got === want;
}

export function gradeBlanks(expectedWords, typedWords) {
  const details = expectedWords.map((expected, index) => {
    const typed = typedWords[index] || "";
    return { expected, typed, ok: answersMatch(typed, expected) };
  });
  return { ok: details.length > 0 && details.every((detail) => detail.ok), details };
}

export function comparePronunciation(target, heard) {
  const tokens = tokenize(target);
  const heardWords = String(heard ?? "")
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);
  let cursor = 0;
  const words = tokens.map((token) => {
    const found = heardWords.indexOf(normalizeWord(token.text), cursor);
    const match = found !== -1;
    if (match) cursor = found + 1;
    return { word: token.text, match };
  });
  const matched = words.filter((word) => word.match).length;
  const total = words.length;
  const score = total === 0 ? 0 : Math.round((matched / total) * 100);
  return { words, matched, total, score };
}

export function daysBetween(isoDate, today = new Date()) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return 30;
  const [year, month, day] = isoDate.split("-").map(Number);
  const added = new Date(year, month - 1, day);
  const now = new Date(today);
  now.setHours(0, 0, 0, 0);
  added.setHours(0, 0, 0, 0);
  return Math.round((now - added) / 86400000);
}

export function addedLabel(isoDate, today = new Date()) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "";
  const days = daysBetween(isoDate, today);
  if (days <= 0) return "오늘 추가";
  if (days === 1) return "어제 추가";
  if (days < 14) return `${days}일 전에 추가`;
  const [year, month, day] = isoDate.split("-");
  return `${year}년 ${Number(month)}월 ${Number(day)}일 추가`;
}

export function emptyStats() {
  return { seen: 0, correct: 0, missed: 0, interval: 0, reps: 0, due: "", firstSeen: "" };
}

export function isoDate(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(iso, days) {
  const [year, month, day] = String(iso).split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return isoDate(date);
}

function validIso(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function intervalFromHistory(stats) {
  if ((stats.missed || 0) > (stats.correct || 0)) return 1;
  const steps = Math.min(stats.correct || 0, INTERVALS.length);
  if (steps <= 0) return 1;
  return INTERVALS[steps - 1];
}

export function growInterval(current) {
  const interval = cleanCount(current);
  for (const step of INTERVALS) {
    if (step > interval) return step;
  }
  return Math.max(INTERVALS[INTERVALS.length - 1], Math.round((interval || 1) * INTERVAL_GROWTH));
}

// Old saves only have seen, correct, and missed. Graded cards become due today
// so the new schedule can take over. Ungraded or unknown cards stay new.
export function normalizeStats(stats, today = new Date()) {
  const seen = cleanCount(stats?.seen);
  const correct = cleanCount(stats?.correct);
  const missed = cleanCount(stats?.missed);
  let interval = cleanCount(stats?.interval);
  let reps = cleanCount(stats?.reps);
  let due = validIso(stats?.due);
  const firstSeen = validIso(stats?.firstSeen);
  const graded = correct + missed > 0;
  if (!due && graded) {
    interval = interval || intervalFromHistory({ correct, missed });
    if (!reps && correct > 0 && missed <= correct) reps = 1;
    due = isoDate(today);
  }
  if (due && !interval) interval = 1;
  return { seen, correct, missed, interval, reps, due, firstSeen };
}

export function scheduleReview(stats, outcome, today = new Date()) {
  const prev = normalizeStats(stats, today);
  const todayIso = isoDate(today);
  if (outcome !== "correct" && outcome !== "missed") {
    return { ...prev, seen: prev.seen + 1 };
  }
  const correct = outcome === "correct";
  const interval = correct ? growInterval(prev.interval) : 1;
  return {
    seen: prev.seen + 1,
    correct: prev.correct + (correct ? 1 : 0),
    missed: prev.missed + (outcome === "missed" ? 1 : 0),
    interval,
    reps: correct ? prev.reps + 1 : 0,
    due: addDays(todayIso, interval),
    firstSeen: prev.firstSeen || todayIso,
  };
}

export function matchesFilter(expr, level, tag) {
  const wanted = Number(level) || 0;
  if (wanted && Number(expr?.level) !== wanted) return false;
  if (tag && !(Array.isArray(expr?.tags) && expr.tags.includes(tag))) return false;
  return true;
}

function shuffled(items, rng) {
  return shuffleInPlace(items.slice(), rng);
}

// Due reviews come first, then a daily cap of cards that have never been graded.
// The queue is shuffled and each card gets a quiz type unless one was requested.
export function buildSession(expressions, progress, options = {}) {
  const today = options.today || new Date();
  const todayIso = isoDate(today);
  const rng = options.rng || Math.random;
  const limit = cleanCount(options.limit) || SESSION_LIMIT;
  const newPerDay = options.newPerDay == null ? NEW_PER_DAY : Math.max(0, Math.floor(Number(options.newPerDay) || 0));
  const level = options.level || 0;
  const tag = options.tag || "";
  const pool = (expressions || []).filter((expr) => expr && expr.id && matchesFilter(expr, level, tag));
  const due = [];
  const fresh = [];
  let learned = 0;
  for (const expr of pool) {
    const stats = normalizeStats(progress?.[expr.id], today);
    if (stats.reps >= 1) learned += 1;
    if (!stats.due) fresh.push(expr);
    else if (stats.due <= todayIso) due.push(expr);
  }
  let introducedToday = 0;
  for (const stats of Object.values(progress || {})) {
    if (validIso(stats?.firstSeen) === todayIso) introducedToday += 1;
  }
  const newSlots = Math.max(0, newPerDay - introducedToday);
  const pickedDue = shuffled(due, rng).slice(0, limit);
  const room = Math.max(0, limit - pickedDue.length);
  const pickedNew = shuffled(fresh, rng).slice(0, Math.min(newSlots, room));
  const dueIds = new Set(pickedDue.map((expr) => expr.id));
  const cards = shuffled(pickedDue.concat(pickedNew), rng).map((expr) => ({
    id: expr.id,
    expr,
    kind: dueIds.has(expr.id) ? "due" : "new",
    mode: options.mode || pickMixedMode(options.online !== false, rng),
  }));
  return {
    cards,
    dueCount: due.length,
    newCount: fresh.length,
    learnedCount: learned,
    total: pool.length,
    takenDue: pickedDue.length,
    takenNew: pickedNew.length,
    sessionCount: cards.length,
  };
}

export function pickMixedMode(online, rng = Math.random) {
  const bag = online ? MIX_ONLINE : MIX_OFFLINE;
  return bag[Math.floor(rng() * bag.length)];
}

function cleanCount(value) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function loadProgress(storage = globalThis.localStorage) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const progress = {};
    for (const [id, stats] of Object.entries(data)) {
      if (!id) continue;
      progress[id] = normalizeStats(stats);
    }
    return progress;
  } catch {
    return {};
  }
}

export function saveProgress(progress, storage = globalThis.localStorage) {
  if (!storage) return;
  storage.setItem(PROGRESS_KEY, JSON.stringify(progress));
}

export function recordAttempt(progress, id, outcome, storage = globalThis.localStorage) {
  const prev = progress?.[id] || emptyStats();
  const next = {
    ...progress,
    [id]: scheduleReview(prev, outcome),
  };
  saveProgress(next, storage);
  return next;
}
