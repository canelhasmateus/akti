import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createInterface } from 'node:readline/promises'

const profile = process.env.AWS_PROFILE ?? 'akti-deploy'
const region = 'us-east-1'
const bucket = 'canelhas-akti'
const distribution = 'E2J08C0BX54HEC'
const stack = 'akti'
const routes = ['map', 'review']
const clientId = '667673420461-vvvn5p0psq3q8pd8s3to9k8hh3rvma58.apps.googleusercontent.com'
const allowed = 'mateus.canelhas@gmail.com'
const root = join(import.meta.dirname, '..')
const work = join(root, '.cache', 'deploy')
mkdirSync(work, { recursive: true })

const steps = ['secrets', 'code', 'stack', 'site', 'data', 'distribution'] as const
type Step = (typeof steps)[number]
const args = process.argv.slice(2)
const wanted = args.filter((arg) => !arg.startsWith('--')) as Step[]
const apply = args.includes('--apply')
const yes = args.includes('--yes')
for (const step of wanted) if (!steps.includes(step)) throw new Error(`unknown step ${step}; steps are ${steps.join(', ')}`)

function aws(...command: string[]): string {
  return execFileSync('aws', [...command, '--profile', profile, '--region', region], { encoding: 'utf8', maxBuffer: 64_000_000 })
}
function tryAws(...command: string[]): string | undefined {
  try {
    return aws(...command)
  } catch {
    return undefined
  }
}
async function confirm(what: string): Promise<boolean> {
  if (!apply) {
    console.log(`[dry run] would ${what}`)
    return false
  }
  if (yes) return true
  const ask = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await ask.question(`${what}? [y/N] `)
  ask.close()
  return answer.trim().toLowerCase() === 'y'
}
const outputs = (): Record<string, string> => {
  const text = tryAws('cloudformation', 'describe-stacks', '--stack-name', stack, '--query', 'Stacks[0].Outputs', '--output', 'json')
  return Object.fromEntries((text ? (JSON.parse(text) ?? []) : []).map((output: { OutputKey: string; OutputValue: string }) => [output.OutputKey, output.OutputValue]))
}

async function secrets(): Promise<void> {
  const have = (name: string) => tryAws('ssm', 'get-parameter', '--name', name, '--query', 'Parameter.Name', '--output', 'text') !== undefined
  const keyFile = join(work, 'cf-private.pem')
  const publicFile = join(work, 'cf-public.pem')
  if (!have('/akti/session-secret')) {
    if (await confirm('create SSM SecureString /akti/session-secret (random 48 bytes)')) {
      const secret = execFileSync('openssl', ['rand', '-base64', '48'], { encoding: 'utf8' }).trim()
      aws('ssm', 'put-parameter', '--name', '/akti/session-secret', '--type', 'SecureString', '--value', secret)
    }
  } else console.log('secrets: /akti/session-secret exists')
  if (!have('/akti/cf-private-key')) {
    if (await confirm('create a 2048-bit RSA key and store its private half as SSM SecureString /akti/cf-private-key')) {
      execFileSync('openssl', ['genrsa', '-out', keyFile, '2048'], { stdio: 'ignore' })
      execFileSync('openssl', ['rsa', '-in', keyFile, '-pubout', '-out', publicFile], { stdio: 'ignore' })
      aws('ssm', 'put-parameter', '--name', '/akti/cf-private-key', '--type', 'SecureString', '--value', readFileSync(keyFile, 'utf8'))
      aws('ssm', 'put-parameter', '--name', '/akti/cf-public-key', '--type', 'String', '--value', readFileSync(publicFile, 'utf8'))
      writeFileSync(keyFile, '')
    }
  } else console.log('secrets: /akti/cf-private-key exists')
}

function codeKey(): string {
  const zip = join(work, 'api.zip')
  if (!existsSync(zip)) throw new Error('run the code step first')
  const sum = execFileSync('sha256sum', [zip], { encoding: 'utf8' }).slice(0, 16)
  return `deploy/api-${sum}.zip`
}

async function code(): Promise<void> {
  execFileSync('corepack', ['pnpm', 'build:api'], { cwd: root, stdio: 'inherit' })
  const zip = join(work, 'api.zip')
  execFileSync('rm', ['-f', zip])
  execFileSync('zip', ['-j', '-q', zip, join(root, 'dist-api', 'index.mjs')])
  const key = codeKey()
  if (await confirm(`upload the API zip to s3://${bucket}/${key}`)) aws('s3', 'cp', zip, `s3://${bucket}/${key}`)
}

async function stackStep(): Promise<void> {
  const publicKey = tryAws('ssm', 'get-parameter', '--name', '/akti/cf-public-key', '--query', 'Parameter.Value', '--output', 'text')?.trim()
  if (!publicKey) throw new Error('run the secrets step first')
  const parameters = [`CodeKey=${codeKey()}`, `GoogleClientId=${clientId}`, `AllowedEmails=${allowed}`, `SigningPublicKey=${publicKey}`]
  aws('cloudformation', 'validate-template', '--template-body', `file://${join(root, 'infra', 'template.yaml')}`)
  if (await confirm(`create or update CloudFormation stack ${stack} (Lambda akti-api, its role and log group, a function URL, a CloudFront public key and key group)`)) {
    try {
      aws('cloudformation', 'deploy', '--stack-name', stack, '--template-file', join(root, 'infra', 'template.yaml'), '--capabilities', 'CAPABILITY_NAMED_IAM', '--no-fail-on-empty-changeset', '--parameter-overrides', ...parameters)
    } finally {
      console.log(tryAws('cloudformation', 'describe-stack-events', '--stack-name', stack, '--max-items', '8', '--query', 'StackEvents[].[ResourceStatus,LogicalResourceId,ResourceStatusReason]', '--output', 'text') ?? '')
    }
    console.log(outputs())
  }
}

async function site(): Promise<void> {
  execFileSync('corepack', ['pnpm', 'build'], { cwd: root, stdio: 'inherit' })
  console.log(aws('s3', 'sync', join(root, 'dist'), `s3://${bucket}/`, '--exclude', 'data/*', '--exclude', 'store/*', '--exclude', 'deploy/*', ...routes.flatMap((route) => ['--exclude', route]), '--dryrun').trim() || 'site: no changes')
  if (await confirm(`sync dist/ to s3://${bucket}/ and invalidate the HTML on CloudFront`)) {
    // Hashed assets are immutable. Old ones are kept (no --delete): a browser showing a stale HTML page
    // (see stale-while-revalidate below) must still be able to load the scripts that page names.
    aws('s3', 'sync', join(root, 'dist'), `s3://${bucket}/`, '--exclude', 'data/*', '--exclude', 'store/*', '--exclude', 'deploy/*', ...routes.flatMap((route) => ['--exclude', route]), '--exclude', 'index.html', '--exclude', 'login.html', '--cache-control', 'public, max-age=31536000, immutable')
    // HTML: CloudFront keeps it for a year and is invalidated below on every deploy. Browsers show their copy
    // at once and refresh it in the background, so an open never waits on the network; a deploy shows up
    // on the open after the first one that sees it.
    const html = 'public, max-age=0, s-maxage=31536000, stale-while-revalidate=604800'
    aws('s3', 'cp', join(root, 'dist', 'index.html'), `s3://${bucket}/index.html`, '--cache-control', html)
    aws('s3', 'cp', join(root, 'dist', 'login.html'), `s3://${bucket}/login.html`, '--cache-control', 'no-cache')
    for (const route of routes) aws('s3', 'cp', join(root, 'dist', 'index.html'), `s3://${bucket}/${route}`, '--cache-control', html, '--content-type', 'text/html; charset=utf-8')
    const paths = ['/', '/index.html', '/login.html', ...routes.map((route) => `/${route}`)]
    const id = aws('cloudfront', 'create-invalidation', '--distribution-id', distribution, '--paths', ...paths, '--query', 'Invalidation.Id', '--output', 'text').trim()
    console.log(`site: invalidating ${paths.join(' ')} (${id})`)
    pruneAssets()
  }
}

// Old hashed assets stay around so a cached (stale) HTML page can still load them; after 30 days nothing
// still points at them, so assets the current build does not use are deleted.
function pruneAssets(): void {
  const keep = new Set(readdirSync(join(root, 'dist', 'assets')).map((name) => `assets/${name}`))
  const cutoff = Date.now() - 30 * 86_400_000
  const listed = JSON.parse(aws('s3api', 'list-objects-v2', '--bucket', bucket, '--prefix', 'assets/', '--query', 'Contents[].[Key,LastModified]', '--output', 'json') || '[]') as [string, string][] | null
  const old = (listed ?? []).filter(([key, modified]) => !keep.has(key) && Date.parse(modified) < cutoff).map(([key]) => key)
  for (const key of old) aws('s3', 'rm', `s3://${bucket}/${key}`)
  console.log(`site: pruned ${old.length} assets older than 30 days`)
}

// The map file is stored uncompressed and sent gzipped: about 1.4 MB on the wire instead of 3.5 MB. It is always
// read whole (never by Range), so Content-Encoding is safe here; text.pack is read by ranges and stays as it is.
function uploadMap(): void {
  const gz = join(work, 'map.parquet.gz')
  execFileSync('sh', ['-c', `gzip -9 -c "${join(root, '.data', 'map.parquet')}" > "${gz}"`])
  aws('s3', 'cp', gz, `s3://${bucket}/data/map.parquet`, '--content-encoding', 'gzip', '--content-type', 'application/octet-stream', '--cache-control', dataCache)
  console.log(`data: map.parquet ${(statSync(gz).size / 1e6).toFixed(2)} MB gzipped`)
}

// Edge keeps data for a year (invalidated on upload); browsers revalidate every time, and the app keeps its own
// decoded copy in IndexedDB keyed by ETag.
const dataCache = 'max-age=0, s-maxage=31536000, must-revalidate'

async function data(): Promise<void> {
  // map.parquet joins items, pages and positions so the app loads the map in one request; rebuild it from them.
  execFileSync('corepack', ['pnpm', 'exec', 'tsx', join(root, 'pipeline', 'mapfile.ts')], { cwd: root, stdio: 'inherit' })
  const files = readdirSync(join(root, '.data')).filter((name) => /\.(parquet|pack|bin)$/.test(name) && name !== 'map.parquet')
  const size = files.reduce((sum, name) => sum + statSync(join(root, '.data', name)).size, 0)
  if (await confirm(`upload ${files.length} data files (${(size / 1e6).toFixed(1)} MB) and a gzipped map.parquet to s3://${bucket}/data/`)) {
    aws('s3', 'sync', join(root, '.data'), `s3://${bucket}/data/`, '--exclude', '*', ...files.flatMap((name) => ['--include', name]), '--cache-control', dataCache)
    uploadMap()
    const id = aws('cloudfront', 'create-invalidation', '--distribution-id', distribution, '--paths', '/data/*', '--query', 'Invalidation.Id', '--output', 'text').trim()
    console.log(`data: invalidating /data/* (${id})`)
  }
  const events = join(root, '.data', 'events.jsonl')
  if (existsSync(events) && !tryAws('s3api', 'head-object', '--bucket', bucket, '--key', 'store/events.jsonl')) {
    if (await confirm(`seed s3://${bucket}/store/events.jsonl from .data/events.jsonl`)) aws('s3', 'cp', events, `s3://${bucket}/store/events.jsonl`)
  }
}

type Config = Record<string, any>
function plan(config: Config, apiDomain: string, keyGroup: string): Config {
  const next = structuredClone(config)
  const s3Origin = next.Origins.Items[0].Id
  const apiOrigin = { Id: 'akti-api', DomainName: apiDomain, OriginPath: '', CustomHeaders: { Quantity: 0 }, CustomOriginConfig: { HTTPPort: 80, HTTPSPort: 443, OriginProtocolPolicy: 'https-only', OriginSslProtocols: { Quantity: 1, Items: ['TLSv1.2'] }, OriginReadTimeout: 30, OriginKeepaliveTimeout: 5 }, ConnectionAttempts: 3, ConnectionTimeout: 10, OriginShield: { Enabled: false } }
  next.Origins.Items = [...next.Origins.Items.filter((origin: Config) => origin.Id !== 'akti-api'), apiOrigin]
  next.Origins.Quantity = next.Origins.Items.length
  const methods = (all: boolean) => (all ? { Quantity: 7, Items: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'POST', 'PATCH', 'DELETE'], CachedMethods: { Quantity: 2, Items: ['GET', 'HEAD'] } } : { Quantity: 2, Items: ['GET', 'HEAD'], CachedMethods: { Quantity: 2, Items: ['GET', 'HEAD'] } })
  const base = { TrustedSigners: { Enabled: false, Quantity: 0 }, ViewerProtocolPolicy: 'redirect-to-https', SmoothStreaming: false, Compress: true, LambdaFunctionAssociations: { Quantity: 0 }, FunctionAssociations: { Quantity: 0 }, FieldLevelEncryptionId: '' }
  const behaviors = [
    { ...base, PathPattern: '/api/*', TargetOriginId: 'akti-api', AllowedMethods: methods(true), TrustedKeyGroups: { Enabled: false, Quantity: 0 }, CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad', OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac' },
    // Data is cached at the edge (CachingOptimized): signed cookies are still checked on every request before the
    // cache is used, and the data step invalidates /data/* whenever files change. Without this every request
    // went to S3 in us-east-1, about 400 ms from Brazil even for a 4 KB file.
    { ...base, PathPattern: '/data/*', TargetOriginId: s3Origin, AllowedMethods: methods(false), TrustedKeyGroups: { Enabled: true, Quantity: 1, Items: [keyGroup] }, CachePolicyId: '658327ea-f89d-4fab-a63d-7e88639e58f6', OriginRequestPolicyId: '88a5eaf4-2fd4-4709-b370-b4c650ea3fcf' }
  ]
  const others = (next.CacheBehaviors.Items ?? []).filter((behavior: Config) => !['/api/*', '/data/*'].includes(behavior.PathPattern))
  next.CacheBehaviors = { Quantity: others.length + behaviors.length, Items: [...behaviors, ...others] }
  return next
}

async function distributionStep(): Promise<void> {
  const found = outputs()
  if (!found.ApiDomain || !found.KeyGroupId) throw new Error('run the stack step first')
  const current = JSON.parse(aws('cloudfront', 'get-distribution-config', '--id', distribution))
  const next = plan(current.DistributionConfig, found.ApiDomain, found.KeyGroupId)
  const before = join(work, 'distribution-before.json')
  const after = join(work, 'distribution-after.json')
  writeFileSync(before, JSON.stringify(current.DistributionConfig, null, 2))
  writeFileSync(after, JSON.stringify(next, null, 2))
  try {
    execFileSync('diff', ['-u', before, after], { stdio: 'inherit' })
    console.log('distribution: no changes')
    return
  } catch {}
  if (await confirm(`update CloudFront distribution ${distribution} (akti.canelhas.io) with the diff above`)) {
    aws('cloudfront', 'update-distribution', '--id', distribution, '--if-match', current.ETag, '--distribution-config', `file://${after}`)
    aws('cloudfront', 'create-invalidation', '--distribution-id', distribution, '--paths', '/index.html', '/login.html', '/map', '/review')
    console.log('distribution: updated; it takes a few minutes to deploy')
  }
}

const run: Record<Step, () => Promise<void>> = { secrets, code, stack: stackStep, site, data, distribution: distributionStep }
if (wanted.length === 0) {
  console.log(`usage: corepack pnpm ship <step...> [--apply] [--yes]\nsteps, in order: ${steps.join(', ')}\nwithout --apply every step only prints what it would do`)
  process.exit(0)
}
for (const step of wanted) {
  console.log(`\n== ${step}${apply ? '' : ' (dry run)'}`)
  await run[step]()
}
void relative
