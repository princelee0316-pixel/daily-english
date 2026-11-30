import assert from "node:assert/strict";
import test from "node:test";
import {
  answersMatch,
  blankCountFor,
  buildChoices,
  buildSession,
  comparePronunciation,
  emptyStats,
  gradeBlanks,
  growInterval,
  isoDate,
  loadProgress,
  normalizeStats,
  pickBlankIndexes,
  pickMixedMode,
  recordAttempt,
  scheduleReview,
  sentenceParts,
  tokenize,
} from "../js/logic.js";

test("tokenize keeps contractions and skips punctuation", () => {
  const tokens = tokenize("I'm fine, thank you.");
  assert.deepEqual(tokens.map((token) => token.text), ["I'm", "fine", "thank", "you"]);
});

test("blanks are random and not stuck on the first word", () => {
  const sentence = "Can you say that again, please?";
  const seen = new Set();
  for (let i = 0; i < 40; i += 1) {
    const indexes = pickBlankIndexes(sentence, 1);
    assert.equal(indexes.length, 1);
    seen.add(indexes[0]);
  }
  assert.ok(seen.size >= 3, `only saw indexes ${[...seen].join(",")}`);
});

test("typed mode can blank one or two words, choice blanks one", () => {
  const sentence = "Can you say that again, please?";
  assert.equal(blankCountFor(sentence, "choice", () => 0), 1);
  assert.equal(blankCountFor(sentence, "type", () => 0), 2);
  assert.equal(blankCountFor(sentence, "type", () => 0.9), 1);
  const parts = sentenceParts(sentence, [1, 4]);
  assert.deepEqual(
    parts.filter((part) => part.type === "blank").map((part) => part.answer),
    ["you", "again"]
  );
});

test("choices include the answer once and three other words", () => {
  const choices = buildChoices("bathroom", ["where", "bathroom", "please", "water", "help"], () => 0.5);
  assert.equal(choices.length, 4);
  assert.equal(new Set(choices.map((word) => word.toLowerCase())).size, 4);
  assert.ok(choices.includes("bathroom"));
});

test("typed answers ignore case and apostrophes", () => {
  assert.equal(answersMatch("Dont", "don't"), true);
  assert.equal(answersMatch("youre", "You're"), true);
  assert.equal(answersMatch("your", "You're"), false);
  const grade = gradeBlanks(["say", "again"], ["Say", "hello"]);
  assert.equal(grade.ok, false);
  assert.equal(grade.details[0].ok, true);
  assert.equal(grade.details[1].ok, false);
});

test("pronunciation scores words in order and ignores extra words", () => {
  const full = comparePronunciation("Where is the bathroom?", "uh where is the bathroom please");
  assert.equal(full.score, 100);
  assert.equal(full.matched, 4);
  const partial = comparePronunciation("Where is the bathroom?", "where is the kitchen");
  assert.equal(partial.words.map((word) => word.match).join(","), "true,true,true,false");
  assert.equal(partial.score, 75);
  const reversed = comparePronunciation("Thank you.", "you thank");
  assert.equal(reversed.matched, 1);
  assert.equal(reversed.score, 50);
});

test("correct answers grow the interval and misses reset it", () => {
  const today = new Date(2026, 10, 30);
  let stats = emptyStats();
  const steps = [];
  for (let i = 0; i < 6; i += 1) {
    stats = scheduleReview(stats, "correct", today);
    steps.push(stats.interval);
  }
  assert.deepEqual(steps, [1, 3, 7, 16, 35, growInterval(35)]);
  assert.equal(growInterval(35), 77);
  assert.equal(stats.reps, 6);
  assert.equal(stats.due > "2026-11-30", true);
  const missed = scheduleReview(stats, "missed", today);
  assert.equal(missed.interval, 1);
  assert.equal(missed.reps, 0);
  assert.equal(missed.due, "2026-12-01");
  assert.equal(missed.correct, 6);
  assert.equal(missed.missed, 1);
  assert.equal(missed.firstSeen, "2026-11-30");
});

test("a session is due reviews plus a daily cap of new cards", () => {
  const today = new Date(2026, 10, 30);
  const expressions = Array.from({ length: 20 }, (_, index) => ({
    id: `e${index}`,
    level: index < 8 ? 1 : 2,
    tags: index % 2 ? ["음식"] : ["인사"],
  }));
  const progress = {
    gone: { seen: 9, correct: 9, missed: 0, interval: 35, reps: 9, due: "2026-12-20", firstSeen: "2026-10-01" },
  };
  for (let index = 0; index < 4; index += 1) {
    progress[`e${index}`] = scheduleReview(emptyStats(), "missed", new Date(2026, 10, 29));
  }
  const session = buildSession(expressions, progress, {
    today,
    rng: () => 0.4,
    online: false,
    newPerDay: 10,
    limit: 25,
  });
  assert.equal(session.dueCount, 4);
  assert.equal(session.newCount, 16);
  assert.equal(session.cards.length, 14);
  assert.equal(session.cards.filter((card) => card.kind === "due").length, 4);
  assert.equal(session.cards.filter((card) => card.kind === "new").length, 10);
  assert.equal(session.cards.some((card) => card.id === "gone"), false);
  assert.equal(session.cards.some((card) => card.mode === "pronounce"), false);
  const ids = new Set(session.cards.map((card) => card.id));
  assert.equal(ids.size, session.cards.length);

  const crowded = {};
  const many = Array.from({ length: 30 }, (_, index) => ({ id: `d${index}` }));
  for (const expr of many) {
    crowded[expr.id] = { seen: 2, correct: 1, missed: 1, interval: 1, reps: 0, due: "2026-11-30", firstSeen: "2026-11-01" };
  }
  const capped = buildSession(many, crowded, { today, rng: () => 0.2, online: true, limit: 25, newPerDay: 10 });
  assert.equal(capped.dueCount, 30);
  assert.equal(capped.cards.length, 25);
  assert.equal(capped.takenNew, 0);

  const introduced = {};
  for (let index = 0; index < 10; index += 1) {
    introduced[`e${index}`] = scheduleReview(emptyStats(), "correct", today);
  }
  const later = buildSession(expressions, introduced, { today, rng: () => 0.3, online: true });
  assert.equal(later.dueCount, 0);
  assert.equal(later.newCount, 10);
  assert.equal(later.cards.length, 0);
  assert.equal(later.learnedCount, 10);
});

test("level and tag filters narrow the session", () => {
  const expressions = [
    { id: "a", level: 1, tags: ["인사"] },
    { id: "b", level: 2, tags: ["음식"] },
    { id: "c", level: 1, tags: ["음식", "인사"] },
  ];
  const session = buildSession(expressions, {}, {
    level: 1,
    tag: "음식",
    rng: () => 0.5,
    online: true,
  });
  assert.deepEqual(session.cards.map((card) => card.id), ["c"]);
  assert.equal(session.total, 1);
  assert.equal(session.newCount, 1);
  assert.equal(session.dueCount, 0);
});

test("old progress migrates and removed ids stay out of the session", () => {
  const today = new Date(2026, 10, 30);
  const migrated = normalizeStats({ seen: 4, correct: 3, missed: 1 }, today);
  assert.equal(migrated.seen, 4);
  assert.equal(migrated.correct, 3);
  assert.equal(migrated.missed, 1);
  assert.equal(migrated.due, "2026-11-30");
  assert.equal(migrated.interval, 7);
  assert.equal(migrated.reps, 1);
  const skipped = normalizeStats({ seen: 2, correct: 0, missed: 0 }, today);
  assert.equal(skipped.due, "");
  const memory = {
    value: JSON.stringify({
      hello: { seen: 5, correct: 4, missed: 1 },
      "hows-it-going": { seen: 1, correct: 0, missed: 1 },
    }),
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    },
  };
  const loaded = loadProgress(memory);
  assert.equal(loaded.hello.due, isoDate(new Date()));
  assert.equal(loaded["hows-it-going"].interval, 1);
  const session = buildSession(
    [{ id: "hows-it-going", level: 1, tags: ["인사"] }],
    loaded,
    { today, rng: () => 0.5, online: true }
  );
  assert.deepEqual(session.cards.map((card) => card.id), ["hows-it-going"]);
  assert.equal(session.cards[0].kind, "due");
  const saved = recordAttempt(loaded, "hows-it-going", "correct", memory);
  assert.ok(saved.hello);
  assert.equal(saved.hello.seen, 5);
  assert.equal(saved["hows-it-going"].reps, 1);
  assert.match(memory.value, /hello/);
});

test("mixed practice can combine modes and skips pronunciation offline", () => {
  const online = new Set(Array.from({ length: 40 }, () => pickMixedMode(true)));
  const offline = Array.from({ length: 40 }, () => pickMixedMode(false));
  assert.ok(online.size >= 3);
  assert.ok(online.has("pronounce") || online.has("speak"));
  assert.equal(offline.includes("pronounce"), false);
  assert.ok(new Set(offline).size >= 2);
});

test("progress stores seen, correct, and missed", () => {
  const memory = {
    value: null,
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    },
  };
  let progress = recordAttempt({}, "hello", "missed", memory);
  progress = recordAttempt(progress, "hello", "correct", memory);
  assert.equal(progress.hello.seen, 2);
  assert.equal(progress.hello.correct, 1);
  assert.equal(progress.hello.missed, 1);
  assert.equal(progress.hello.interval, 3);
  assert.equal(progress.hello.reps, 1);
  assert.match(memory.value, /"missed":1/);
});
