import { createSign } from 'node:crypto'
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda'
import { handle, type Env } from './handler'
import { s3Store } from './store'

let env: Env | undefined

async function secrets(): Promise<Record<string, string>> {
  const prefix = process.env.SECRETS_PREFIX ?? '/akti/'
  const { SSMClient, GetParametersCommand } = await import('@aws-sdk/client-ssm')
  const answer = await new SSMClient({}).send(new GetParametersCommand({ Names: [prefix + 'session-secret', prefix + 'cf-private-key'], WithDecryption: true }))
  const found = Object.fromEntries((answer.Parameters ?? []).map((parameter) => [parameter.Name!.slice(prefix.length), parameter.Value!]))
  if (!found['session-secret'] || !found['cf-private-key']) throw new Error('missing secrets under ' + prefix)
  return found
}

function signedCookies(key: string): string[] {
  const keyId = process.env.CF_KEY_ID
  const domain = process.env.SITE_DOMAIN
  if (!keyId || !key || !domain) return []
  const policy = JSON.stringify({ Statement: [{ Resource: `https://${domain}/*`, Condition: { DateLessThan: { 'AWS:EpochTime': Math.floor(Date.now() / 1000) + 7 * 24 * 3600 } } }] })
  const safe = (text: string) => text.replace(/\+/g, '-').replace(/=/g, '_').replace(/\//g, '~')
  const signature = createSign('RSA-SHA1').update(policy).sign(key, 'base64')
  const tail = '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800'
  return [
    `CloudFront-Policy=${safe(Buffer.from(policy).toString('base64'))}${tail}`,
    `CloudFront-Signature=${safe(signature)}${tail}`,
    `CloudFront-Key-Pair-Id=${keyId}${tail}`
  ]
}

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  if (!env) {
    const found = await secrets()
    env = {
    store: await s3Store(process.env.BUCKET!),
    login: {
      secret: found['session-secret'],
      clientId: process.env.GOOGLE_CLIENT_ID!,
      allowed: (process.env.ALLOWED_EMAILS ?? '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean),
      extraCookies: () => signedCookies(found['cf-private-key'])
    }
    }
  }
  const headers = new Headers()
  for (const [key, value] of Object.entries(event.headers ?? {})) if (value) headers.set(key, value)
  if (event.cookies?.length) headers.set('cookie', event.cookies.join('; '))
  const url = `https://${event.requestContext.domainName}${event.rawPath}${event.rawQueryString ? `?${event.rawQueryString}` : ''}`
  const method = event.requestContext.http.method
  const body = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body) : undefined
  const answer = await handle(new Request(url, { method, headers, body: ['GET', 'HEAD'].includes(method) ? undefined : body }), env)
  const cookies = answer.headers.getSetCookie()
  answer.headers.delete('set-cookie')
  return { statusCode: answer.status, headers: Object.fromEntries(answer.headers), cookies, body: await answer.text() }
}
