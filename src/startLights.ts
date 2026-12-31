// F1-style 5-red-light starting gantry with Web Audio countdown beeps and throttle launch lock.

let locked = false
let timers: number[] = []
let audioCtx: AudioContext | null = null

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
    el.classList.remove('go')
    el.querySelectorAll('.f1-pod').forEach(p => p.classList.remove('on'))
  }
}

export function startF1Lights(totalDelayMs = 5600, onGo?: () => void) {
  cancelF1Lights()
  const el = document.querySelector<HTMLElement>('#f1-lights')
  const label = document.querySelector<HTMLElement>('#f1-lights-label')
  if (!el) return

  const pods = Array.from(el.querySelectorAll<HTMLElement>('.f1-pod'))
  locked = true
  el.hidden = false
  el.classList.remove('go')
  if (label) label.textContent = 'HOLD ON THE GRID'

  const stepMs = Math.max(500, Math.floor((totalDelayMs - 1100) / 5))

  pods.forEach((pod, idx) => {
    const t = window.setTimeout(() => {
      pod.classList.add('on')
      playTone(440, 180, 0.14)
      if (label) label.textContent = `${idx + 1} / 5`
    }, (idx + 1) * stepMs)
    timers.push(t)
  })

  const goTimer = window.setTimeout(() => {
    locked = false
    pods.forEach(p => p.classList.remove('on'))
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
