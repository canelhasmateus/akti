const extension = typeof location !== 'undefined' && location.protocol === 'chrome-extension:'
const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('akti.origin') : null

export const defaultOrigin = 'https://akti.canelhas.io'
export const origin = (stored ?? (extension ? defaultOrigin : '')).replace(/\/+$/, '')
export const inExtension = extension

export function appUrl(path: string): string {
  return origin + path
}
