# Roadmap

Read and updated by the `akti` skill in `.agents/skills/akti/SKILL.md`, which defines what each milestone delivers.

## Milestones

- [x] 1 toolchain (2026-12-01)
- [x] 2 import (2026-12-01)
- [x] 3 fetch (2026-12-01)
- [x] 4 embed (2026-12-01)
- [x] 5 map (2026-12-02)
- [x] 6 find (2026-12-02)
- [x] 7 events (2026-12-02)
- [x] 8 review (2026-12-02)
- [x] 9 extension (2026-12-02)
- [x] 10 full run (2026-12-09)
- [x] 11 deploy (2026-12-17)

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
- AWS: profile `akti-deploy` (IAM user `akti-deploy`, account 729285284372, us-east-1) for reads and writes, scoped by the managed policy `akti-deploy`. Route 53 is not in it.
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
- Ingest: `corepack pnpm ingest` fetches the sample (`--sample N`, default 500; `--all` for every item) and writes `pages.parquet`, `text.pack`, the link connections and `ingest.json` to `.data/`. Other flags: `--offline` rebuilds from the cache, `--retry-pending` ignores retry times, `--retry-failed` fetches failed items again, `--fetch-only` skips the snapshot.
- Cache: `.cache/raw/<id>.json.gz` keeps what came back (HTML, PDF text, video info and transcript), so extraction can change without a new fetch. `.cache/pages/` keeps the extracted page, `.cache/pending/` the retry times, `.cache/earliest/` the first Wayback snapshot.
- Sample: items ordered by a hash of seed and id; half from items with a real timestamp. A larger sample contains the smaller one.
- States: an item is fetched, failed with a reason (dead and never archived, or a video that is gone), or pending with a retry time (the archive or YouTube refused: 1 hour and 2 hours). After 6 archive failures or 3 YouTube failures in a row the run stops asking that service and leaves its items pending.
- Pace: 8 pages at once and 1 second between requests to one host; one archive request every 4 seconds, doubling after each failure; one YouTube request every 2.5 seconds. The sample took 17 minutes.
- Dead page: the Wayback snapshot closest to the day the item was saved (2022-04-01 for placeholder items), read raw with `id_`.
- Main text: `@mozilla/readability` over `linkedom`, with block elements on their own lines. Below 200 characters the whole body is used; below 30 words the item's text is its title, description and URL words.
- A page that redirects through `<meta http-equiv="refresh">` is followed once.
- YouTube: one `yt-dlp -J` call for the metadata, then one request for the captions as `json3`. Track order: manual subtitles in the video's language, its original automatic captions, English, anything else. Translated captions are never preferred.
- PDF: `pdftotext` on the first 100 pages; text is capped at 100,000 characters for every kind.
- Published date, first found of: page markup (JSON-LD, meta tags, `<time>`), a date in the URL, the YouTube upload date, the PDF creation date, a modified date (markup, PDF, or a `Last-Modified` header older than 30 days), the earliest Wayback snapshot. `published_source` says which; `modified` and `wayback` are upper bounds.
- Links: taken from the main text when there is one, so menus and footers do not connect items. A link connection needs both ends to be items.
- Text pack: one gzip member per item in `text.pack`; `pages.parquet` holds each item's byte range.
- Embedding model: `Xenova/all-MiniLM-L6-v2`, quantized (q8), 384 dimensions. On 300 items it ranked the 29 pairs already connected by a link or by time best (mean rank 0.184; `multilingual-e5-small` 0.206, `bge-small-en-v1.5` 0.219; 0.5 is chance), spread its scores widest (0.3 to 0.7 against 0.9 to 0.96 for e5) and took half the time (159 s against 276 s and 317 s). The user delegated the pick. It is English-only, and 3 of 465 sample items are in another language.
- Item vector: the mean of up to 8 chunks of 180 words, spread evenly over the text, title first. Stored as int8 in `vectors.bin`, one row per line of `positions.parquet` (`row`). `.cache/vectors/<id>.i8` keeps each item's vector, so only new items are embedded: 0.4 s per item on this machine.
- `corepack pnpm place` embeds, writes the semantic connections (k = 8), and places. The first run lays every item out with UMAP (15 neighbours, seed 42) and cuts regions with k-means (seed 7, about sqrt(n) / 1.5 regions). Later runs keep every position and region and put a new item beside its 8 nearest placed neighbours. `--relayout` lays everything out again.
- Region label: the two words most typical of the region's titles against all titles. The region of items without text is labelled `no text`.

2026-12-02

- Routing by pathname: `/map`, `/review`, anything else is the new tab. One Vite entry plus `login.html`.
- No single-file build: the page lazy-loads transformers.js and reads data over HTTP.
- Tables are read with hyparquet range reads (card columns only on the new tab). Text comes from range reads of `text.pack`.
- Local server: `corepack pnpm serve` on 127.0.0.1:4180, the same handler as the Lambda, `.data/` as the store, no login.
- Events: `events.jsonl`, one JSON event per line, folded into an overlay on the page and into the tables on import. An `edit_comment` with empty text deletes the comment.
- Event times are UTC, shifted by a fixed -3 hours on import to match the log's Brazil wall-clock times. Line numbers continue after the log's last line.
- A capture whose URL does not hash to its item is skipped; under 30 words it does not replace fetched text. Manual connections need both ends to be items.
- Chooser keys: Queue q, Done d, Good g, Premium p, Bad b, History h, Revisit r, Tool t, Wrote w.
- Review: ts-fsrs legacy synchronous API with its default FSRS-6 weights, 5 cards a day, 3 new. ts-fsrs asks for Node 24 and works on 22.
- The browser downloads the MiniLM query model from Hugging Face on the first meaning search.
- Bucket layout: page files at the root, tables under `data/`, events and captures under `store/`.
- Sessions: an HMAC cookie `akti_session` (7 days) plus CloudFront signed cookies for `data/`.
- Full run uses `place --relayout` once: the first layout and regions were cut from 500 items. Positions stay stable after that.

2026-12-09

- Full run: 15,993 items. 13,646 fetched, 1,170 failed with a reason, 1,177 pending with a retry time. 15,493 embedded, 15,993 placed, 80 regions.
- Connections: 17,007 time, 7,907 link, 127,944 semantic.
- The map loads in about 2.6 s on the local server with every item; 20 wheel zooms take 105 ms, 20 pan steps about 580 ms.
- A corrupt cache file counts as missing and is fetched again.
- archive.org answers Node's fetch with 429 but serves curl, so archive.org requests go through curl. A retry pass recovered 511 pages: 14,157 fetched, 1,424 failed with a reason, 412 pending.
- `place` re-embeds an item when its page file is newer than its vector, and re-places it beside its new neighbours. Other items keep their spot.

2026-12-16

- Google sign-in: OAuth web client `akti-web` in project `akti-518001`, client id `667673420461-vvvn5p0psq3q8pd8s3to9k8hh3rvma58.apps.googleusercontent.com`. Origins `https://akti.canelhas.io` and `http://localhost:4180`, no redirect URIs, no secret used. Audience External, kept in Testing with one test user. The id is public and lives in `.env` for the page and `GOOGLE_CLIENT_ID` for the Lambda.

2026-12-17

- Deploy: CloudFormation stack `akti` owns the Lambda, its role, the function URL and the CloudFront key group. `corepack pnpm ship` patches the existing distribution and syncs the bucket, so the stack never owns `akti.canelhas.io`. Every write asks first. See `docs/deploy.md`.
- Secrets live in SSM under `/akti/`; the Lambda reads them on cold start.
- The bucket and distribution are in us-east-1, not sa-east-1.
- `/map` and `/review` are copies of `index.html` in the bucket, so `/data/*` denials stay 403 instead of becoming a page.
- The API bundle leaves out the AWS SDK, which the Node 22 Lambda runtime provides: 17 KB.
- Deployed 2026-12-17: stack `akti` (Lambda `akti-api`, key group `f16715fc-e6c7-4e15-8483-8cea98b8bab6`, key `K8ZBOAN4E13TA`), 8 data files (81 MB) under `data/`, the new page, and `/api/*` plus `/data/*` on the distribution. Checked: `/api/session` 401, `/data/*` 403 without cookies, 200 and 206 range reads with signed cookies, signed-out `/map` goes to the Google button. A real sign-in is untested.
- Extension 0.2.0 defaults to `https://akti.canelhas.io`; the options page can switch it to `http://localhost:4180`. Build: `corepack pnpm build:extension` into `dist-extension/`, loaded unpacked.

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

- Newer captures from other machines: limni gets updated later, and the import re-runs.
- Whether limni stays public. Its `articles.tsv` exposes the reading history.
- 63 rows carry midnight timestamps on six days of April 2022 (4, 5, 13, 14, 15, 16), each shared by 20 rows or fewer, so the placeholder rule counts them as real. They produce 408 of the 17,007 time connections. Treating every exact-midnight timestamp as a placeholder would remove them.
- Dismissed `link` and `semantic` connections are dropped only on import; a later `ingest` or `place` restores them until the next import. The page hides them anyway.
- `place` embeds from `.cache/pages`, so captured text is not embedded yet.
- Panning costs about 29 ms a step with every item; filtering visible items on each frame is the likely cause.
- About 20 failures are timeouts or dropped connections and could be retried.
- Untested: a real Google sign-in on the live site; whether Chrome sends the `SameSite=Lax` session and CloudFront cookies with the extension's save and new-tab requests; how long about 3,900 transcripts take under rate limits, Lambda cold start.
