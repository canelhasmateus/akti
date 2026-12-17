// New tab = redirect to Akti. Deliberately has no imports, so this page is a few hundred bytes of script.
const pageOriginKey = 'akti.origin'
const originKey = 'origin'
const fallback = 'https://akti.canelhas.io'

function clean(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''
  return /^https?:\/\//.test(text) ? text : fallback
}

// localStorage is synchronous, so the redirect does not wait on anything.
location.replace(clean(localStorage.getItem(pageOriginKey)) + '/')

// Keep the synchronous copy in line with the options page setting, for the next tab.
chrome.storage.local.get(originKey).then(
  (stored) => localStorage.setItem(pageOriginKey, clean(stored[originKey])),
  () => undefined
)
