const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
const note = document.getElementById('note')!

type Google = { accounts: { id: { initialize(options: object): void; renderButton(element: HTMLElement, options: object): void } } }

async function signIn(credential: string): Promise<void> {
  const answer = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential }), credentials: 'include' })
  if (answer.ok) location.assign(new URLSearchParams(location.search).get('next') ?? '/')
  else note.textContent = answer.status === 403 ? 'This account is not allowed.' : 'Sign in failed.'
}

function start(): void {
  const google = (window as unknown as { google?: Google }).google
  if (!clientId) return void (note.textContent = 'No Google client id configured (VITE_GOOGLE_CLIENT_ID).')
  if (!google) return void setTimeout(start, 200)
  google.accounts.id.initialize({ client_id: clientId, callback: (reply: { credential: string }) => signIn(reply.credential) })
  google.accounts.id.renderButton(document.getElementById('button')!, { theme: 'filled_black', size: 'large' })
}

start()
