import fs from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(process.env.NODE_REQUIRE_FROM || import.meta.url);
const puppeteer = (await import(pathToFileURL(require.resolve("puppeteer-core")).href)).default;

const BASE = process.env.BASE || "http://127.0.0.1:8734/";
const SHOTS = "/tmp/maeil-shots";
fs.mkdirSync(SHOTS, { recursive: true });

const errors = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function ready(page) {
  await page.waitForFunction(() => window.__study?.state.ready && window.__study.state.expressions.length >= 16);
  await page.waitForFunction(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return Boolean(reg?.active && navigator.serviceWorker.controller);
  });
}

async function shot(page, name) {
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function openMode(page, view) {
  await page.evaluate((next) => {
    location.hash = next;
  }, view);
  await page.waitForFunction((next) => {
    const screen = document.querySelector("[data-screen]");
    return window.__study.state.view === next && screen && screen.dataset.screen !== "loading";
  }, {}, view);
}

const browser = await puppeteer.launch({
  executablePath: "/usr/local/bin/google-chrome",
  headless: true,
  args: [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 915, isMobile: true, hasTouch: true });
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto(BASE, { waitUntil: "networkidle0" });
  await ready(page);
  await shot(page, "01-home");

  const manifest = await page.evaluate(async () => {
    const link = document.querySelector("link[rel='manifest']");
    const response = await fetch(link.href);
    const body = await response.json();
    const icons = [];
    for (const icon of body.icons) {
      const iconResponse = await fetch(icon.src);
      icons.push({ src: icon.src, ok: iconResponse.ok, size: icon.sizes, purpose: icon.purpose });
    }
    return { type: response.headers.get("content-type"), body, icons };
  });
  assert(manifest.body.name === "매일 영어", "manifest name");
  assert(manifest.body.display === "standalone", "manifest display");
  assert(manifest.body.start_url, "manifest start_url");
  assert(manifest.icons.length >= 2 && manifest.icons.every((icon) => icon.ok), JSON.stringify(manifest.icons));

  const cachedAudio = await page.evaluate(async () => {
    const names = await caches.keys();
    const cache = await caches.open(names.find((name) => name.startsWith("maeil-english-")));
    const keys = await cache.keys();
    return keys.map((request) => request.url);
  });
  const audioKeys = cachedAudio.filter((url) => url.endsWith(".mp3"));
  assert(audioKeys.length >= 16, `cached mp3s ${audioKeys.length}: ${cachedAudio.join("\n")}`);
  assert(!audioKeys.some((url) => url.endsWith("/hello.mp3")), "placeholder hello.mp3 is still cached");

  const homeCounts = await page.evaluate(() => ({
    due: document.querySelector("[data-count='due']").textContent,
    fresh: document.querySelector("[data-count='new']").textContent,
    learned: document.querySelector("[data-count='learned']").textContent,
  }));
  assert(homeCounts.due === "0" && homeCounts.fresh === "16" && homeCounts.learned === "0", JSON.stringify(homeCounts));

  const homeButtons = await page.$$eval("#main button", (buttons) => buttons.map((button) => ({
    text: button.innerText.replace(/\s+/g, " ").trim(),
    action: button.dataset.action || "",
    goto: button.dataset.goto || "",
  })));
  assert(homeButtons.length >= 8, `home controls ${homeButtons.length}`);
  for (let index = 0; index < homeButtons.length; index += 1) {
    const point = await page.evaluate((buttonIndex) => {
      const button = [...document.querySelectorAll("#main button")][buttonIndex];
      const main = document.getElementById("main");
      button.scrollIntoView({ block: "nearest" });
      const rect = button.getBoundingClientRect();
      const bounds = main.getBoundingClientRect();
      const top = Math.max(rect.top, bounds.top + 1);
      const bottom = Math.min(rect.bottom, bounds.bottom - 1);
      const left = Math.max(rect.left, bounds.left + 1);
      const right = Math.min(rect.right, bounds.right - 1);
      if (bottom - top < 2 || right - left < 2) {
        return { ok: false, reason: "outside", text: button.innerText, rect, bounds };
      }
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      const hit = document.elementFromPoint(x, y);
      const target = hit && hit.closest("button");
      return {
        ok: target === button,
        x,
        y,
        text: button.innerText.replace(/\s+/g, " ").trim().slice(0, 50),
        hit: hit ? `${hit.tagName}.${hit.className}` : "none",
      };
    }, index);
    assert(point.ok, `${homeButtons[index].text} not tappable ${JSON.stringify(point)}`);
  }
  await page.tap("[data-nav='progress']");
  await page.waitForSelector("[data-screen='progress']");
  await page.tap("[data-nav='home']");
  await page.waitForSelector("[data-screen='home']");
  await page.tap("[data-action='level'][data-level='2']");
  await page.waitForFunction(() => document.querySelector("[data-count='new']").textContent === "4");
  await page.tap("[data-action='tag'][data-tag='음식']");
  await page.waitForFunction(() => document.querySelector("[data-count='new']").textContent === "0");
  await page.tap("[data-action='level'][data-level='0']");
  await page.tap("[data-action='tag'][data-tag='']");
  await page.waitForFunction(() => document.querySelector("[data-count='new']").textContent === "16");
  const start = await page.$("[data-goto='today']");
  const startBox = await start.boundingBox();
  await page.touchscreen.tap(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2);
  await page.waitForSelector("[data-screen='practice']");
  await page.evaluate(() => { location.hash = "home"; });
  await page.waitForSelector("[data-screen='home']");
  await page.tap("[data-goto='listen']");
  await page.waitForSelector("[data-mode='listen']");
  await page.evaluate(() => { location.hash = "home"; });
  await page.waitForSelector("[data-screen='home']");

  await openMode(page, "listen");
  const orderA = await page.evaluate(() => window.__study.state.practice.queue.map((item) => item.expr.id).join(","));
  await page.click("[data-action='shuffle']");
  const orderB = await page.evaluate(() => window.__study.state.practice.queue.map((item) => item.expr.id).join(","));
  assert(orderA !== orderB, "shuffle did not change order");
  const newCap = await page.evaluate(() => window.__study.NEW_PER_DAY);
  assert(orderA.split(",").length === newCap, `listen deck ${orderA.split(",").length}, cap ${newCap}`);
  await shot(page, "02-listen");

  await page.click("[data-action='play']");
  await page.waitForFunction(() => {
    const audio = window.__study.nativeAudio;
    return audio && !audio.error && audio.readyState >= 2 && audio.duration > 0.2;
  });
  await page.click("[data-rate='0.7']");
  const rate = await page.evaluate(() => window.__study.nativeAudio.playbackRate);
  assert(Math.abs(rate - 0.7) < 0.01, `slow rate ${rate}`);
  const preserves = await page.evaluate(() => window.__study.nativeAudio.preservesPitch);
  assert(preserves === true, "preservesPitch");
  await page.click("[data-action='judge'][data-outcome='missed']");
  await page.waitForFunction(() => document.body.textContent.includes("내일 다시 짧게 복습해요"));

  await openMode(page, "choice");
  const choiceSteps = await page.evaluate(() => window.__study.state.practice.queue.length);
  for (let step = 0; step < choiceSteps; step += 1) {
    const words = await page.evaluate(() => window.__study.current()?.expr.english.split(/\s+/).length || 0);
    if (words >= 2) break;
    await page.click("[data-action='next']");
    await page.waitForSelector("[data-mode='choice']");
  }
  await shot(page, "03-choice");
  const readBlank = () => page.evaluate(() => window.__study.current().blanks.join(","));
  const blankBefore = await readBlank();
  let blankChanged = false;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await page.click("[data-action='reroll']");
    const now = await readBlank();
    if (now !== blankBefore) {
      blankChanged = true;
      break;
    }
  }
  assert(blankChanged, "blank did not move");
  const choiceAnswer = await page.evaluate(() => {
    const item = window.__study.current();
    return window.__study.wordAt(item.expr.english, item.blanks[0]);
  });
  await page.evaluate((answer) => {
    const button = [...document.querySelectorAll(".choice")].find((el) => el.textContent === answer);
    if (!button) throw new Error(`no choice for ${answer}`);
    button.click();
  }, choiceAnswer);
  await page.waitForSelector(".good-text");

  await openMode(page, "type");
  await shot(page, "04-type");
  await page.evaluate(() => {
    document.querySelector("input[name='blank']").value = "not-the-word";
  });
  await page.click("button[type='submit']");
  await page.waitForFunction(() => document.body.textContent.includes("정답은"));

  await openMode(page, "speak");
  await shot(page, "05-speak");
  await page.click("[data-action='record']");
  await page.waitForFunction(() => document.body.textContent.includes("녹음 중지"));
  await new Promise((resolve) => setTimeout(resolve, 700));
  await page.click("[data-action='record']");
  await page.waitForSelector("[data-action='play-user']:not([disabled])");
  await page.click("[data-action='play-user']");
  await page.waitForFunction(() => {
    const audio = window.__study.userAudio;
    return audio && audio.src.startsWith("blob:") && !audio.error;
  });

  await openMode(page, "pronounce");
  await shot(page, "06-pronounce");
  const pronounceOnline = await page.evaluate(() => document.querySelector("[data-action='pronounce']")?.disabled);
  assert(pronounceOnline === false, "pronounce button disabled while online");

  await page.goto(`${BASE}#progress`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-screen='progress']");
  await shot(page, "07-progress");
  const progressText = await page.evaluate(() => document.body.innerText);
  assert(progressText.includes("놓침"), "progress screen");

  await page.goto(`${BASE}#home`, { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.evaluate(() => { location.hash = "today"; });
  await page.waitForSelector("[data-mode]");
  let mixed = await page.evaluate(() => window.__study.state.practice.queue.map((item) => item.mode));
  for (let attempt = 0; attempt < 4 && new Set(mixed).size < 2; attempt += 1) {
    await page.click("[data-action='shuffle']");
    mixed = await page.evaluate(() => window.__study.state.practice.queue.map((item) => item.mode));
  }
  assert(mixed.length >= 1 && mixed.length <= 25, `today length ${mixed.length}`);
  assert(new Set(mixed).size > 1, `today modes ${mixed.join(",")}`);
  await shot(page, "08-today");

  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(`${BASE}#home`, { waitUntil: "domcontentloaded" });
  await ready(page);
  await shot(page, "09-desktop");
  await page.setViewport({ width: 412, height: 915, isMobile: true, hasTouch: true });

  await page.setOfflineMode(true);
  const offlineResponse = await page.reload({ waitUntil: "domcontentloaded", timeout: 15000 });
  assert(offlineResponse.ok(), `offline reload status ${offlineResponse && offlineResponse.status()}`);
  await page.waitForSelector("[data-screen='home']", { timeout: 10000 });
  const offlineHome = await page.evaluate(() => document.body.innerText);
  assert(offlineHome.includes("오프라인"), "offline banner missing");
  assert(offlineHome.includes("/ 16"), "expressions missing offline");
  await shot(page, "10-offline-home");

  const offlineAudio = await page.evaluate(async () => {
    const id = window.__study.state.expressions[0].id;
    const full = await fetch(`audio/${id}.mp3`);
    const fullBuffer = await full.arrayBuffer();
    const ranged = await fetch(`audio/${id}.mp3`, { headers: { Range: "bytes=0-200" } });
    const rangedBuffer = await ranged.arrayBuffer();
    return {
      status: full.status,
      size: fullBuffer.byteLength,
      rangeStatus: ranged.status,
      rangeSize: rangedBuffer.byteLength,
      rangeHeader: ranged.headers.get("content-range"),
    };
  });
  assert(offlineAudio.status === 200 && offlineAudio.size > 800, JSON.stringify(offlineAudio));
  assert(offlineAudio.rangeStatus === 206 && offlineAudio.rangeSize === 201, JSON.stringify(offlineAudio));

  await page.evaluate(() => { location.hash = "listen"; });
  await page.waitForSelector("[data-action='play']");
  await page.click("[data-action='play']");
  await page.waitForFunction(() => {
    const audio = window.__study.nativeAudio;
    return audio && !audio.error && audio.duration > 0.2 && audio.readyState >= 2;
  });

  await page.evaluate(() => { location.hash = "choice"; });
  await page.waitForSelector(".choice");
  await page.evaluate(() => {
    const item = window.__study.current();
    const answer = window.__study.wordAt(item.expr.english, item.blanks[0]);
    [...document.querySelectorAll(".choice")].find((el) => el.textContent === answer).click();
  });
  await page.waitForSelector(".good-text");

  await page.evaluate(() => { location.hash = "speak"; });
  await page.waitForSelector("[data-action='record']");
  await page.click("[data-action='record']");
  await page.waitForFunction(() => document.body.textContent.includes("녹음 중지"));
  await new Promise((resolve) => setTimeout(resolve, 400));
  await page.click("[data-action='record']");
  await page.waitForSelector("[data-action='play-user']:not([disabled])");

  await page.evaluate(() => { location.hash = "today"; });
  await page.waitForSelector("[data-mode], [data-screen='empty']");
  const offlineSession = await page.evaluate(() => {
    const deck = window.__study.state.practice;
    return {
      len: deck.queue.length,
      modes: deck.queue.map((item) => item.mode),
      mixed: deck.mixed,
    };
  });
  assert(offlineSession.mixed, "offline today is not a mixed session");
  assert(offlineSession.len >= 1 && offlineSession.len <= 25, `offline session ${offlineSession.len}`);
  assert(!offlineSession.modes.includes("pronounce"), `offline modes ${offlineSession.modes.join(",")}`);
  for (let step = 0; step < offlineSession.len; step += 1) {
    const mode = await page.evaluate(() => window.__study.current()?.mode);
    if (mode === "listen" || mode === "choice" || mode === "type") break;
    await page.click("[data-action='next']");
    await page.waitForSelector("[data-mode]");
  }
  await page.evaluate(() => {
    const item = window.__study.current();
    if (!item) throw new Error("no offline card");
    if (item.mode === "listen") {
      document.querySelector("[data-action='judge'][data-outcome='correct']").click();
      return;
    }
    if (item.mode === "choice") {
      const answer = window.__study.wordAt(item.expr.english, item.blanks[0]);
      const button = [...document.querySelectorAll(".choice")].find((el) => el.textContent === answer);
      if (!button) throw new Error(`missing choice ${answer}`);
      button.click();
      return;
    }
    if (item.mode === "type") {
      const answer = window.__study.wordAt(item.expr.english, item.blanks[0]);
      document.querySelector("input[name='blank']").value = answer;
      document.querySelector("form").requestSubmit();
      return;
    }
    throw new Error(`could not grade ${item.mode}`);
  });
  await page.waitForFunction(() => {
    const item = window.__study.current();
    const saved = JSON.parse(localStorage.getItem("maeil-english-progress-v1") || "{}");
    return Boolean(item && saved[item.expr.id] && saved[item.expr.id].due);
  });

  await page.evaluate(() => { location.hash = "pronounce"; });
  await page.waitForFunction(() => document.body.textContent.includes("오프라인 상태예요"));
  const pronounceDisabled = await page.evaluate(() => document.querySelector("[data-action='pronounce']").disabled);
  assert(pronounceDisabled, "pronounce stayed enabled offline");
  await shot(page, "11-offline-pronounce");

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("maeil-english-progress-v1")));
  const totals = Object.values(saved).reduce((sum, stats) => {
    sum.seen += stats.seen;
    sum.correct += stats.correct;
    sum.missed += stats.missed;
    return sum;
  }, { seen: 0, correct: 0, missed: 0 });
  assert(totals.seen > 0 && totals.correct > 0 && totals.missed > 0, JSON.stringify(totals));

  const realErrors = errors.filter((error) => !/favicon/i.test(error));
  assert(realErrors.length === 0, realErrors.join("\n"));
  console.log("offline browser checks passed");
} finally {
  await browser.close();
}
