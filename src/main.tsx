import { createRoot } from 'react-dom/client'
import '@fontsource-variable/instrument-sans'
import brand from './brand.json'

const container = document.getElementById('root')!
const root = createRoot(container, { onUncaughtError: failed })
// Never leave a blank page. The address and any saved draft survive a reload.
function failed(error: unknown) {
  console.error(error)
  const message = document.createElement('p')
  message.textContent = 'Tuck couldn’t load this page.'
  const reason = document.createElement('small')
  reason.textContent = String(error).slice(0, 300)
  const reload = document.createElement('button')
  reload.className = 'text'
  reload.textContent = 'Reload'
  reload.onclick = () => location.reload()
  const box = document.createElement('main')
  box.className = 'boot'
  box.setAttribute('role', 'alert')
  box.append(message, reason, reload)
  document.body.replaceChildren(box)
}
if (import.meta.env.DEV && location.pathname.replace(/\/$/, '') === '/brand') {
  const { default: Studio } = await import('./studio/Studio')
  root.render(<Studio />)
} else {
  const query = new URLSearchParams(location.search)
  if (import.meta.env.DEV && query.has('mark')) {
    const list = (await import('./studio/marks.json')).default
    const choice = list.find((x) => x.slug === query.get('mark'))
    if (choice) {
      brand.main = choice.main
      brand.part = choice.part
    }
  }
  try {
    const { default: App } = await import('./App')
    root.render(<App />)
    try { sessionStorage.removeItem('tuck.reloaded') } catch {}
  } catch (error) {
    // A page cached before an update asks for files that are gone. Fetch the new page once.
    let reloaded = true
    try {
      reloaded = !!sessionStorage.getItem('tuck.reloaded')
      sessionStorage.setItem('tuck.reloaded', '1')
    } catch {}
    if (reloaded) failed(error)
    else location.reload()
  }
}
