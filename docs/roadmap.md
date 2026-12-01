# Roadmap

Read and updated by the `akti` skill in `.agents/skills/akti/SKILL.md`, which defines what each milestone delivers.

## Milestones

- [x] 1 toolchain (2026-12-01)
- [ ] 2 import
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
- Untested: how CloudFront limits files to a session, how the extension's new tab carries it, how long about 3,900 transcripts take under rate limits, range reads with a small Parquet reader, Lambda cold start.
