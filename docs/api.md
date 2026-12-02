# API

One handler, `handle(request, env)` in `api/handler.ts`, runs as a local server (`corepack pnpm serve`, port 4180, `.data/` as the store, no login) and as the Lambda behind CloudFront (S3 as the store, Google sign-in).

## Store

```ts
type Stored = { body: Uint8Array; etag: string }
type Store = {
  get(name: string): Promise<Stored | undefined>
  put(name: string, body: Uint8Array, when?: { ifMatch?: string; ifNoneMatch?: '*' }): Promise<{ etag: string } | 'conflict'>
}
```

Names the API writes: `events.jsonl` (one event per line, see `src/lib/events.ts`) and `captures/<item>.json.gz`.

## Routes

| Route | Body | Answer |
|---|---|---|
| `GET /api/session` | | `200 {email}` or `401` |
| `POST /api/login` | `{credential}` (a Google ID token) | `200 {email}` and the session cookies, or `403` |
| `POST /api/logout` | | `204`, cookies cleared |
| `GET /api/events` | | `200` the events file as `application/x-ndjson`, with `ETag`; an empty body when there is none |
| `POST /api/events` | `{events: Draft[]}` | `200 {events: AktiEvent[]}` as saved, or `400 {error}` |
| `POST /api/capture` | `{url, kind, title?, from?, text?}` | `200 {item, event}`, or `400 {error}` |
| `GET /data/<file>` | | local server only: a file of `.data/`, with `Range` and `ETag`. Deployed, CloudFront serves these from the bucket. |

Every route but `login` answers `401` without a session, unless login is off (local).

An append reads `events.jsonl`, adds the lines and writes it back with `If-Match` (or `If-None-Match: *` when the file is new). On a conflict it reads again, at most 5 times.

A capture stores `{url, title, text, from, at}` gzipped at `captures/<item>.json.gz`, then appends one `capture` event. `item` is `address(url).id` from `src/lib/url.ts`.
