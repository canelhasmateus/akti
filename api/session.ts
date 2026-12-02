import { createHmac, timingSafeEqual } from 'node:crypto'

export const cookieName = 'akti_session'
const week = 7 * 24 * 3600

export function sign(email: string, secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ email, until: Math.floor(now / 1000) + week })).toString('base64url')
  return `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`
}

export function verify(token: string | undefined, secret: string, now = Date.now()): string | undefined {
  if (!token) return undefined
  const [payload, mac] = token.split('.')
  if (!payload || !mac) return undefined
  const want = Buffer.from(createHmac('sha256', secret).update(payload).digest('base64url'))
  const got = Buffer.from(mac)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return undefined
  try {
    const { email, until } = JSON.parse(Buffer.from(payload, 'base64url').toString())
    return typeof email === 'string' && until * 1000 > now ? email : undefined
  } catch {
    return undefined
  }
}

export function readCookie(header: string | null, name = cookieName): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return undefined
}

export function sessionCookie(token: string, maxAge = week): string {
  return `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
}

export type GoogleCheck = (credential: string, clientId: string) => Promise<string | undefined>

export const googleCheck: GoogleCheck = async (credential, clientId) => {
  const answer = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`)
  if (!answer.ok) return undefined
  const info = (await answer.json()) as { aud?: string; email?: string; email_verified?: string | boolean }
  if (info.aud !== clientId || !info.email) return undefined
  if (info.email_verified !== true && info.email_verified !== 'true') return undefined
  return info.email.toLowerCase()
}
