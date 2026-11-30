# 매일 영어

A personal English phrasebook for one Korean beginner. The screen is in Korean. The sentences are everyday spoken English. It is a static site: no account, no server, and no build step for the app itself.

Listening, fill-in-the-blank, recording, and saved progress work offline after the first online visit. Pronunciation scoring uses the browser speech recognizer and needs a network.

## Open it on an Android phone

Host it as a GitHub Pages project site from the `main` branch, over HTTPS, under the repo subpath:

- Repo: https://github.com/princelee0316-pixel/daily-english
- Site: https://princelee0316-pixel.github.io/daily-english/

Pages should publish the `main` branch (folder `/`). `.nojekyll` is in the repo so GitHub serves `sw.js`, `manifest.json`, and the mp3 files as static files and does not run Jekyll. Links in the HTML, `start_url` and `scope` in `manifest.json` (`./`), and the service worker (`./sw.js` plus relative cache URLs) all stay inside `/daily-english/`. They do not point at the domain root.

1. On the phone, open the site URL in **Chrome**.
2. Install it: tap **설치** if it appears, or open the Chrome menu (⋮) and choose **앱 설치** or **홈 화면에 추가**.
3. Leave it open once while online until the corner says **저장됨**. That pass stores the sentences and the native audio on the phone.
4. After that, airplane mode still plays audio and runs listening, blanks, and recording. Pronunciation check will say, in Korean, that it needs the internet.

`http://` on a LAN is not a secure context, so Chrome will refuse the install, the microphone, and the service worker. Use HTTPS, or `http://127.0.0.1` on the phone itself.

Local preview on a computer:

```bash
python3 scripts/serve.py --port 8734
```

Then open http://127.0.0.1:8734

## Practice

- **듣기** — play the native recording at normal or slow speed. Slow playback is the same recording at 0.7× with pitch kept normal.
- **빈칸 고르기 / 빈칸 쓰기** — a different word is hidden every time you see the sentence. Multiple choice or typing. **문장 듣기** plays the full sentence.
- **따라 말하기** — record with the microphone and play it next to the native audio. This stays on the phone.
- **발음 확인** — Chrome’s English speech recognizer (`en-US`) transcribes what you said, marks each word, and scores it. 80 or above is stored as correct. If you are offline or the browser has no recognizer, the screen says so in Korean instead of failing quietly.
- **오늘의 연습** — cards that are due today, plus up to 10 expressions you have not graded yet. The session stops at 25 cards. Types are mixed, and the order changes every time you start. On the home screen you can limit that session to one level or one tag.

Scheduling is a short spaced-repetition ladder. A correct answer moves the next review along 1 day, 3 days, 7 days, 16 days, 35 days, and then about 2.2× the previous gap. A miss sets the interval back to 1 day, so that expression comes back tomorrow. Cards you already know well stay out of the daily pile. Progress stays in `localStorage` under `maeil-english-progress-v1`. Older saves that only have `seen`, `correct`, and `missed` still load: graded cards become due today, and ids that are no longer in the file are ignored.

## Add the day’s sentences

Install the audio tool once:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

One command appends sentences and generates only the missing audio:

```bash
.venv/bin/python scripts/add_expression.py --file today.json
```

`today.json` can be one object, a list, or `{"expressions": [...]}`. Example:

```json
[
  {
    "english": "See you tomorrow.",
    "korean": "내일 봐요.",
    "example": "I have to go. See you tomorrow.",
    "notes": "내일 다시 만나기로 할 때",
    "added": "2026-12-01",
    "level": 1,
    "tags": ["인사"]
  }
]
```

`id` and `added` are optional. The id becomes a slug such as `see-you-tomorrow`. The date defaults to today on the machine running the script. A single sentence works too:

```bash
.venv/bin/python scripts/add_expression.py \
  --english "See you tomorrow." \
  --korean "내일 봐요." \
  --notes "내일 다시 만나기로 할 때" \
  --level 1 \
  --tags "인사,작별"
```

If you edit `data/expressions.json` by hand, generate audio afterwards:

```bash
.venv/bin/python scripts/generate_audio.py
```

Audio is created with [edge-tts](https://github.com/rany2/edge-tts) (Microsoft neural voice, no API key). The voice is `en-US-JennyNeural` in `scripts/generate_audio.py`. Change `VOICE` there if you want another `en-US-*Neural` voice. Generating audio needs the internet once. The phone does not call the TTS service.

The script writes `audio/<id>.mp3` and remembers the sentence in `audio/sources.json`. It calls TTS only when that file is missing or the English sentence changed. Both commands bump `const VERSION` in `sw.js` when something changed, so the next online open installs a new cache and drops the old one.

### Land the day’s update on GitHub Pages

Commit the changed data, the new audio, and the bumped service worker, then push `main`. Pages redeploys that branch. No separate build.

```bash
.venv/bin/python scripts/add_expression.py --file today.json
git add data/expressions.json audio sw.js
git commit -m "feat: add today's expressions"
git push origin main
```

`add_expression.py` is what bumps `const VERSION` in `sw.js`. After the Pages deploy finishes, open the site once online on the phone. The service worker installs the new cache, loads `data/expressions.json` from the network, and stores the new mp3s. Later offline visits use that copy.

`expressions.json` shape:

```json
{
  "expressions": [
    {
      "id": "see-you-tomorrow",
      "english": "See you tomorrow.",
      "korean": "내일 봐요.",
      "example": "I have to go. See you tomorrow.",
      "notes": "내일 다시 만나기로 할 때",
      "added": "2026-12-01",
      "level": 1,
      "tags": ["인사"]
    }
  ]
}
```

| Field | Required | Role |
| --- | --- | --- |
| `id` | yes | File name `audio/<id>.mp3`. Lowercase letters, numbers, hyphens. |
| `english` | yes | Sentence that is spoken, quizzed, and scored. |
| `korean` | yes | Meaning shown in the app. Must include Hangul. Alternatives can be written with ` / `. |
| `example` | no | Extra English line. Not turned into audio. |
| `notes` | no | Short Korean note. |
| `added` | yes | `YYYY-MM-DD`. Shown on the card. Scheduling uses review history, not this date. |
| `level` | no | Integer 1–5. Home can start a session of one level. |
| `tags` | no | List of short strings. Home can start a session of one tag. |

Keep ids stable. If you change `english` and keep the id, `generate_audio.py` replaces the mp3.

## Offline cache

`sw.js` precaches the app shell, `data/expressions.json`, and every `audio/<id>.mp3`. Audio requests answer byte ranges from that cache, which is what Chrome’s player asks for. `expressions.json` is network-first, then new mp3s are stored. The next online load picks up the day’s file. Offline, the last saved copy is used.

## Checks

```bash
node --test tests/logic.test.mjs
python3 -m unittest tests/test_study_data.py
```

## What needs a network

- The first visit, so the phone can store the app and the audio.
- Adding sentences on the computer (`edge-tts` talks to Microsoft’s speech service).
- **발음 확인** only. Listening, blanks, recording, and playback do not.
