import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createCarModel, type CarRig } from './carModels.ts'
import { preloadAllGLBCars, tryLoadGLBCar, type LoadedGLBCar } from './glbCarLoader.ts'
import { getSelection, setSelection } from './garageState.ts'
import { mp, MAX_PLAYERS, normalizeCode } from './multiplayer.ts'
import {
  type ExhaustFinishId,
  type SkirtsId,
  type SplitterId,
  type SpoilerId,
  type TintId,
  VEHICLES,
  WHEELS,
  WHEEL_FINISHES,
  getPaint,
  getVehicle,
  getWheel
} from './vehicles.ts'
import type { sound } from './sound.ts'

export type GarageChoice = 'drive' | 'map'

// Synthesize a punchy, realistic automotive ignition + throttle blip rev tailored to each engine layout.
let bmwAudioEl: HTMLAudioElement | null = null
function playBmwAudio(): boolean {
  try {
    if (!bmwAudioEl) {
      bmwAudioEl = new Audio('/audio/bmw-m4.mp3')
      bmwAudioEl.preload = 'auto'
    }
    bmwAudioEl.currentTime = 0
    bmwAudioEl.volume = 0.85
    void bmwAudioEl.play().catch(() => {})
    return true
  } catch {
    return false
  }
}

function playEngineStartAudio(toneScale = 1.0, naV10 = false, carId?: string) {
  if (carId === 'bmw-m4' && playBmwAudio()) return
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime

    const master = ctx.createGain()
    master.gain.setValueAtTime(0.001, now)
    master.gain.linearRampToValueAtTime(0.28, now + 0.08)
    master.gain.exponentialRampToValueAtTime(0.18, now + 0.65)
    master.gain.exponentialRampToValueAtTime(0.001, now + 1.85)
    master.connect(ctx.destination)

    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(220 * toneScale, now)
    filter.frequency.exponentialRampToValueAtTime((naV10 ? 2200 : 1200) * toneScale, now + 0.42)
    filter.frequency.exponentialRampToValueAtTime(420 * toneScale, now + 1.15)
    filter.Q.setValueAtTime(3.2, now)
    filter.connect(master)

    // Fundamental + harmonic sawtooth bank simulating ignition bark & exhaust flare
    const freqs = naV10 ? [110, 220, 330, 55] : [68, 136, 204, 102]
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator()
      osc.type = i === 0 ? 'sawtooth' : i === 1 ? 'triangle' : 'square'
      const base = freqs[i] * toneScale
      osc.frequency.setValueAtTime(base * 0.65, now)
      osc.frequency.exponentialRampToValueAtTime(base * 2.9, now + 0.28)
      osc.frequency.exponentialRampToValueAtTime(base * 3.4, now + 0.45)
      osc.frequency.exponentialRampToValueAtTime(base * 1.12, now + 1.1)
      osc.frequency.exponentialRampToValueAtTime(base * 0.96, now + 1.8)
      const g = ctx.createGain()
      g.gain.value = i === 0 ? 0.55 : i === 1 ? 0.28 : 0.14
      osc.connect(g)
      g.connect(filter)
      osc.start(now)
      osc.stop(now + 1.9)
    }

    // Subtle exhaust crackle burst on lift
    const noiseLen = Math.floor(ctx.sampleRate * 0.35)
    const buffer = ctx.createBuffer(1, noiseLen, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < noiseLen; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.12))
    const noise = ctx.createBufferSource()
    noise.buffer = buffer
    const nFilter = ctx.createBiquadFilter()
    nFilter.type = 'bandpass'
    nFilter.frequency.value = 380 * toneScale
    const nGain = ctx.createGain()
    nGain.gain.value = 0.22
    noise.connect(nFilter)
    nFilter.connect(nGain)
    nGain.connect(master)
    noise.start(now + 0.42)

    window.setTimeout(() => void ctx.close().catch(() => {}), 2100)
  } catch {
    // Web Audio may be restricted before user gesture.
  }
}

// Builds a procedural dark automotive studio softbox PMREM environment texture.
function buildShowroomEnv(renderer: T.WebGLRenderer) {
  const pmrem = new T.PMREMGenerator(renderer)
  const envScene = new T.Scene()
  envScene.background = new T.Color(0x0b0f14)

  const softboxMat = (color: number, intensity: number) =>
    new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(intensity) })

  // Long overhead Porsche-configurator LED ceiling strips
  for (const x of [-2.4, 0, 2.4]) {
    const strip = new T.Mesh(new T.PlaneGeometry(0.95, 11), softboxMat(0xf5f9ff, 3.8))
    strip.position.set(x, 6.2, 0)
    strip.rotation.x = Math.PI / 2
    envScene.add(strip)
  }

  // Side accent light walls for crisp body crease reflections
  const leftWall = new T.Mesh(new T.PlaneGeometry(14, 2.4), softboxMat(0xd4e6ff, 2.1))
  leftWall.position.set(-7.5, 2.2, 0)
  leftWall.rotation.y = Math.PI / 2
  envScene.add(leftWall)

  const rightWall = new T.Mesh(new T.PlaneGeometry(14, 2.2), softboxMat(0xffe9d2, 2.0))
  rightWall.position.set(7.5, 2.0, 0)
  rightWall.rotation.y = -Math.PI / 2
  envScene.add(rightWall)

  // Low horizon band
  const backGlow = new T.Mesh(new T.PlaneGeometry(18, 3.2), softboxMat(0x3a4f66, 1.4))
  backGlow.position.set(0, 1.8, -8.5)
  envScene.add(backGlow)

  const target = pmrem.fromScene(envScene, 0.02)
  pmrem.dispose()
  return target.texture
}

export function showGarage(audio: ReturnType<typeof sound>): Promise<GarageChoice> {
  const root = document.querySelector<HTMLElement>('#garage')!
  const canvas = root.querySelector<HTMLCanvasElement>('#garage-canvas')!
  const photoStage = root.querySelector<HTMLElement>('#garage-photo-stage')!
  const photoFront = root.querySelector<HTMLImageElement>('#garage-photo-front')!
  const photoRear = root.querySelector<HTMLImageElement>('#garage-photo-rear')!
  const viewToggle = root.querySelector<HTMLElement>('#garage-view-toggle')!
  const viewButtons = viewToggle.querySelectorAll<HTMLButtonElement>('[data-garage-view]')
  const prevBtn = root.querySelector<HTMLButtonElement>('#garage-prev')!
  const nextBtn = root.querySelector<HTMLButtonElement>('#garage-next')!
  const selectBtn = root.querySelector<HTMLButtonElement>('#garage-select')!
  const driveBtn = root.querySelector<HTMLButtonElement>('#garage-drive')!
  const mapBtn = root.querySelector<HTMLButtonElement>('#garage-map')!
  const paintsWrap = root.querySelector<HTMLElement>('#garage-paints')!
  const customColorInput = root.querySelector<HTMLInputElement>('#garage-custom-color')!
  const wheelsWrap = root.querySelector<HTMLElement>('#garage-wheels')!
  const wheelFinishesWrap = root.querySelector<HTMLElement>('#garage-wheel-finishes')!
  const bodyWrap = root.querySelector<HTMLElement>('#garage-body-opts')!
  const dotsWrap = root.querySelector<HTMLElement>('#garage-dots')!
  const fadeOverlay = root.querySelector<HTMLElement>('#garage-fade')!
  const tabButtons = root.querySelectorAll<HTMLButtonElement>('[data-custom-tab]')
  const tabPanels = root.querySelectorAll<HTMLElement>('[data-custom-panel]')
  const mapPickButtons = root.querySelectorAll<HTMLButtonElement>('[data-map-pick]')

  const WM_PIN = '0000'
  const WM_UNLOCK_KEY = 'dfs-wm-unlocked'
  const pinModal = root.querySelector<HTMLElement>('#wm-pin-modal')
  const pinInput = root.querySelector<HTMLInputElement>('#wm-pin-input')
  const pinError = root.querySelector<HTMLElement>('#wm-pin-error')
  const pinSubmit = root.querySelector<HTMLButtonElement>('#wm-pin-submit')
  const pinCancel = root.querySelector<HTMLButtonElement>('#wm-pin-cancel')
  const pinClose = root.querySelector<HTMLButtonElement>('#wm-pin-close')

  function isWhiteMountainUnlocked() {
    try {
      return localStorage.getItem(WM_UNLOCK_KEY) === '1'
    } catch {
      return false
    }
  }
  function closePinModal() {
    if (pinModal) pinModal.hidden = true
    if (pinError) pinError.hidden = true
    if (pinInput) pinInput.value = ''
  }
  function openPinModal() {
    if (!pinModal) return
    if (pinError) pinError.hidden = true
    if (pinInput) pinInput.value = ''
    pinModal.hidden = false
    window.setTimeout(() => pinInput?.focus(), 40)
  }
  function tryUnlockWhiteMountain() {
    if (!pinInput) return
    if (pinInput.value.trim() === WM_PIN) {
      try {
        localStorage.setItem(WM_UNLOCK_KEY, '1')
      } catch {
        // Ignore storage restrictions
      }
      closePinModal()
      setSelection({ trackMap: 'suzuka' })
      syncMapPicks()
    } else {
      if (pinError) pinError.hidden = false
      pinInput.value = ''
      pinInput.focus()
    }
  }
  pinSubmit?.addEventListener('click', tryUnlockWhiteMountain)
  pinCancel?.addEventListener('click', closePinModal)
  pinClose?.addEventListener('click', closePinModal)
  pinInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault()
      tryUnlockWhiteMountain()
    } else if (e.key === 'Escape') {
      closePinModal()
    }
  })

  function syncMapPicks() {
    const unlocked = isWhiteMountainUnlocked()
    if (!unlocked && getSelection().trackMap === 'suzuka') {
      setSelection({ trackMap: 'fuji' })
    }
    const activeMap = getSelection().trackMap
    mapPickButtons.forEach(b => {
      const isWM = b.dataset.mapPick === 'suzuka'
      b.classList.toggle('active', b.dataset.mapPick === activeMap)
      b.classList.toggle('locked', isWM && !unlocked)
      const lockIcon = b.querySelector<HTMLElement>('.map-lock-icon')
      if (lockIcon) lockIcon.hidden = unlocked
    })
  }
  mapPickButtons.forEach(btn => {
    btn.onclick = () => {
      const pick = btn.dataset.mapPick === 'suzuka' ? 'suzuka' : 'fuji'
      if (pick === 'suzuka' && !isWhiteMountainUnlocked()) {
        openPinModal()
        return
      }
      setSelection({ trackMap: pick })
      syncMapPicks()
    }
  })
  syncMapPicks()

  const elBrand = root.querySelector<HTMLElement>('#garage-brand')!
  const elName = root.querySelector<HTMLElement>('#garage-name')!
  const elBadge = root.querySelector<HTMLElement>('#garage-badge')!
  const elTagline = root.querySelector<HTMLElement>('#garage-tagline')!
  const elEngine = root.querySelector<HTMLElement>('#spec-engine')!
  const elDrive = root.querySelector<HTMLElement>('#spec-drive')!
  const elPower = root.querySelector<HTMLElement>('#spec-hp')!
  const elTorque = root.querySelector<HTMLElement>('#spec-torque')!
  const elZero = root.querySelector<HTMLElement>('#spec-zero')!
  const elTop = root.querySelector<HTMLElement>('#spec-top')!
  const elWeight = root.querySelector<HTMLElement>('#spec-weight')!
  const elPaintName = root.querySelector<HTMLElement>('#garage-paint-name')!
  const elWheelName = root.querySelector<HTMLElement>('#garage-wheel-name')!

  document.body.classList.add('in-garage')
  root.hidden = false
  fadeOverlay.classList.remove('active')

  // Three.js Showroom setup
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.18

  const scene = new T.Scene()
  scene.background = new T.Color(0x0b1016)
  scene.fog = new T.FogExp2(0x0b1016, 0.048)

  const camera = new T.PerspectiveCamera(34, 1, 0.1, 80)
  const envMap = buildShowroomEnv(renderer)
  scene.environment = envMap

  // Showroom lighting (tuned for NFS No Limits underground garage + car reflections)
  const hemi = new T.HemisphereLight(0xdbe8ff, 0x262c34, 1.05)
  scene.add(hemi)
  const bayLight = new T.PointLight(0xfff0d8, 26, 22, 1.4)
  bayLight.position.set(0, 4.6, 1.2)
  scene.add(bayLight)

  const keyLight = new T.DirectionalLight(0xfff5e8, 2.8)
  keyLight.position.set(4.8, 7.2, 4.2)
  keyLight.castShadow = true
  keyLight.shadow.mapSize.set(1024, 1024)
  keyLight.shadow.camera.near = 1
  keyLight.shadow.camera.far = 20
  const d = 4.2
  keyLight.shadow.camera.left = -d
  keyLight.shadow.camera.right = d
  keyLight.shadow.camera.top = d
  keyLight.shadow.camera.bottom = -d
  keyLight.shadow.bias = -0.0005
  scene.add(keyLight)

  const rimLight = new T.DirectionalLight(0x8ec5ff, 1.85)
  rimLight.position.set(-5.2, 4.0, -5.0)
  scene.add(rimLight)

  const sideFill = new T.DirectionalLight(0xffdcb8, 0.85)
  sideFill.position.set(-4.5, 2.2, 3.8)
  scene.add(sideFill)

  // Overhead studio softbox glow meshes visible in background
  const ceilingGroup = new T.Group()
  for (const x of [-1.6, 0, 1.6]) {
    const bar = new T.Mesh(
      new T.BoxGeometry(0.18, 0.03, 7.5),
      new T.MeshBasicMaterial({ color: 0xdfe9f5 })
    )
    bar.position.set(x, 4.25, 0)
    ceilingGroup.add(bar)
  }
  scene.add(ceilingGroup)

  // Showroom floor & circular rotating turntable (replaced seamlessly once NFS Garage GLB loads)
  const floorGeo = new T.CircleGeometry(28, 64)
  const floorMat = new T.MeshStandardMaterial({
    color: 0x10151c,
    roughness: 0.32,
    metalness: 0.62,
    envMapIntensity: 0.9
  })
  const floor = new T.Mesh(floorGeo, floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  const turntable = new T.Group()
  scene.add(turntable)

  const plinth = new T.Mesh(
    new T.CylinderGeometry(3.25, 3.38, 0.11, 72),
    new T.MeshStandardMaterial({ color: 0x171d26, roughness: 0.28, metalness: 0.72 })
  )
  plinth.position.y = -0.055
  plinth.receiveShadow = true
  turntable.add(plinth)

  // Load the real Need for Speed: No Limits Garage environment!
  let garageEnv: T.Group | undefined
  new GLTFLoader().load('/models/nfs-garage.glb', gltf => {
    if (disposed) return
    const env = gltf.scene
    env.name = 'NFS_NoLimits_Garage'
    env.traverse(obj => {
      if (!(obj instanceof T.Mesh)) return
      const mat = obj.material as T.MeshStandardMaterial
      const name = (mat?.name ?? '').toLowerCase()
      if (name.includes('occluder') || name.includes('blocker')) {
        obj.visible = false
        return
      }
      if (name.includes('godray')) {
        mat.transparent = true
        mat.depthWrite = false
        mat.blending = T.AdditiveBlending
        mat.opacity = 0.22
        obj.castShadow = false
        obj.receiveShadow = false
        return
      }
      if (name.includes('non_shadow') || name.includes('window')) {
        obj.castShadow = false
        obj.receiveShadow = false
        return
      }
      obj.receiveShadow = true
      obj.castShadow = !name.includes('ground') && !name.includes('road')
    })

    // Snap the garage floor surface directly onto y = 0 under the car turntable
    env.updateMatrixWorld(true)
    const ray = new T.Raycaster(new T.Vector3(0, 3, 0), new T.Vector3(0, -1, 0))
    const hits = ray.intersectObject(env, true)
    if (hits.length > 0) {
      env.position.y -= hits[0].point.y
    }
    garageEnv = env
    scene.add(env)
    floor.visible = false
    plinth.visible = false
    ceilingGroup.visible = false
    outerRing.visible = false
  }, undefined, err => {
    console.warn('Could not load NFS Garage environment:', err)
  })

  const accentRingMat = new T.MeshBasicMaterial({ color: 0xe1262d })
  const accentRing = new T.Mesh(new T.TorusGeometry(3.31, 0.018, 12, 96), accentRingMat)
  accentRing.rotation.x = Math.PI / 2
  accentRing.position.y = 0.005
  turntable.add(accentRing)

  const outerRing = new T.Mesh(
    new T.TorusGeometry(3.95, 0.01, 8, 96),
    new T.MeshBasicMaterial({ color: 0x3b4d63, transparent: true, opacity: 0.55 })
  )
  outerRing.rotation.x = Math.PI / 2
  outerRing.position.y = 0.002
  scene.add(outerRing)

  // Real dynamic headlight floor spotlights (activated cinematically on Select!)
  const headSpotL = new T.SpotLight(0xf2f7ff, 0, 14, Math.PI / 6.5, 0.6, 1.5)
  const headSpotR = new T.SpotLight(0xf2f7ff, 0, 14, Math.PI / 6.5, 0.6, 1.5)
  headSpotL.position.set(-0.62, 0.66, -1.9)
  headSpotR.position.set(0.62, 0.66, -1.9)
  headSpotL.target.position.set(-0.8, 0.0, -7.8)
  headSpotR.target.position.set(0.8, 0.0, -7.8)
  turntable.add(headSpotL, headSpotL.target, headSpotR, headSpotR.target)

  // State
  let currentIndex = Math.max(0, VEHICLES.findIndex(v => v.id === getSelection().carId))
  let currentRig: CarRig | undefined
  let currentGLB: LoadedGLBCar | undefined
  let loadToken = 0
  let yaw = 0.62 // Dramatic front three-quarter hero angle
  let pitch = 0.19
  let distance = 6.2
  let targetDistance = 6.2
  let autoRotate = true
  let cinematicTimer = 0
  let headlightsLevel = 0.28
  let exhaustGlow = 0
  let confirmedCarId = getSelection().carId
  let porscheView: 'front' | 'rear' | '3d' = '3d'
  let disposed = false

  function applyPhotoStage() {
    const isPorsche = VEHICLES[currentIndex].id === 'porsche-911'
    viewToggle.hidden = !isPorsche
    const showPhoto = isPorsche && porscheView !== '3d'
    photoStage.hidden = !showPhoto
    photoFront.classList.toggle('active', porscheView === 'front')
    photoRear.classList.toggle('active', porscheView === 'rear')
    canvas.style.opacity = showPhoto ? '0' : '1'
    canvas.style.pointerEvents = showPhoto ? 'none' : 'auto'
    viewButtons.forEach(b => b.classList.toggle('active', b.dataset.garageView === porscheView))
  }

  viewButtons.forEach(btn => {
    btn.onclick = () => {
      const next = btn.dataset.garageView as 'front' | 'rear' | '3d'
      porscheView = next
      applyPhotoStage()
    }
  })

  function updateUI() {
    const spec = VEHICLES[currentIndex]
    const sel = getSelection()
    const paint = getPaint(spec, sel.carId === spec.id ? sel.paintId : spec.defaultPaintId)
    const wheel = getWheel(sel.carId === spec.id ? sel.wheelId : spec.defaultWheelId)

    root.style.setProperty('--garage-accent', spec.accentHex)
    accentRingMat.color.set(spec.accentHex)

    elBrand.textContent = spec.brand
    elName.textContent = spec.name
    elBadge.textContent = spec.badge + '  ·  ' + spec.generation
    elTagline.textContent = spec.tagline
    elEngine.textContent = spec.engine
    elDrive.textContent = spec.drivetrain
    elPower.textContent = spec.horsepower
    elTorque.textContent = spec.torque
    elZero.textContent = spec.zeroToHundred
    elTop.textContent = spec.topSpeed
    elWeight.textContent = spec.weight
    elPaintName.textContent =
      sel.customPaintHex !== undefined
        ? 'Custom #' + sel.customPaintHex.toString(16).padStart(6, '0').toUpperCase()
        : paint.name
    elWheelName.textContent = wheel.name
    customColorInput.value =
      '#' + (sel.customPaintHex !== undefined ? sel.customPaintHex : paint.hex).toString(16).padStart(6, '0')

    // Paint swatches
    paintsWrap.replaceChildren()
    for (const option of spec.paints) {
      const btn = document.createElement('button')
      btn.type = 'button'
      const active = sel.customPaintHex === undefined && option.id === paint.id
      btn.className = 'paint-swatch' + (active ? ' active' : '')
      btn.style.background = '#' + option.hex.toString(16).padStart(6, '0')
      btn.title = option.name
      btn.setAttribute('aria-label', option.name)
      btn.setAttribute('aria-pressed', String(active))
      btn.onclick = () => {
        setSelection({ carId: spec.id, paintId: option.id, customPaintHex: undefined })
        currentRig?.setPaint(option)
        currentGLB?.setPaint(option)
        if (spec.id === 'porsche-911' && porscheView !== '3d') {
          porscheView = '3d'
          applyPhotoStage()
        }
        updateUI()
      }
      paintsWrap.append(btn)
    }

    customColorInput.oninput = () => {
      const parsed = parseInt(customColorInput.value.replace('#', ''), 16)
      if (!Number.isNaN(parsed)) {
        setSelection({ carId: spec.id, customPaintHex: parsed })
        currentRig?.setCustomPaint(parsed)
        currentGLB?.setCustomPaint(parsed)
        if (spec.id === 'porsche-911' && porscheView !== '3d') {
          porscheView = '3d'
          applyPhotoStage()
        }
        elPaintName.textContent = 'Custom ' + customColorInput.value.toUpperCase()
      }
    }

    // Wheel selector
    wheelsWrap.replaceChildren()
    for (const option of WHEELS) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'wheel-chip' + (option.id === wheel.id ? ' active' : '')
      btn.textContent = option.short
      btn.title = option.name
      btn.setAttribute('aria-pressed', String(option.id === wheel.id))
      btn.onclick = () => {
        setSelection({ carId: spec.id, wheelId: option.id })
        currentRig?.setWheels(option, getSelection().wheelFinishId)
        updateUI()
      }
      wheelsWrap.append(btn)
    }

    // Wheel finish selector
    wheelFinishesWrap.replaceChildren()
    for (const fin of WHEEL_FINISHES) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'wheel-chip' + (fin.id === sel.wheelFinishId ? ' active' : '')
      btn.textContent = fin.name
      btn.onclick = () => {
        setSelection({ carId: spec.id, wheelFinishId: fin.id })
        currentRig?.setWheels(wheel, fin.id)
        updateUI()
      }
      wheelFinishesWrap.append(btn)
    }

    // Body kit customization rows
    const makeRow = <T extends string>(
      label: string,
      items: { id: T; label: string }[],
      activeId: T,
      onPick: (id: T) => void
    ) => {
      const row = document.createElement('div')
      row.className = 'body-kit-row'
      const tag = document.createElement('span')
      tag.className = 'body-kit-label'
      tag.textContent = label
      row.append(tag)
      const chips = document.createElement('div')
      chips.className = 'wheel-row'
      for (const item of items) {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'wheel-chip' + (item.id === activeId ? ' active' : '')
        b.textContent = item.label
        b.onclick = () => onPick(item.id)
        chips.append(b)
      }
      row.append(chips)
      return row
    }

    bodyWrap.replaceChildren(
      makeRow<SplitterId>('Splitter', [
        { id: 'stock', label: 'Stock' },
        { id: 'sport', label: 'Sport' },
        { id: 'carbon-gt', label: 'Carbon GT' }
      ], sel.splitter, id => {
        setSelection({ splitter: id })
        currentRig?.setBodyKit({ splitter: id })
        updateUI()
      }),
      makeRow<SpoilerId>('Spoiler', [
        { id: 'stock', label: 'Stock' },
        { id: 'ducktail', label: 'Ducktail' },
        { id: 'gt-wing', label: 'GT Wing' }
      ], sel.spoiler, id => {
        setSelection({ spoiler: id })
        currentRig?.setBodyKit({ spoiler: id })
        updateUI()
      }),
      makeRow<SkirtsId>('Skirts', [
        { id: 'stock', label: 'Stock' },
        { id: 'aero', label: 'Aero' }
      ], sel.skirts, id => {
        setSelection({ skirts: id })
        currentRig?.setBodyKit({ skirts: id })
        updateUI()
      }),
      makeRow<ExhaustFinishId>('Exhaust', [
        { id: 'chrome', label: 'Chrome' },
        { id: 'titanium', label: 'Titanium' },
        { id: 'black', label: 'Matte Black' }
      ], sel.exhaust, id => {
        setSelection({ exhaust: id })
        currentRig?.setBodyKit({ exhaust: id })
        updateUI()
      }),
      makeRow<TintId>('Tint', [
        { id: 'light', label: 'Light' },
        { id: 'medium', label: 'Medium' },
        { id: 'dark', label: 'Limo' }
      ], sel.tint, id => {
        setSelection({ tint: id })
        currentRig?.setBodyKit({ tint: id })
        updateUI()
      })
    )

    // Dots
    dotsWrap.replaceChildren()
    VEHICLES.forEach((v, idx) => {
      const dot = document.createElement('button')
      dot.type = 'button'
      dot.className = 'garage-dot' + (idx === currentIndex ? ' active' : '')
      dot.setAttribute('aria-label', `${v.brand} ${v.name}`)
      dot.onclick = () => showCar(idx)
      dotsWrap.append(dot)
    })

    const isSelected = confirmedCarId === spec.id
    selectBtn.classList.toggle('confirmed', isSelected)
    selectBtn.textContent = isSelected ? 'Engine Running ✓' : 'Start Engine'
  }

  function showCar(index: number) {
    currentIndex = (index + VEHICLES.length) % VEHICLES.length
    if (mp.active) {
      mp.updateProfile(localStorage.getItem('dfs-driver-name') || 'Driver', VEHICLES[currentIndex].id)
    }
    const spec = VEHICLES[currentIndex]
    const prevSel = getSelection()
    const paintId = prevSel.carId === spec.id ? prevSel.paintId : spec.defaultPaintId
    const wheelId = prevSel.carId === spec.id ? prevSel.wheelId : spec.defaultWheelId
    setSelection({ carId: spec.id, paintId, wheelId })

    const myToken = ++loadToken
    if (currentRig) {
      turntable.remove(currentRig.group)
      currentRig.dispose()
      currentRig = undefined
    }
    if (currentGLB) {
      turntable.remove(currentGLB.group)
      currentGLB.dispose()
      currentGLB = undefined
    }
    if (spec.id === 'porsche-911' || spec.id === 'bmw-m4' || spec.id === 'nissan-gtr-r35' || spec.id === 'toyota-gr-supra' || spec.id === 'lamborghini-huracan') {
      // Show sleek loading bar with live % progress until the real HD 3D model finishes loading.
      const setLoadUI = (label: string, pct: number, isRetry = false) => {
        fadeOverlay.classList.add('active')
        fadeOverlay.classList.toggle('retry', isRetry)
        fadeOverlay.replaceChildren()
        const box = document.createElement('div')
        box.className = 'garage-load-box'
        const row = document.createElement('div')
        row.className = 'garage-load-row'
        const text = document.createElement('span')
        text.textContent = label
        const pctEl = document.createElement('span')
        pctEl.className = 'garage-load-pct'
        pctEl.textContent = isRetry ? '' : pct > 0 ? `${pct}%` : ''
        row.append(text, pctEl)
        const track = document.createElement('div')
        track.className = 'garage-load-track'
        const fill = document.createElement('div')
        fill.className = 'garage-load-fill' + (pct <= 0 && !isRetry ? ' indeterminate' : '')
        if (pct > 0) fill.style.width = `${Math.min(100, pct)}%`
        if (isRetry) fill.style.width = '100%'
        track.append(fill)
        box.append(row, track)
        fadeOverlay.append(box)
      }
      const clearLoadUI = () => {
        fadeOverlay.onclick = null
        fadeOverlay.classList.remove('active', 'retry')
        fadeOverlay.replaceChildren()
      }
      const showRetry = () => {
        setLoadUI(`Could not load ${spec.brand} ${spec.name}. Tap to retry.`, 0, true)
        fadeOverlay.onclick = () => {
          fadeOverlay.onclick = null
          fadeOverlay.classList.remove('retry')
          showCar(currentIndex)
        }
      }

      fadeOverlay.onclick = null
      setLoadUI(`Loading ${spec.brand} ${spec.name}…`, 0)

      void tryLoadGLBCar(spec.id, envMap, pct => {
        if (disposed || myToken !== loadToken) return
        setLoadUI(`Loading ${spec.brand} ${spec.name}…`, pct)
      }).then(glb => {
        if (disposed || myToken !== loadToken) {
          glb?.dispose()
          return
        }
        if (!glb) {
          showRetry()
          return
        }
        currentGLB = glb
        const curSel = getSelection()
        if (curSel.customPaintHex !== undefined) glb.setCustomPaint(curSel.customPaintHex)
        turntable.add(glb.group)
        clearLoadUI()
        // Now that the active car is ready, quietly preload the remaining cars & maps one by one.
        preloadAllGLBCars(spec.id)
      }).catch(err => {
        console.warn('Could not load 3D showroom model:', err)
        if (disposed || myToken !== loadToken) return
        showRetry()
      })
    } else {
      fadeOverlay.classList.remove('active')
      fadeOverlay.textContent = ''
      const rig = createCarModel(spec.id, paintId, wheelId, envMap)
      const latest = getSelection()
      if (latest.customPaintHex !== undefined) rig.setCustomPaint(latest.customPaintHex)
      rig.setWheels(getWheel(wheelId), latest.wheelFinishId)
      rig.setBodyKit({
        splitter: latest.splitter,
        spoiler: latest.spoiler,
        skirts: latest.skirts,
        exhaust: latest.exhaust,
        tint: latest.tint
      })
      rig.group.position.set(0, 0, 0)
      turntable.add(rig.group)
      currentRig = rig
    }

    headlightsLevel = 0.25
    exhaustGlow = 0
    cinematicTimer = 0
    autoRotate = true
    targetDistance = 6.2
    porscheView = '3d'
    applyPhotoStage()
    updateUI()
  }

  function triggerSelectCinematic() {
    const spec = VEHICLES[currentIndex]
    confirmedCarId = spec.id
    const sel = getSelection()
    setSelection({ carId: spec.id, paintId: sel.paintId, wheelId: sel.wheelId })
    cinematicTimer = 2.1
    autoRotate = true
    targetDistance = 5.45
    audio.unlock()
    playEngineStartAudio(spec.handling.exhaustTone, spec.id === 'lamborghini-huracan', spec.id)
    updateUI()
  }

  function resize() {
    const w = root.clientWidth || window.innerWidth
    const h = root.clientHeight || window.innerHeight
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.fov = w < 900 ? 40 : 33
    camera.updateProjectionMatrix()
  }

  let raf = 0
  let last = performance.now()
  function animate(now: number) {
    if (disposed) return
    raf = requestAnimationFrame(animate)
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now

    if (cinematicTimer > 0) {
      cinematicTimer = Math.max(0, cinematicTimer - dt)
      yaw += dt * 0.62
      headlightsLevel = T.MathUtils.lerp(headlightsLevel, 1.35, dt * 6)
      exhaustGlow = cinematicTimer > 0.8 ? Math.sin(now * 0.04) * 0.35 + 0.65 : T.MathUtils.lerp(exhaustGlow, 0, dt * 3)
      if (cinematicTimer === 0) targetDistance = 6.2
    } else {
      if (autoRotate) yaw += dt * 0.21
      headlightsLevel = T.MathUtils.lerp(headlightsLevel, 0.36, dt * 2.5)
      exhaustGlow = T.MathUtils.lerp(exhaustGlow, 0, dt * 4)
    }

    distance = T.MathUtils.lerp(distance, targetDistance, dt * 3.2)

    // Smooth camera orbit offset slightly upward & left to leave clean space for the spec panel
    const cx = Math.sin(yaw) * Math.cos(pitch) * distance
    const cy = Math.max(0.65, Math.sin(pitch) * distance + 0.58)
    const cz = Math.cos(yaw) * Math.cos(pitch) * distance
    camera.position.set(cx, cy, cz)
    camera.lookAt(0, 0.62, 0.05)

    currentRig?.setHeadlights(headlightsLevel)
    currentRig?.setExhaustGlow(exhaustGlow)
    currentGLB?.setHeadlights(headlightsLevel)
    currentGLB?.setExhaustGlow(exhaustGlow)
    headSpotL.intensity = Math.max(0, headlightsLevel - 0.2) * 14
    headSpotR.intensity = Math.max(0, headlightsLevel - 0.2) * 14

    renderer.render(scene, camera)
  }

  // Interactive orbit drag & wheel zoom
  let dragging = false
  let lastX = 0
  let lastY = 0
  canvas.addEventListener('pointerdown', e => {
    dragging = true
    autoRotate = false
    lastX = e.clientX
    lastY = e.clientY
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return
    yaw -= (e.clientX - lastX) * 0.0075
    pitch = T.MathUtils.clamp(pitch + (e.clientY - lastY) * 0.0045, 0.05, 0.68)
    lastX = e.clientX
    lastY = e.clientY
  })
  canvas.addEventListener('pointerup', () => { dragging = false })
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    targetDistance = T.MathUtils.clamp(targetDistance + e.deltaY * 0.003, 4.4, 8.8)
  }, { passive: false })

  // Wire customization tabs
  tabButtons.forEach(btn => {
    btn.onclick = () => {
      const target = btn.dataset.customTab
      tabButtons.forEach(b => b.classList.toggle('active', b === btn))
      tabPanels.forEach(p => { p.hidden = p.dataset.customPanel !== target })
    }
  })

  // Start with current selection (Porsche 911 Carrera S default)
  showCar(currentIndex)
  resize()
  window.addEventListener('resize', resize)
  raf = requestAnimationFrame(animate)

  return new Promise<GarageChoice>(resolve => {
    const events = new AbortController()
    const opts = { signal: events.signal }

    function close(choice: GarageChoice) {
      if (disposed) return
      const finish = () => {
        disposed = true
        cancelAnimationFrame(raf)
        window.removeEventListener('resize', resize)
        events.abort()
        currentRig?.dispose()
        currentGLB?.dispose()
        if (garageEnv) {
          scene.remove(garageEnv)
          garageEnv = undefined
        }
        envMap.dispose()
        renderer.dispose()
        root.hidden = true
        fadeOverlay.classList.remove('active')
        document.body.classList.remove('in-garage')
        resolve(choice)
      }
      if (choice === 'drive') {
        const spec = VEHICLES[currentIndex]
        confirmedCarId = spec.id
        const sel = getSelection()
        setSelection({ carId: spec.id, paintId: sel.paintId, wheelId: sel.wheelId })
        cinematicTimer = 0.7
        audio.unlock()
        playEngineStartAudio(spec.handling.exhaustTone, spec.id === 'lamborghini-huracan', spec.id)
        fadeOverlay.classList.add('active')
        window.setTimeout(finish, 520)
      } else {
        finish()
      }
    }

    prevBtn.addEventListener('click', () => showCar(currentIndex - 1), opts)
    nextBtn.addEventListener('click', () => showCar(currentIndex + 1), opts)
    selectBtn.addEventListener('click', () => triggerSelectCinematic(), opts)
    driveBtn.addEventListener('click', () => close('drive'), opts)
    mapBtn.addEventListener('click', () => close('map'), opts)

    // ── 4-Player Multiplayer Lobby ──
    const multiBtn = root.querySelector<HTMLButtonElement>('#garage-multi')
    const mpModal = root.querySelector<HTMLElement>('#mp-modal')
    const mpClose = root.querySelector<HTMLButtonElement>('#mp-close')
    const mpName = root.querySelector<HTMLInputElement>('#mp-name')
    const mpEntry = root.querySelector<HTMLElement>('#mp-entry')
    const mpLobby = root.querySelector<HTMLElement>('#mp-lobby')
    const mpHost = root.querySelector<HTMLButtonElement>('#mp-host')
    const mpJoin = root.querySelector<HTMLButtonElement>('#mp-join')
    const mpCodeInput = root.querySelector<HTMLInputElement>('#mp-code-input')
    const mpCodeDisplay = root.querySelector<HTMLElement>('#mp-code-display')
    const mpCopy = root.querySelector<HTMLButtonElement>('#mp-copy-code')
    const mpSlots = root.querySelector<HTMLElement>('#mp-slots')
    const mpLeave = root.querySelector<HTMLButtonElement>('#mp-leave')
    const mpStart = root.querySelector<HTMLButtonElement>('#mp-start')
    const mpStatus = root.querySelector<HTMLElement>('#mp-status')

    if (mpName) {
      const savedName = localStorage.getItem('dfs-driver-name')
      if (savedName) mpName.value = savedName
      mpName.addEventListener('input', () => {
        const clean = mpName.value.trim().slice(0, 16)
        localStorage.setItem('dfs-driver-name', clean)
        if (mp.active) mp.updateProfile(clean || 'Driver', VEHICLES[currentIndex].id)
      }, opts)
    }

    const renderLobby = () => {
      const snap = mp.snapshot()
      if (mpEntry) mpEntry.hidden = snap.active
      if (mpLobby) mpLobby.hidden = !snap.active
      if (mpCodeDisplay) mpCodeDisplay.textContent = snap.code || '------'
      if (mpStart) mpStart.hidden = !snap.isHost
      if (mpStatus) {
        if (snap.status === 'hosting') mpStatus.textContent = 'Creating room…'
        else if (snap.status === 'joining') mpStatus.textContent = 'Connecting to host…'
        else if (snap.status === 'error') mpStatus.textContent = snap.error
        else if (snap.active) mpStatus.textContent = `${snap.players.length} / ${MAX_PLAYERS} drivers connected`
        else mpStatus.textContent = ''
      }
      if (mpSlots) {
        mpSlots.innerHTML = ''
        for (let i = 0; i < MAX_PLAYERS; i++) {
          const p = snap.players.find(x => x.slot === i)
          const el = document.createElement('div')
          el.className = 'mp-slot' + (p ? ' filled' : '')
          const carName = p ? `${getVehicle(p.carId).brand} ${getVehicle(p.carId).name}` : 'Open slot'
          el.innerHTML = `<span class="mp-slot-pos">P${i + 1}${p?.isHost ? ' · HOST' : ''}</span><span class="mp-slot-name">${p ? p.name.replace(/</g, '&lt;') : 'Waiting…'}</span><span class="mp-slot-car">${carName}</span>`
          mpSlots.appendChild(el)
        }
      }
    }

    const unsubMp = mp.subscribe(renderLobby)
    const unsubStart = mp.onRaceStart(() => {
      if (mpModal) mpModal.hidden = true
      close('drive')
    })
    events.signal.addEventListener('abort', () => {
      unsubMp()
      unsubStart()
    })

    multiBtn?.addEventListener('click', () => {
      if (mpModal) mpModal.hidden = false
      renderLobby()
    }, opts)
    mpClose?.addEventListener('click', () => {
      if (mpModal) mpModal.hidden = true
    }, opts)
    mpHost?.addEventListener('click', async () => {
      try {
        const name = mpName?.value.trim() || 'Host'
        localStorage.setItem('dfs-driver-name', name)
        await mp.host(name, VEHICLES[currentIndex].id)
      } catch {}
    }, opts)
    mpJoin?.addEventListener('click', async () => {
      try {
        const code = normalizeCode(mpCodeInput?.value || '')
        const name = mpName?.value.trim() || 'Driver'
        localStorage.setItem('dfs-driver-name', name)
        await mp.join(code, name, VEHICLES[currentIndex].id)
      } catch (err) {
        if (mpStatus) mpStatus.textContent = err instanceof Error ? err.message : 'Could not join room'
      }
    }, opts)
    mpCopy?.addEventListener('click', () => {
      if (!mp.code) return
      void navigator.clipboard?.writeText(mp.code).catch(() => {})
      mpCopy.textContent = 'Copied!'
      setTimeout(() => { if (mpCopy) mpCopy.textContent = 'Copy Code' }, 1400)
    }, opts)
    mpLeave?.addEventListener('click', () => mp.leave(), opts)
    mpStart?.addEventListener('click', () => mp.startRace(5600), opts)

    window.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (mpModal && !mpModal.hidden) {
        if (e.key === 'Escape') mpModal.hidden = true
        return
      }
      if (e.key === 'ArrowLeft') { e.preventDefault(); showCar(currentIndex - 1) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); showCar(currentIndex + 1) }
      else if (e.key === 'Enter') { e.preventDefault(); close('drive') }
      else if (e.code === 'Space') { e.preventDefault(); triggerSelectCinematic() }
      else if (e.code === 'KeyM') { e.preventDefault(); close('map') }
    }, opts)
  })
}

export function getSelectedCarLabel() {
  const spec = getVehicle(getSelection().carId)
  return `${spec.brand} ${spec.name}`
}
