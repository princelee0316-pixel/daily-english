import assert from "node:assert/strict";
import test from "node:test";
import {
  answersMatch,
  blankCountFor,
  buildChoices,
  comparePronunciation,
  expressionWeight,
  gradeBlanks,
  pickBlankIndexes,
  pickMixedMode,
  recordAttempt,
  sentenceParts,
  tokenize,
  weightedShuffle,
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

test("recent and missed expressions are weighted earlier", () => {
  const today = new Date(2026, 10, 30);
  const fresh = { id: "fresh", added: "2026-11-30" };
  const old = { id: "old", added: "2026-10-01" };
  const missed = { id: "missed", added: "2026-10-01" };
  const progress = { missed: { seen: 10, correct: 0, missed: 10 } };
  assert.ok(expressionWeight(fresh, {}, today) > expressionWeight(old, {}, today));
  assert.ok(expressionWeight(missed, progress, today) > expressionWeight(fresh, {}, today));

  let missedFirst = 0;
  const items = [fresh, missed];
  for (let i = 0; i < 200; i += 1) {
    const order = weightedShuffle(items, (expr) => expressionWeight(expr, progress, today));
    if (order[0].id === "missed") missedFirst += 1;
  }
  assert.ok(missedFirst > 150, `missed led ${missedFirst}/200`);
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
  assert.deepEqual(progress.hello, { seen: 2, correct: 1, missed: 1 });
  assert.match(memory.value, /"missed":1/);
});
