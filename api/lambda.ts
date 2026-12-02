import { createSign } from 'node:crypto'
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda'
import { handle, type Env } from './handler'
import { s3Store } from './store'

let env: Env | undefined

function signedCookies(): string[] {
  const keyId = process.env.CF_KEY_ID
  const key = process.env.CF_PRIVATE_KEY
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
  env ??= {
    store: await s3Store(process.env.BUCKET!),
    login: {
      secret: process.env.SESSION_SECRET!,
      clientId: process.env.GOOGLE_CLIENT_ID!,
      allowed: (process.env.ALLOWED_EMAILS ?? '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean),
      extraCookies: signedCookies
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
