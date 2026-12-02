import { outcomeMessage, pageText, type CaptureMessage, type Outcome } from './capture'
import { chooserTag, openChooser } from './chooser'

async function capture(): Promise<void> {
  const chooser = openChooser(document, { title: document.title, host: location.host })
  const kind = await chooser.result
  if (!kind) return
  try {
    const page = { url: location.href, title: document.title, text: pageText(document), referrer: document.referrer }
    const outcome = await chrome.runtime.sendMessage<CaptureMessage, Outcome | undefined>({ type: 'capture', kind, page })
    if (!outcome) throw new Error('Akti did not answer')
    const shown = outcomeMessage(outcome, kind)
    chooser.done(shown.message, shown.ok)
  } catch (error) {
    chooser.done(error instanceof Error ? error.message : String(error), false)
  }
}

if (!document.querySelector(chooserTag)) void capture()
