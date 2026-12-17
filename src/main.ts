import { mount } from 'svelte'
import './app.css'
import Map from './Map.svelte'
import NewTab from './NewTab.svelte'
import Review from './Review.svelte'

const path = location.pathname.replace(/\/+$/, '')

// Inside the extension's new tab page, links must replace the whole tab, not just the frame.
const framed = window.top !== window
if (framed) {
  const base = document.createElement('base')
  base.target = '_top'
  document.head.append(base)
}
const target = document.getElementById('app')!

function app() {
  if (path === '/map') {
    document.body.classList.add('fixed')
    return mount(Map, { target })
  }
  if (path === '/review') return mount(Review, { target })
  // index.html may have painted a snapshot of the home page already; the first render replaces it with the same shelf.
  const build = document.querySelector<HTMLScriptElement>('script[type=module][src]')?.src ?? ''
  let timer = 0
  const onshelf = () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      try {
        const copy = target.cloneNode(true) as HTMLElement
        copy.querySelectorAll('.toast').forEach((node) => node.remove())
        localStorage.setItem('akti.home.snapshot', JSON.stringify({ build, day: new Date().toDateString(), html: copy.innerHTML }))
      } catch {}
    }, 300)
  }
  // Anything typed into the snapshot's search box before the bundle ran carries over.
  const typed = target.querySelector('input')?.value ?? ''
  target.replaceChildren()
  return mount(NewTab, { target, props: { onshelf, typed } })
}

export default app()
