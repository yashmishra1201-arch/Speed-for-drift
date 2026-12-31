import * as T from 'three'
import { createCarModel } from './carModels.ts'
import { getSelection } from './garageState.ts'
import { getPaint, getVehicle } from './vehicles.ts'
import type { sound } from './sound.ts'

export type IntroChoice = 'garage' | 'drive'

function playAmbientRevealAudio() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    // Restrained warm low brass-like ignition swell
    const master = ctx.createGain()
    master.gain.setValueAtTime(0.001, now)
    master.gain.linearRampToValueAtTime(0.18, now + 0.14)
    master.gain.exponentialRampToValueAtTime(0.001, now + 1.45)
    master.connect(ctx.destination)

    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(180, now)
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.4)
    filter.frequency.exponentialRampToValueAtTime(260, now + 1.4)
    filter.connect(master)

    for (const freq of [62, 124, 186]) {
      const osc = ctx.createOscillator()
      osc.type = freq === 62 ? 'sawtooth' : 'triangle'
      osc.frequency.setValueAtTime(freq, now)
      osc.frequency.exponentialRampToValueAtTime(freq * 1.85, now + 0.35)
      osc.frequency.exponentialRampToValueAtTime(freq * 1.05, now + 1.2)
      const g = ctx.createGain()
      g.gain.value = freq === 62 ? 0.5 : 0.25
      osc.connect(g)
      g.connect(filter)
      osc.start(now)
      osc.stop(now + 1.5)
    }
    window.setTimeout(() => void ctx.close().catch(() => {}), 1700)
  } catch {
    // Audio may be blocked prior to gesture.
  }
}

export function showIntro(audio: ReturnType<typeof sound>): Promise<IntroChoice> {
  const root = document.querySelector<HTMLElement>('#intro')!
  const canvas = root.querySelector<HTMLCanvasElement>('#intro-canvas')!
  const enterBtn = root.querySelector<HTMLButtonElement>('#intro-enter')!
  const quickBtn = root.querySelector<HTMLButtonElement>('#intro-drive')!
  const logo = root.querySelector<HTMLElement>('.intro-logo-wrap')!
  const actions = root.querySelector<HTMLElement>('.intro-actions')!

  document.body.classList.add('in-intro')
  root.hidden = false
  logo.classList.remove('visible')
  actions.classList.remove('visible')

  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15

  const scene = new T.Scene()
  scene.background = new T.Color(0x040609)
  scene.fog = new T.FogExp2(0x040609, 0.085)

  const camera = new T.PerspectiveCamera(32, 1, 0.1, 60)

  // Dramatic low-key rim lighting for Porsche 911 silhouette reveal
  const rim = new T.DirectionalLight(0xdbe8ff, 0)
  rim.position.set(-4.2, 3.6, -4.5)
  scene.add(rim)

  const key = new T.DirectionalLight(0xfff4e6, 0)
  key.position.set(3.8, 5.2, 4.0)
  scene.add(key)

  const redGlow = new T.PointLight(0xe1262d, 0, 7)
  redGlow.position.set(0, 0.85, 3.4)
  scene.add(redGlow)

  const floor = new T.Mesh(
    new T.CircleGeometry(18, 48),
    new T.MeshStandardMaterial({ color: 0x090c11, roughness: 0.25, metalness: 0.72 })
  )
  floor.rotation.x = -Math.PI / 2
  scene.add(floor)

  // Headlight beams cutting through darkness
  const spotL = new T.SpotLight(0xf4f8ff, 0, 14, Math.PI / 7, 0.65, 1.4)
  const spotR = new T.SpotLight(0xf4f8ff, 0, 14, Math.PI / 7, 0.65, 1.4)
  spotL.position.set(-0.62, 0.66, -1.9)
  spotR.position.set(0.62, 0.66, -1.9)
  spotL.target.position.set(-0.9, 0, -8.5)
  spotR.target.position.set(0.9, 0, -8.5)
  scene.add(spotL, spotL.target, spotR, spotR.target)

  // Mount hero vehicle (Porsche 911 Carrera S default)
  const sel = getSelection()
  const spec = getVehicle(sel.carId)
  const paint = getPaint(spec, sel.paintId)
  const rig = createCarModel(spec.id, paint.id, sel.wheelId)
  if (sel.customPaintHex !== undefined) rig.setCustomPaint(sel.customPaintHex)
  rig.setBodyKit({
    splitter: sel.splitter,
    spoiler: sel.spoiler,
    skirts: sel.skirts,
    exhaust: sel.exhaust,
    tint: sel.tint
  })
  rig.setHeadlights(0)
  scene.add(rig.group)

  function resize() {
    const w = root.clientWidth || window.innerWidth
    const h = root.clientHeight || window.innerHeight
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize', resize)

  let startTime = performance.now()
  let raf = 0
  let disposed = false

  // Reveal choreography: 0.0-0.6 dark -> 0.5 logo -> 1.1 rim light -> 1.9 headlights -> 2.4 actions
  function frame(now: number) {
    if (disposed) return
    raf = requestAnimationFrame(frame)
    const t = (now - startTime) / 1000

    if (t > 0.35) logo.classList.add('visible')
    if (t > 2.2) actions.classList.add('visible')

    const rimT = T.MathUtils.smoothstep(t, 0.8, 2.8)
    const keyT = T.MathUtils.smoothstep(t, 1.4, 3.6)
    const lightT = T.MathUtils.smoothstep(t, 1.75, 2.55)

    rim.intensity = rimT * 2.5
    key.intensity = keyT * 2.1
    redGlow.intensity = lightT * 2.8
    rig.setHeadlights(lightT * 1.45)
    spotL.intensity = lightT * 18
    spotR.intensity = lightT * 18

    // Slow sweeping low front three-quarter reveal orbit
    const angle = 0.88 - Math.min(t, 18) * 0.055 + Math.sin(t * 0.22) * 0.14
    const dist = T.MathUtils.lerp(6.4, 5.45, T.MathUtils.smoothstep(t, 0, 4.2))
    camera.position.set(Math.sin(angle) * dist, 1.18 + Math.sin(t * 0.3) * 0.08, Math.cos(angle) * dist)
    camera.lookAt(0, 0.58, -0.25)

    renderer.render(scene, camera)
  }
  raf = requestAnimationFrame(frame)

  return new Promise<IntroChoice>(resolve => {
    const events = new AbortController()
    const opts = { signal: events.signal }

    function done(choice: IntroChoice) {
      if (disposed) return
      audio.unlock()
      playAmbientRevealAudio()
      root.classList.add('fade-out')
      window.setTimeout(() => {
        disposed = true
        cancelAnimationFrame(raf)
        window.removeEventListener('resize', resize)
        events.abort()
        rig.dispose()
        renderer.dispose()
        root.hidden = true
        root.classList.remove('fade-out')
        document.body.classList.remove('in-intro')
        resolve(choice)
      }, 460)
    }

    enterBtn.addEventListener('click', () => done('garage'), opts)
    quickBtn.addEventListener('click', () => done('drive'), opts)
    window.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault()
        done('garage')
      }
    }, opts)
  })
}
