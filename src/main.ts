import { mount } from 'svelte'
import './app.css'
import Map from './Map.svelte'
import NewTab from './NewTab.svelte'
import Review from './Review.svelte'

const path = location.pathname.replace(/\/+$/, '')
const target = document.getElementById('app')!

function app() {
  if (path === '/map') return mount(Map, { target })
  if (path === '/review') return mount(Review, { target })
  // index.html may have painted a snapshot of the home page already; the first render replaces it with the same shelf.
  const build = document.querySelector<HTMLScriptElement>('script[type=module][src]')?.src ?? ''
  let timer = 0
  const onshelf = () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      try {
        localStorage.setItem('akti.home.snapshot', JSON.stringify({ build, day: new Date().toDateString(), html: target.innerHTML }))
      } catch {}
    }, 300)
  }
  target.replaceChildren()
  return mount(NewTab, { target, props: { onshelf } })
}

export default app()
