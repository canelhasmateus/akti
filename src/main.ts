import { mount } from 'svelte'
import './app.css'
import Map from './Map.svelte'
import NewTab from './NewTab.svelte'
import Review from './Review.svelte'

const path = location.pathname.replace(/\/+$/, '')
const Page = path === '/map' ? Map : path === '/review' ? Review : NewTab

export default mount(Page, { target: document.getElementById('app')! })
