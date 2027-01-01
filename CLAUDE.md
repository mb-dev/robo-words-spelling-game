# Robo Words: notes for coding agents

A children's spelling game. React 19 + TypeScript + Vite front end, a small Node server (`server.mjs`) that serves `dist/` and keeps progress in SQLite. Read `README.md` for what the game does; this file is how to work on it.

## Commands

```sh
pnpm install --frozen-lockfile
pnpm run lint        # Biome (linter only; the formatter is off, do not reformat files)
pnpm run typecheck   # tsc, covers src, tools, tests
pnpm test            # tsx --test tests/*.test.ts
pnpm run build       # tsc && vite build -> dist/
pnpm run build:app   # tsc && vite build --mode app -> dist-app/ (standalone iPad build)
pnpm run ios:sync    # build:app, then `cap sync ios` (copies dist-app/ into ios/App/App/public)
pnpm run ios:open    # open the Xcode project
pnpm run testflight  # tools/testflight.ts: build, sign, upload to TestFlight, add to tester groups (asks nothing; only run when a person asks)
pnpm start           # node server.mjs --port 8000 (data/robo2.sqlite3), this computer only; --host 0.0.0.0 opens it to the network
pnpm run profiles list|create|rename|delete   # tools/profiles.ts, talks to a running server
pnpm run pair        # tools/pair.mjs: code for pairing the iPad app; `list`, `remove <id>`
pnpm run events      # read the event log (read-only)
pnpm run audio       # optional: record Robo's voice with Kokoro/mlx-audio into public/audio/
```

CI (`.github/workflows/ci.yml`, job `ci`) runs `pnpm install --frozen-lockfile`, lint, typecheck, test, build, build:app on Node 24. All six must pass before you finish.

Packages come through pnpm, never npm (the version is pinned in `packageManager`; pnpm fetches it itself). `pnpm-workspace.yaml` holds the safety settings: no release younger than 7 days, no install scripts of dependencies. Do not loosen them. pnpm passes a `--` on to the script, so write `pnpm run pair list`, not `pnpm run pair -- list`.

To try the app, build and run it on a spare port with a temporary database, never the default data folder:

```sh
pnpm run build && node server.mjs --port 8031 --db "$(mktemp -d)/test.sqlite3"
```

## Do not

- Read, copy, commit or print anything in `data/` (real children's progress) or any `*.sqlite3` file.
- Commit `public/audio/` (recordings) or `tools/manifest.json` (generated). Both are in `.gitignore`.
- Put real names, hostnames, home-directory paths or tailnet addresses in code, docs, tests or screenshots. Use `Sam`, `Alex`, `example.ts.net`, `/path/to/...`.
- Add Playwright or other screenshot tooling to the dependencies.
- Stop, restart or reuse a port that a person's running game may be using. Pick a spare port.

## Structure

| Path | What |
| --- | --- |
| `src/main.tsx`, `src/App.tsx` | App shell and screens: create-profile page, who-is-playing, home/level map, grown-ups page. |
| `src/signup.ts` | Pure sign-up page order (`signupSteps`, `signupCanGo`), unit tested. |
| `src/Play.tsx` | The play screen for warm-up, mission, boss and together sessions. |
| `src/Robot.tsx` | On-screen Robo. Moods: `happy` calm default on static screens and encouraging summaries (failed boss, step down), `idle` while a word is in play, `cheer` for a right answer and good summaries, `oops` for a wrong tile or answer, `think` for 1.2 s after Help. |
| `src/engine.ts` | Pure rules (no browser code): profiles, placement, mission planning, tray, scoring, moving up and down. Unit tested. |
| `src/content/defs.ts` | The ladder (`RUNG_DEFS`, `ZONES`), Robo's lines (`LINES`), word-file parser. |
| `src/content/words-*.txt` | Words per level. |
| `src/content/reactions.ts` | Robo's word reactions (`Act`), colours, jokes. |
| `src/store.ts` | Profile load/save/delete (server first, localStorage copy), "where was this device" resume state. |
| `src/audio.ts` | Clip playback with device-voice fallback; letter sounds; synthesized sound effects. |
| `src/robots/` | Robot plug-in (see below). |
| `src/target.ts`, `src/gate.ts` | `APP` flag (app mode only); the grown-ups question gate used in app mode. |
| `capacitor.config.ts`, `ios/` | Capacitor 8 iOS shell (Swift Package Manager). Hand-edited: `Info.plist`, `AppDelegate.swift`, asset catalog, `project.pbxproj`. Generated and ignored: `ios/App/App/public`, `capacitor.config.json`. |
| `docs/app-icon.svg` | Source of the app icon; the 1024 px opaque PNG in the asset catalog is rendered from it. |
| `src/telemetry.ts` | Event log client; events go to `POST /api/events`. |
| `server.mjs` | Static server for `dist/` plus the JSON API (profiles, events). |
| `pairing.mjs` | Server side of iPad pairing: codes, tokens, `/api/ipad/*`; also used by `tools/pair.mjs`. |
| `src/pairing.ts`, `src/Pair.tsx` | App side: `planSync`/`mergeProfiles` (pure), `sync`, and the grown-ups section with its hook. |
| `tools/` | `manifest.ts` (clip list, also `loadLadder()` for tests), `make_audio.py`, `profiles.ts`, `events.mjs`, `fake-tiny.mjs`. |
| `tests/` | `node:test` files run through tsx. |
| `deploy/spell-server.plist.example` | launchd template with placeholder paths. |

## Profiles

There are no built-in profiles. When the server has none, the app opens the create-profile page (`CreateProfile` in `App.tsx`). Sign-up is a stepped flow, one question per page (`signupSteps` in `src/signup.ts`: welcome, name, start, help, ready on first run; name, start, help for "Add a child"). A `Profile` (see `engine.ts`) has `id`, `name`, `placed`, `rung`, `keyboard`, `letterCheck` (check each letter as placed on new levels; default on), `warmupStart` (0, 5 or 12: where the warm-up begins), plus stars, words, per-level state and a log. `newProfile(id, name, options)` makes one; `newProfileId(name, taken)` makes a URL-safe id.

Stored in the `profiles` table (`id`, JSON `data`). API:

- `GET /api/profiles` returns `{profiles: [...]}`.
- `PUT /api/profiles/:id` with the full profile JSON creates or replaces it. `body.id` must equal the URL id; `name` must be a string of at most 40 characters. Ids match `[a-z0-9_-]{1,40}`.
- `DELETE /api/profiles/:id` removes it (404 if absent).
- Writes from another origin get 403.

Create, rename and delete from a terminal with `pnpm run profiles ...` (the server must be running; `--url` picks another one). Or use the grown-ups page: **+ Add a child**, edit the name field, **Delete profile**. Placement (`applyPlacement`) switches a child to the full keyboard at "ai / ay" or above, whatever the create page said.

Together mode takes any two profiles: `Session = {kind: 'together', partner: <id>}`, the first player is the profile in `who`.

## Level ladder and content

`RUNG_DEFS` in `defs.ts` lists the 32 levels in order (`id`, zone, kid-facing name, grown-up title, lesson text, examples, decoy letters). Word files hold `## level-id` sections of `word | emoji | sentence` lines; `buildLadder` joins them, and a word used in two levels keeps its first sentence. Every fourth word of a level is a boss word (`bossWords`), the rest are practice words. Tests require 20+ words per level and a sentence containing each word. After editing words run `pnpm test`, and `pnpm run audio` if you use recorded voice.

## Audio

No audio is shipped. `say(clips)` in `audio.ts` tries `/audio/<path>.m4a` for each clip, and if it is missing speaks `clip.text` with `speechSynthesis`. Every clip the game builds carries text (`wordClip`, `sentenceClip`, `lessonClip`, `line()`, jokes); keep it that way. Letter sounds (`letterSound`) are silent when `public/audio/letters/<a-z>.mp3` is missing, on purpose. Robo lines must not contain names: "your turn" is `LINES.turn`, and the player's name is shown on screen. Letter files are Phonicademy's and must never be added to the repo.

### Where the sounds come from, and regenerating them

- Spoken clips (words `w/`, sentences `s/`, lessons `l/`, Robo lines `r/`, jokes `j/`) are generated, not recorded: Kokoro (`mlx-community/Kokoro-82M-bf16`, voice `af_heart`) through mlx-audio, by `tools/make_audio.py`. `tools/manifest.ts` first writes `tools/manifest.json`, the list of every clip and its text, from the content files; `pnpm run audio` runs both.
- The generator needs an Apple silicon Mac and a Python environment at `~/.cache/kokoro-tts/.venv` (set-up commands are in the README under "Recorded voice"). The path must stay short or espeak fails with a "phontab" error. If the environment is missing, tell the person and offer to set it up; do not install it unasked (it downloads a model).
- It only makes clips that are missing. After adding or changing words: `pnpm test`, `pnpm run audio`, `pnpm run build`. To redo one clip, delete its `.m4a` first, or pass clip paths: `~/.cache/kokoro-tts/.venv/bin/python tools/make_audio.py w/cat s/cat`.
- Letter sounds are Phonicademy recordings (https://phonicademy.com/phonemes). Their license forbids redistributing the files, so never download them into the repo for someone or commit them; point the person to the README.
- Sound effects are synthesised in `src/audio.ts`; there are no effect files.

## App mode / iPad shell

`vite build --mode app` sets `APP` (`src/target.ts`, from the `__APP__` define; false under tsx and in the web build). In app mode: nothing leaves the device unless a grown-up pairs it (no fetch, no event log, no server), no robot (`robotTypes(true)` is just `none`), no external links, and the grown-ups page is behind `gate.ts`. Profiles live in localStorage and are mirrored to `@capacitor/preferences` by `keepLocal` in `store.ts`; if localStorage is empty on load they are restored from it. The plug-in is loaded by dynamic import behind `__APP__` so the web build and tests never see Capacitor; tests inject a fake with `setMirror`. App-only CSS hangs off `html.app`.

### Pairing (app mode only, off by default)

A grown-up types an address and a one-time code from `pnpm run pair`; `POST /api/ipad/pair` swaps the code for a token, kept in native Preferences (`robo2.pairing`) and stored on the server only as a hash. Everything else under `/api/ipad/` needs `Authorization: Bearer <token>`: `GET profiles` (`{profiles: [{rev, profile}], deleted: [ids]}`), `PUT profiles/:id` with `{base, profile}` (409 if the server's version is no longer `base`), `DELETE profiles/:id`, `DELETE pair`. CORS allows only `capacitor://localhost`.

Keep these true: unpaired means no request at all; the event log is never sent; the game never waits for the computer; profiles are never swapped during a game (`idle`); an empty server never empties the iPad (only ids in `deleted` are followed); an address must be https; no nagging outside the grown-ups page. The web build gets a stub instead of the hook.

Rules for `ios/`:

- Never commit `ios/App/App/public` (it holds the licensed audio) or other generated files; `ios/.gitignore` and the root `.gitignore` cover them. Check with `git check-ignore` after changing paths.
- The Apple team ID stays out of the repo: `DEVELOPMENT_TEAM` is empty in `project.pbxproj`; pass it on the command line or choose it in Xcode locally.
- iPad only, iOS 16.4+, status bar hidden, no usage-description keys, no ATS exceptions, no URL schemes. The appId has a dash, which `cap add` rejects but Xcode and `cap sync` accept; do not re-run `cap add`.
- Audio credits in the app are decided at build time (`__AUDIO__` in `vite.config.ts` checks `public/audio/`), because the app shell's file handler cannot be probed with `fetch`. The Phonicademy credit is a license condition whenever letter files are bundled.
- Never resolve a promise with a Capacitor plugin object (it answers `.then`, so the promise never settles); keep the module and call the plugin on it (see `nativeMirror` in `src/store.ts`).
- TestFlight: `pnpm run testflight [--groups A,B] [--notes "..."] [--build N] [--attach] [--dry]`. Key ID, issuer ID and team ID come from the environment (`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_TEAM_ID`), never the repo. The build number is passed to `xcodebuild` (highest on App Store Connect + 1), so `CURRENT_PROJECT_VERSION` in `project.pbxproj` stays 1. Pure helpers are tested in `tests/testflight.test.ts`; the tests never call Apple.
- After changing the web app run `pnpm run ios:sync`. Unsigned check: `xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$(mktemp -d)" CODE_SIGNING_ALLOWED=NO build`.

## Robot plug-in

`src/robots/types.ts` defines `Robot`: `react(word, act, stars)`, `puzzled()`, `faceTurn(side)`, `celebrate(kind, center)`, `status()`. `src/robots/index.ts` has `ROBOT_TYPES` (none, mtiny, fake-tiny) and the `robot` object the game calls; it forwards to the type chosen in `localStorage` (`robot.type`, `robot.address`, `robot.mode`, `robot.sounds`, in `settings.ts`). Defaults: type `none`, empty address. `mtiny.ts` implements the Makeblock mTiny over the HTTP API of https://github.com/mb-dev/robot-mtiny-control (`GET /api/moves?steps=<json>`, `GET /api/status`); `fake-tiny` is the same code pointed at `tools/fake-tiny.mjs` (default `http://localhost:8766`). Rules for any robot: never block the game, swallow every failure, end every routine where it started. To add a robot, write a `Robot`, add an entry to `ROBOT_TYPES`, extend `tests/robots.test.ts`. mTiny routines are tested in `tests/mtiny.test.ts` (distance, rotation, duration limits).

## Testing rules

- Add or update tests with every behaviour change. Pure rules go in `tests/engine.test.ts`; server API tests start `server.mjs` on a free port with a temp `--db` (see `tests/profiles.test.ts`).
- Tests must not touch `data/`, port 8000, real addresses or the network (stub `fetch`).
- Do not add Playwright to the repo. For screenshots, install it in a throwaway directory outside the repo and run the built app on a spare port with a temp database and demo profiles.
- Code style: terse, one-line helpers, short comments saying why. Biome lint must pass; do not enable the formatter or mass-reformat.
