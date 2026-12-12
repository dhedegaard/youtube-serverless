# CLAUDE.md

## Commands

Scripts are in `package.json`. CI runs `typecheck`, `lint`, `build` (dummy env + a throwaway
MongoDB service, so the homepage prerenders) and `test:unit` — never the Playwright suite
(`test:integration`, alias `playwright`).

There is **no `format` script** and `npm run lint` is **ESLint-only** — Prettier is not
wired into lint or CI. Formatting follows `.prettierrc.json` (no semicolons, single quotes,
`printWidth` 100, `prettier-plugin-tailwindcss`); run `npx prettier --write` on changed
files manually before committing — but **only on code files**. Do not run it on `CLAUDE.md` or
other markdown: it reformats the whole file (`*emphasis*` → `_emphasis_`, blank lines after list
intros), burying the real change in unrelated churn. Hand-edit markdown instead.
Hand-wrap markdown at 100 characters; check with a character count, not `awk length` (bytes).

There are two distinct test layers:
- **Unit (Vitest, `*.test.ts`)** live in a `__tests__/` directory next to the module they
  cover (e.g. `src/clients/youtube/__tests__/playlist-items.test.ts`). No network, no env, no
  server — fast and CI-safe. This is the layer to extend for pure logic. Config:
  `vitest.config.ts` (only matches `src/**/__tests__/**/*.test.ts`). Single test:
  `npx vitest run path/to/file.test.ts` or `npx vitest run -t "name"`.
  The MongoDB client is unit-testable without a DB: `vi.mock('mongodb', …)` with mocks from
  `vi.hoisted`, then `await import('../index')`
  (see `src/clients/mongodb/__tests__/close.test.ts`).
- **Integration (Playwright, `*.spec.ts`)** live in `tests/`. Single test:
  `npx playwright test -g "name"`. Three gotchas:
  - Playwright's `webServer` runs `npm run build && npm run start`, so it always serves a
    **fresh production build** (no manual `npm run build` needed; `timeout` is raised for the
    cold build). It deliberately does **not** use the dev server: the Next dev runtime fails to
    hydrate React under Playwright's Chromium (HMR WebSocket handshake fails), so client
    interactions like the shorts toggle never fire — only the production build hydrates reliably.
  - `tests/api.spec.ts` and `tests/frontpage.spec.ts` hit the **live YouTube Data API and the
    real MongoDB**, and `/api/fetch-data` / `/api/refresh-channels` **mutate the database**.
    They need real env, so they are **local-only** — CI runs only `test:unit`.
  - `tests/frontpage.spec.ts` only reads, so it's safe to run against prod data:
    `direnv exec . npx playwright test tests/frontpage.spec.ts`. `api.spec.ts` writes prod data.

Other notes:
- Node 26, ESM (`"type": "module"`). TypeScript is `@tsconfig/strictest` and ESLint is
  `strictTypeChecked` — expect `noUncheckedIndexedAccess`, so index/env access uses bracket
  notation (`process.env['X']`, `styles['title']`).
- `npm run build` prints **no JS size columns** (only Route/Revalidate/Expire), so bundle-size
  questions need measuring by hand:
  `find .next/static/chunks -name '*.js' -exec cat {} + | gzip -c | wc -c`. Compare branches with
  a clean `.next` each time.

## Environment

`SERVER_ENV` (`src/utils/server-env.ts`) parses env via zod **at module import time**, so the
app and most route modules fail to load if any are missing. Set them in `.envrc` (direnv):
`MONGODB_URI`, `YOUTUBE_API_KEY`, `SECRET` (and optionally `CRON_SECRET`). Never import
`server-env` into code meant to be unit-tested without env.

- `.envrc`'s `MONGODB_URI` is the **production** database: local `fetch-data`/`refresh-channels`
  runs (incl. `tests/api.spec.ts`) write prod data. For read-only scratch scripts:
  `direnv exec . env NODE_PATH=$PWD/node_modules node <script>.cjs`.
  Use this to check a suspected data bug against prod before reporting it (e.g. count stored
  videos by `shortDetectionMethod`/null duration); keep such scripts in the scratchpad.

## Architecture

A YouTube subscription replacement: it tracks a set of channels, periodically pulls their
latest uploads into MongoDB, and renders them as a grid. The frontend never calls YouTube
directly — it only reads pre-computed videos from the DB.

**Data flow:** `POST /api/fetch-data` (run on a schedule by an external caller — see below; the
`CRON_SECRET` auth in `src/utils/api-helpers.ts` is left from Vercel Cron) is the heavy refresh
job. Per channel it:
lists the uploads playlist (`getVideosForChannelId`), fetches durations/live status
(`getContentDetailsForVideos`), classifies shorts, sorts newest-first, keeps the latest ~120,
and writes them. The homepage server component reads that stored set. The YouTube client lives
in `src/clients/youtube/`; the Mongo client + all DB access in `src/clients/mongodb/`.

- Nothing in the repo schedules `fetch-data`: Vercel cron was dropped (Hobby plan), so an external
  caller POSTs it. Trigger by hand with
  `direnv exec . sh -c 'curl -X POST -H "Authorization: $SECRET" https://ut.dhedegaard.dk/api/fetch-data'`;
  its JSON (`shortsProbes`, `carriedOverVideos`, `failedChannels`) is the main diagnostic, since
  Hobby keeps runtime logs only ~1 h. Functions run in EU regions (`fra1`/`arn1`).
  After a push, wait for the deploy before triggering: `vercel --scope <team> inspect <url> --wait`.

**MongoDB shape (`youtube-serverless` db):** two collections. `channels` holds one document per
tracked channel. `videos` holds a **single document** with a `videos` array — written with
`updateOne({}, …, { upsert: true })` and read with `findOne()`. Stored videos may predate the
shorts fields, so `normalizeStoredVideo` backfills `isShort`/`shortDetectionMethod` on read.
`getLatestVideos` is `unstable_cache`d (1 h, tag `latest-videos`) for rendering; refresh logic must
use the uncached `getStoredVideos` — writes from another process don't invalidate the cache.

**Frontend:** App Router, React 19 with the **React Compiler enabled** (`reactCompiler: true`).
Manual `useMemo`/`useCallback`/`memo` are kept intentionally as a safety net alongside the
compiler — **do not strip them**; adding them is fine too. The page (`src/app/page.tsx`) is a
server component pulling the latest 60 via `getVideos` (`src/app/actions.ts`, a plain server
function, deliberately not `'use server'` so it isn't a public endpoint). Shorts are hidden by
default and the "Show shorts" toggle is **purely client-side** (`?showShorts=1`), driven through
`window.history` and kept in sync with Next's `useSearchParams` (`src/hooks/use-search-params.ts`).
Because filtering happens client-side over the already-fetched set, the visible long-video count
varies with how many of the latest videos are shorts. Styling is Tailwind v4 + daisyUI.

**API routes** (all under `src/app/api/`, all gated by `isApiRequestAuthenticated`, which accepts
`Authorization: Bearer <CRON_SECRET>`, `Authorization: <SECRET>`, or `?token=<SECRET>`).
`add-channel` persists only with `?store=true`. Auth is split for testability:
`isApiRequestAuthenticated` (`api-helpers.ts`) just adapts a `NextRequest` + `SERVER_ENV` into
the pure `isAuthorized` (`is-authorized.ts`), which holds the actual logic and is the unit-tested
part. The `cronSecret != null` guard there is load-bearing — without it a missing `CRON_SECRET`
would match the literal header `Bearer undefined`.

## Conventions

- **zod is the validation layer everywhere**, imported as `import * as z from 'zod/mini'` — the
  tree-shakeable entrypoint, never bare `'zod'`. Mini has **no method chaining**: wrappers are
  functions (`z.optional(x)`, `z.nullable(x)`, `z.readonly(x)`, `z.safeExtend(base, {…})` — prefer
  `safeExtend` over `extend`, which lets an overlapping key silently replace the base's with an
  incompatible type) and refinements go through `.check(…)` (`z.string().check(z.minLength(1))`,
  `z.array(x).check(z.maxLength(50))`, `z.int().check(z.positive())`). Runtime-validated function
  signatures via `z.function({...}).implementAsync(...)` work unchanged. When an
  `interface X extends z.infer<typeof schema>` is used as an array/element type, the codebase casts
  `schema as z.ZodMiniType<X, X>` (mini's name for `ZodType`) — this is intentional and
  repository-wide; keep it for consistency. Parsing uniformly uses `parseAsync`.
- Keep network/`fetch` and `SERVER_ENV` access out of pure logic so it stays unit-testable — see
  `src/clients/youtube/playlist-items.ts` (pure parse + filter) vs `index.ts` (does the fetch).
