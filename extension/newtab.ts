// New tab = Akti in a full-page frame. Not a redirect: this page stays Chrome's new tab page, so the address bar
// keeps focus and stays empty (Ctrl+T, then type a URL). Deliberately has no imports.
const pageOriginKey = 'akti.origin'
const originKey = 'origin'
const fallback = 'https://akti.canelhas.io'

function clean(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''
  return /^https?:\/\//.test(text) ? text : fallback
}

// localStorage is synchronous, so the frame starts loading at once.
const frame = document.getElementById('akti') as HTMLIFrameElement
frame.src = clean(localStorage.getItem(pageOriginKey)) + '/'

// Keep the synchronous copy in line with the options page setting, for the next tab.
chrome.storage.local.get(originKey).then(
  (stored) => localStorage.setItem(pageOriginKey, clean(stored[originKey])),
  () => undefined
)
