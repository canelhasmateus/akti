import { openChooser } from './chooser'

async function demo(): Promise<void> {
  const chooser = openChooser(document, { title: document.title, host: location.host || 'example.com' })
  const kind = await chooser.result
  if (kind) chooser.done(`saved as ${kind}`, true)
}

void demo()
