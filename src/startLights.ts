import { getSelection } from './garageState.ts'

// F1-style 5-red-light starting gantry with Web Audio countdown beeps and throttle launch lock.

let locked = false
let engineStarted = false
let lastWTapAt = 0
let timers: number[] = []
let audioCtx: AudioContext | null = null

export function triggerEngineRev() {
  if (!locked) return
  engineStarted = true
  playEngineRev()
  const label = document.querySelector<HTMLElement>('#f1-lights-label')
  if (label) {
    label.textContent = 'ENGINE STARTED · READY!'
  }
  const btn = document.querySelector<HTMLButtonElement>('#f1-engine-btn')
  if (btn) btn.classList.add('started')
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', e => {
    if (!locked || e.repeat || (e.code !== 'KeyW' && e.code !== 'ArrowUp')) return
    const now = performance.now()
    if (now - lastWTapAt <= 450) {
      lastWTapAt = 0
      triggerEngineRev()
    } else {
      lastWTapAt = now
    }
  })
}

function playTone(freq: number, durationMs: number, volume = 0.14, type: OscillatorType = 'triangle') {
  try {
    audioCtx ??= new AudioContext()
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    const osc = audioCtx.createOscillator()
    const gain = audioCtx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime)
    gain.gain.setValueAtTime(volume, audioCtx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + durationMs / 1000)
    osc.connect(gain)
    gain.connect(audioCtx.destination)
    osc.start()
    osc.stop(audioCtx.currentTime + durationMs / 1000)
  } catch {
    // Ignore audio errors if blocked before user gesture.
  }
}

let bmwRevAudio: HTMLAudioElement | null = null
function playEngineRev() {
  if (getSelection().carId === 'bmw-m4') {
    try {
      if (!bmwRevAudio) {
        bmwRevAudio = new Audio('/audio/bmw-m4.mp3')
        bmwRevAudio.preload = 'auto'
      }
      bmwRevAudio.currentTime = 0
      bmwRevAudio.volume = 0.85
      void bmwRevAudio.play().catch(() => {})
      return
    } catch {
      // Fall back to synthesized rev
    }
  }
  try {
    audioCtx ??= new AudioContext()
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    const now = audioCtx.currentTime
    const osc1 = audioCtx.createOscillator()
    const osc2 = audioCtx.createOscillator()
    const filter = audioCtx.createBiquadFilter()
    const gain = audioCtx.createGain()

    osc1.type = 'sawtooth'
    osc2.type = 'triangle'
    osc1.frequency.setValueAtTime(52, now)
    osc1.frequency.exponentialRampToValueAtTime(165, now + 0.55)
    osc1.frequency.exponentialRampToValueAtTime(92, now + 1.05)
    osc1.frequency.exponentialRampToValueAtTime(132, now + 1.35)
    osc2.frequency.setValueAtTime(104, now)
    osc2.frequency.exponentialRampToValueAtTime(330, now + 0.55)
    osc2.frequency.exponentialRampToValueAtTime(184, now + 1.05)

    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(420, now)
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.55)
    filter.frequency.exponentialRampToValueAtTime(680, now + 1.35)

    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(0.13, now + 0.14)
    gain.gain.linearRampToValueAtTime(0.09, now + 0.9)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.45)

    osc1.connect(filter)
    osc2.connect(filter)
    filter.connect(gain)
    gain.connect(audioCtx.destination)

    osc1.start(now)
    osc2.start(now)
    osc1.stop(now + 1.5)
    osc2.stop(now + 1.5)
  } catch {
    // Ignore audio errors if blocked before user gesture.
  }
}

export function isLaunchLocked(): boolean {
  return locked
}

export function cancelF1Lights() {
  locked = false
  timers.forEach(id => clearTimeout(id))
  timers = []
  const el = document.querySelector<HTMLElement>('#f1-lights')
  if (el) {
    el.hidden = true
    el.classList.remove('go', 'rev')
    el.querySelectorAll('.f1-pod').forEach(p => p.classList.remove('on'))
  }
}

export function startF1Lights(totalDelayMs = 6600, onGo?: () => void) {
  cancelF1Lights()
  const el = document.querySelector<HTMLElement>('#f1-lights')
  const label = document.querySelector<HTMLElement>('#f1-lights-label')
  if (!el) return

  const pods = Array.from(el.querySelectorAll<HTMLElement>('.f1-pod'))
  const engineBtn = document.querySelector<HTMLButtonElement>('#f1-engine-btn')
  if (engineBtn) {
    engineBtn.classList.remove('started')
    engineBtn.onclick = () => triggerEngineRev()
  }
  locked = true
  engineStarted = false
  lastWTapAt = 0
  el.hidden = false
  el.classList.remove('go')
  el.classList.add('rev')
  if (label) label.textContent = 'DOUBLE-TAP W · START ENGINE'
  playEngineRev()

  const revPhaseMs = 1800
  const lightWindowMs = Math.max(2500, totalDelayMs - revPhaseMs - 900)
  const stepMs = Math.floor(lightWindowMs / 5)

  const clearRevTimer = window.setTimeout(() => {
    el.classList.remove('rev')
    if (label) label.textContent = engineStarted ? 'ENGINE READY · HOLD' : 'HOLD ON THE GRID'
  }, revPhaseMs)
  timers.push(clearRevTimer)

  pods.forEach((pod, idx) => {
    const t = window.setTimeout(() => {
      el.classList.remove('rev')
      pod.classList.add('on')
      playTone(440, 180, 0.14)
      if (label) label.textContent = `${idx + 1} / 5`
    }, revPhaseMs + (idx + 1) * stepMs)
    timers.push(t)
  })

  const goTimer = window.setTimeout(() => {
    locked = false
    pods.forEach(p => p.classList.remove('on'))
    el.classList.remove('rev')
    el.classList.add('go')
    if (label) label.textContent = 'LIGHTS OUT · GO!'
    playTone(880, 420, 0.18, 'sine')
    onGo?.()

    const hideTimer = window.setTimeout(() => {
      el.hidden = true
      el.classList.remove('go')
    }, 1400)
    timers.push(hideTimer)
  }, totalDelayMs)
  timers.push(goTimer)
}
