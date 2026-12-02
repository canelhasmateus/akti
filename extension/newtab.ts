import { mount } from 'svelte'
import NewTab from '../src/NewTab.svelte'
import { cleanOrigin, defaultOrigin, originKey, pageOriginKey } from './capture'

async function synced(): Promise<boolean> {
  try {
    const wanted = cleanOrigin((await chrome.storage.local.get(originKey))[originKey])
    if ((localStorage.getItem(pageOriginKey) ?? defaultOrigin) === wanted) return true
    localStorage.setItem(pageOriginKey, wanted)
    return localStorage.getItem(pageOriginKey) !== wanted
  } catch {
    return true
  }
}

async function start(): Promise<void> {
  if (await synced()) mount(NewTab, { target: document.getElementById('app')! })
  else location.reload()
}

void start()
