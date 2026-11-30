// Pure study rules: blanks, scoring, weighting, and saved progress.
// No DOM here, so the daily behavior can be tested without a browser.

export const PROGRESS_KEY = "maeil-english-progress-v1";
export const PASS_SCORE = 80;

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
  return { seen: 0, correct: 0, missed: 0 };
}

export function expressionWeight(expr, progress, today = new Date()) {
  const stats = progress?.[expr.id] || emptyStats();
  const age = daysBetween(expr.added, today);
  let weight = 1;
  if (age <= 1) weight += 5;
  else if (age <= 6) weight += 3;
  else if (age <= 13) weight += 1;
  if (!stats.seen) weight += 2;
  weight += (stats.missed || 0) * 3;
  if (stats.seen > 0 && stats.missed > stats.correct) weight += 2;
  return weight;
}

// Weighted random order. A higher weight tends to land earlier,
// but every expression still appears once per deck.
export function weightedShuffle(items, weightOf, rng = Math.random) {
  return items
    .map((item) => {
      const weight = Math.max(Number(weightOf(item)) || 0, 0.01);
      const roll = Math.max(rng(), 1e-9);
      return { item, key: Math.log(roll) / weight };
    })
    .sort((a, b) => b.key - a.key)
    .map((row) => row.item);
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
      progress[id] = {
        seen: cleanCount(stats?.seen),
        correct: cleanCount(stats?.correct),
        missed: cleanCount(stats?.missed),
      };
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
    [id]: {
      seen: prev.seen + 1,
      correct: prev.correct + (outcome === "correct" ? 1 : 0),
      missed: prev.missed + (outcome === "missed" ? 1 : 0),
    },
  };
  saveProgress(next, storage);
  return next;
}
