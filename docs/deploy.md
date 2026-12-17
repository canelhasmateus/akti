# Deploy

Akti runs at `https://akti.canelhas.io` from AWS account 729285284372, region us-east-1, with the profile `akti-deploy`.

## What runs where

| Path | Served by | Access |
|---|---|---|
| `/`, `/map`, `/review`, `/assets/*`, `/login.html` | S3 bucket `canelhas-akti`, through CloudFront `E2J08C0BX54HEC` | public; the page has no data in it |
| `/api/*` | Lambda `akti-api` through its function URL | the `akti_session` cookie, set by `/api/login` after a Google sign-in |
| `/data/*` | the bucket's `data/` folder | CloudFront signed cookies, set by `/api/login` |

The Lambda stores events and captures under `store/` in the same bucket. Old API zips sit under `deploy/`.

## Pieces

- `infra/template.yaml`: CloudFormation stack `akti`. It holds the Lambda, its role (S3 `store/*` only, SSM `/akti/*`, its own log group), the function URL, and the CloudFront public key and key group for the signed cookies.
- `scripts/deploy.ts` (`corepack pnpm ship`): everything else. It patches the existing distribution instead of owning it, so the stack never replaces `akti.canelhas.io`.
- SSM Parameter Store: `/akti/session-secret` and `/akti/cf-private-key` (SecureString), `/akti/cf-public-key` (String). No secret is in the repo.
- `.env`: the public Google client id, built into `login.html`.

## Steps

Every step is a dry run unless `--apply` is given, and with `--apply` it asks before each write.

```sh
export AWS_PROFILE=akti-deploy
corepack pnpm ship secrets code stack site data distribution            # dry run, prints the plan
corepack pnpm ship secrets --apply                                     # first time only
corepack pnpm ship code stack --apply                                  # the API
corepack pnpm ship data --apply                                        # the tables, about 81 MB
corepack pnpm ship site --apply                                        # the page
corepack pnpm ship distribution --apply                                # /api/* and /data/* on akti.canelhas.io
```

| Step | Writes | Changes the live site |
|---|---|---|
| `secrets` | two SSM parameters, once | no |
| `code` | `s3://canelhas-akti/deploy/api-<hash>.zip` | no |
| `stack` | stack `akti` | no; the Lambda is reachable only by its own URL until `distribution` runs |
| `data` | `s3://canelhas-akti/data/*` | no; `/data/*` is closed until `distribution` adds the key group, and the default behaviour has no `data/` route today |
| `site` | the page files in the bucket root, deleting the old build | **yes**: `akti.canelhas.io` shows the new page |
| `distribution` | the distribution config, after printing a diff | **yes**: adds `/api/*` and `/data/*` |

`site` before `distribution` leaves a page that cannot sign in for a few minutes. Run them back to back.

## Updating

- New code: `corepack pnpm ship code stack site --apply`.
- New data after a pipeline run: `corepack pnpm ship data --apply`.

## Checking

- `curl -sI https://akti.canelhas.io/api/session` answers `401` when signed out.
- `curl -sI https://akti.canelhas.io/data/items.parquet` answers `403` without the cookies.
- Lambda logs: `aws logs tail /aws/lambda/akti-api --follow`.

## Undo

- The page: the previous build is gone after `site`; rebuild an older commit and run `site` again.
- The distribution: `.cache/deploy/distribution-before.json` holds the previous config. Apply it with `aws cloudfront update-distribution --id E2J08C0BX54HEC --if-match <etag> --distribution-config file://...`.
- The stack: `aws cloudformation delete-stack --stack-name akti` after the distribution no longer points at it.

## Limits

- `akti-deploy` cannot touch Route 53. The DNS record `akti.canelhas.io` CNAME `d1dvkrt9enxqz0.cloudfront.net` does not need to change.
- The extension and the local server use `http://localhost:4180`. To point the extension at the deployed site, set `akti.origin` in its options to `https://akti.canelhas.io`.
