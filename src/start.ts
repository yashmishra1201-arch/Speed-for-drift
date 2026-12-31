import type { MapChoice } from './mapMenu.ts'

// Auto-recover once if a browser tab stays open across a Vercel redeploy and hits a stale chunk 404.
window.addEventListener('vite:preloadError', event => {
  event.preventDefault()
  location.reload()
})

// iPadOS can request desktop sites and identify itself as a Mac.
const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
if (mobile) {
  const notice = document.querySelector<HTMLDialogElement>('#mobile-notice')!
  const copy = document.querySelector<HTMLButtonElement>('#copy-link')!
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      copy.querySelector('span')!.textContent = 'Link copied'
    } catch {
      // Clipboard access may be unavailable on a local network or in an embedded browser.
      const link = document.createElement('input')
      link.readOnly = true
      link.setAttribute('aria-label', 'Game link')
      link.value = location.href
      copy.replaceWith(link)
      link.select()
    }
  }
  notice.showModal()
  await new Promise<void>(resolve => { notice.onclose = () => resolve() })
  notice.remove()
}

// Give the aerial photograph priority over the much larger driving assets.
async function warmScene(signal: AbortSignal) {
  const connection = (navigator as Navigator & { connection?: { saveData: boolean } }).connection
  if (connection?.saveData) return
  await document.querySelector<HTMLImageElement>('#aerial img')!.decode()
  if (signal.aborted) return
  const { preloadScene } = await import('./materials.ts')
  await preloadScene(signal)
}

const [{ showIntro }, { showGarage }, { showMap }, { sound }, { preloadGLBCar }, { getSelection }] = await Promise.all([
  import('./intro.ts'),
  import('./garage.ts'),
  import('./mapMenu.ts'),
  import('./sound.ts'),
  import('./glbCarLoader.ts'),
  import('./garageState.ts')
])
// Preload the selected car first so startup never stalls competing for bandwidth/CPU.
void preloadGLBCar(getSelection().carId)
const audio = sound()
let first: MapChoice | undefined
if (!location.hash || location.hash === '#map' || location.hash === '#garage') {
  const loading = document.querySelector('#loading')!
  loading.remove()
  const preload = new AbortController()
  void warmScene(preload.signal).catch(() => { /* Play can load on demand. */ })
  if (location.hash === '#map') {
    first = await showMap(0, audio)
  } else {
    const introChoice = location.hash === '#garage' ? 'garage' : await showIntro(audio)
    if (introChoice === 'drive') {
      first = { station: 0, action: 'drive' }
    } else {
      // Stop background Mount Fuji warming while in the Garage so cars get 100% bandwidth.
      preload.abort()
      while (true) {
        const garageChoice = await showGarage(audio)
        if (garageChoice === 'drive') {
          first = { station: 0, action: 'drive' }
          break
        }
        first = await showMap(0, audio)
        if ('action' in first && first.action === 'drive') break
        if ('key' in first || first instanceof HashChangeEvent) break
        if ('action' in first && first.action === 'preview') break
      }
    }
  }
  preload.abort()
  document.body.append(loading)
}

// A tap on W can end while the world is loading. Keep a held accelerator
// through the handoff, but never start a drive with a stuck key.
const events = new AbortController()
if (first && 'key' in first) {
  const press = first
  window.addEventListener('keyup', e => {
    if (e.code === press.key.code) press.held = false
  }, { signal: events.signal })
  window.addEventListener('blur', () => { press.held = false }, { signal: events.signal })
}
events.abort()
if (first && 'action' in first && first.action === 'drive' && getSelection().trackMap === 'suzuka') {
  const { startSuzuka } = await import('./suzuka.ts')
  await startSuzuka(audio, () => {
    location.hash = '#garage'
    location.reload()
  })
} else {
  const { startGame } = await import('./main.ts')
  await startGame(audio, first)
}
