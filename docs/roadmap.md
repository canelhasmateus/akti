# Roadmap

Read and updated by the `akti` skill in `.agents/skills/akti/SKILL.md`, which defines what each milestone delivers.

## Milestones

- [x] 1 toolchain (2026-12-01)
- [x] 2 import (2026-12-01)
- [ ] 3 fetch
- [ ] 4 embed
- [ ] 5 map
- [ ] 6 find
- [ ] 7 events
- [ ] 8 review
- [ ] 9 extension
- [ ] 10 full run
- [ ] 11 deploy

## Later

- limni notes as items
- a Lambda that ingests one capture, so a new item is placed without this machine
- retire the hotkey scripts in ormos once the extension captures

## Decided

2026-12-01

- Store: S3 only, no database. Parquet tables plus an events file the API appends with `If-Match`. Measured on the log: 306 KB for history, 357 KB for items, 27 ms to rewrite a table.
- DuckDB runs on this machine only, to build the tables and query them.
- Backend: one Lambda behind the same CloudFront at `/api/*`. Heavy processing runs on this machine.
- Access: private. Google sign-in for `mateus.canelhas@gmail.com` only.
- Node: one per distinct URL, YouTube included.
- Connections: time (30 min, real timestamps only), link, semantic, manual, came_from.
- Text: one fetch per URL, Wayback for dead pages, `yt-dlp` transcripts, `pdftotext` for PDFs. Text the extension captured wins.
- Embeddings: a small local model through `transformers.js`, the same in Node and in the browser. The model is picked in milestone 4.
- Map: zoomable canvas, regions far, cards near, lines only for the focused item. Positions are stable.
- Review: `ts-fsrs` with a recall step. A grade is one event.
- Capture and new tab: a Chrome extension, loaded unpacked.
- Stack: Svelte 5, Vite 8, pnpm through corepack, TypeScript scripts on Node 22.
- `articles.tsv` is a re-runnable import. Akti never writes to limni.
- AWS: profile `luanaramos` for reads only, until a profile that can write is named.
- pnpm 10.34.9, pinned in `package.json`. The system corepack is 0.24.0 and looks for `bin/pnpm.cjs`, which pnpm 11 and 12 no longer ship.
- TypeScript 6.0.3, because `svelte-check` 4.7.9 accepts TypeScript 5 or 6.
- The existing components keep Svelte 4 syntax until milestones 5 to 8 replace them.
- Approvals: on 2026-12-01 the user pre-approved installs, milestone acceptance and local commits. Pushes never happen, and each AWS upload or deploy still needs its own yes.
- Import: `corepack pnpm import-log` reads the log and writes `items.parquet`, `history.parquet`, `connections.parquet` and `import.json` to `.data/`. Pipeline code lives in `pipeline/`, code the page shares in `src/lib/`. The script is not called `import` because `pnpm import` is a pnpm command that deletes the lockfile.
- URL identity: two rows are one item when they share host (without `www.`), port, path (without trailing slashes), query (without trackers) and hash route (`#/...` or `#!...`). The scheme and other fragments are ignored. Trackers are `utm_*`, `fbclid`, `gclid`, `gi`, `igshid`, `mc_cid`, `mc_eid`, `_hsenc`, `_hsmi`, `email_work_card` and `source=rss...`. Every form of a YouTube video (`watch`, `youtu.be`, `shorts`, `embed`, `live`) is one item. This turns 16,436 distinct strings into 15,993 items. An item keeps the URL of its latest row, without trackers.
- Item id: 11 base-36 characters from a 53-bit hash of the identity. The import stops if two identities share an id.
- Kinds: the 13 kinds in `src/lib/kinds.ts`, matched without case. Rows with another kind (`false` 3 times, `Skip` once) are reported and skipped, like the 6 rows that are no URL.
- Status tie: when two rows of an item share a timestamp, the later line wins.
- Placeholders are counted over every row that has a timestamp, skipped rows included: 7 timestamps, 13,196 of the 17,318 kept rows.
- Time connections: 17,007 pairs over 3,048 items, one per pair, with `score = 1 - gap / 30 min` for the closest pair of rows. A re-run replaces the time connections and keeps every other type in `connections.parquet`.
- Parquet is written with snappy, which `hyparquet` reads without the `hyparquet-compressors` package.
- TypeScript target is `es2022`, for top-level `await` in scripts.

## Rejected

2026-12-01

- React.
- DuckDB in the browser: the engine is 6.2 MB compressed, about 20 times a 300 KB table.
- DuckDB in the API Lambda: saving an event needs no SQL, and the binding is about 100 MB. Reopen if SQL queries must be served.
- A database server (Neon, Aurora DSQL, Aurora Serverless, DynamoDB): one writer and small data.
- A local-only app: capture happens on three operating systems.
- Storing comments in limni: limni is a public repo.
- Deferring YouTube transcripts and PDF text.

## Open

- An AWS profile that can write (milestone 11).
- A Google OAuth client id (milestone 11).
- Newer captures from other machines: limni gets updated later, and the import re-runs.
- Whether limni stays public. Its `articles.tsv` exposes the reading history.
- 63 rows carry midnight timestamps on six days of April 2022 (4, 5, 13, 14, 15, 16), each shared by 20 rows or fewer, so the placeholder rule counts them as real. They produce 408 of the 17,007 time connections. Treating every exact-midnight timestamp as a placeholder would remove them.
- Untested: how CloudFront limits files to a session, how the extension's new tab carries it, how long about 3,900 transcripts take under rate limits, range reads with a small Parquet reader, Lambda cold start.
