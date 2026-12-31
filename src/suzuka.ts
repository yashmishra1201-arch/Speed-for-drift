import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createCarModel, type CarRig } from './carModels.ts'
import { tryLoadGLBCar, type LoadedGLBCar } from './glbCarLoader.ts'
import { getActiveVehicle, getSelection, setSelection } from './garageState.ts'
import { WEATHER_MODES, type WeatherId, getPaint, getWheel } from './vehicles.ts'
import type { sound } from './sound.ts'

export async function startSuzuka(audio: ReturnType<typeof sound>, onOpenGarage: () => void) {
  const canvas = document.querySelector<HTMLCanvasElement>('canvas')!
  const loading = document.querySelector<HTMLElement>('#loading')!
  const title = document.querySelector('h1')!
  const subtitle = document.querySelector('#subtitle')!
  const status = document.querySelector('#status')!
  const pointsEl = document.querySelector('#points')!
  const timerEl = document.querySelector('#lap-clock')!
  const distanceEl = document.querySelector('#lap-distance')!
  const camBtn = document.querySelector<HTMLButtonElement>('#cam-mode')
  const weatherBtn = document.querySelector<HTMLButtonElement>('#weather-mode')
  const garageHud = document.querySelector<HTMLButtonElement>('#garage-hud')
  const gearEl = document.querySelector('#gear')
  const speedEl = document.querySelector('#speed')
  const leadingEl = document.querySelector('#leading')

  document.body.classList.remove('mapping', 'in-garage', 'in-intro')
  document.body.classList.add('driving', 'chase')
  if (!loading.isConnected) document.body.append(loading)
  loading.textContent = 'Loading Silver Lake…'
  loading.style.setProperty('--ready', '0.18')

  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.setSize(window.innerWidth, window.innerHeight, false)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15

  const scene = new T.Scene()
  const fog = new T.FogExp2(0xb6d6f0, 0.00055)
  scene.fog = fog
  scene.background = new T.Color(0x88b4dc)

  const camera = new T.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.25, 6500)

  const sun = new T.DirectionalLight(0xfff0d4, 2.8)
  sun.position.set(180, 260, 140)
  scene.add(sun)
  const hemi = new T.HemisphereLight(0xd4e8ff, 0x3b444b, 1.15)
  scene.add(hemi)

  // Load Burnout 3 — Silver Lake GLB
  const gltfLoader = new GLTFLoader()
  const res = await fetch('/models/silver-lake.glb')
  if (!res.ok) throw new Error('Could not load Silver Lake')
  loading.style.setProperty('--ready', '0.52')
  const bytes = await res.arrayBuffer()
  const gltf = await gltfLoader.parseAsync(bytes, '')
  const track = gltf.scene
  track.name = 'Burnout3_Silver_Lake'

  track.updateMatrixWorld(true)
  const rawBox = new T.Box3().setFromObject(track)
  const rawSize = rawBox.getSize(new T.Vector3())
  const maxSpan = Math.max(rawSize.x, rawSize.z)
  // Normalize to authentic scenic highway loop scale (~2400m span)
  if (Number.isFinite(maxSpan) && maxSpan > 0.01) {
    track.scale.setScalar(2400 / maxSpan)
    track.updateMatrixWorld(true)
  }
  const box = new T.Box3().setFromObject(track)
  const center = box.getCenter(new T.Vector3())
  track.position.x -= center.x
  track.position.z -= center.z
  track.position.y -= box.min.y
  track.updateMatrixWorld(true)

  // Detect asphalt road textures (neutral dark grey + yellow/white lane markings) via a tiny 32x32 canvas
  const matRoadScore = new Map<T.Material, number>()
  const probeCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null
  if (probeCanvas) {
    probeCanvas.width = 32
    probeCanvas.height = 32
  }
  const probeCtx = probeCanvas?.getContext('2d', { willReadFrequently: true }) ?? null

  function scoreRoadMaterial(mat: T.Material): number {
    if (matRoadScore.has(mat)) return matRoadScore.get(mat)!
    let score = 0
    const std = mat as T.MeshStandardMaterial
    const img = std.map?.image as (CanvasImageSource & { width?: number; height?: number }) | undefined
    if (probeCtx && img && (img.width ?? 0) > 0 && (img.height ?? 0) > 0) {
      try {
        probeCtx.clearRect(0, 0, 32, 32)
        probeCtx.drawImage(img, 0, 0, 32, 32)
        const data = probeCtx.getImageData(0, 0, 32, 32).data
        let asphalt = 0
        let yellow = 0
        let white = 0
        let green = 0
        let blue = 0
        let opaque = 0
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3]
          if (a < 200) continue
          opaque++
          const max = Math.max(r, g, b)
          const min = Math.min(r, g, b)
          const sat = max === 0 ? 0 : (max - min) / max
          const lum = (r + g + b) / 765
          if (sat < 0.22 && lum >= 0.16 && lum <= 0.52) asphalt++
          if (r > 130 && g > 100 && b < 105 && r - b > 38) yellow++
          if (lum > 0.72 && sat < 0.16) white++
          if (g > r + 12 && g > b + 10) green++
          if (b > r + 18 && b > g + 8) blue++
        }
        if (opaque > 500) {
          const aFrac = asphalt / opaque
          const yFrac = yellow / opaque
          const wFrac = white / opaque
          const gFrac = green / opaque
          const bFrac = blue / opaque
          if (aFrac > 0.35 && gFrac < 0.15 && bFrac < 0.15) {
            score = aFrac * 2.0 + Math.min(yFrac * 18, 2.5) + Math.min(wFrac * 6, 1.2)
          }
        }
      } catch {
        score = 0
      }
    }
    matRoadScore.set(mat, score)
    return score
  }

  // Ensure every track surface is visible from above (DoubleSide prevents culled asphalt)
  // and collect drivable unit_* meshes with cached XZ bounds for fast per-frame ground raycasts
  const driveChunks: { mesh: T.Mesh; minX: number; maxX: number; minZ: number; maxZ: number }[] = []
  const roadCandidates: { mesh: T.Mesh; score: number; box: T.Box3; size: T.Vector3; center: T.Vector3 }[] = []

  track.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    let bestMatScore = 0
    for (const m of mats) {
      if (m instanceof T.Material) {
        m.side = T.DoubleSide
        const s = scoreRoadMaterial(m)
        if (s > bestMatScore) bestMatScore = s
      }
    }
    obj.receiveShadow = true

    const name = (obj.name + ' ' + (obj.parent?.name ?? '')).toLowerCase()
    if (/backdrop_grp|chevron_grp|reflection_grp|water_grp/.test(name)) return

    const mb = new T.Box3().setFromObject(obj)
    if (!mb.isEmpty()) {
      driveChunks.push({
        mesh: obj,
        minX: mb.min.x - 1,
        maxX: mb.max.x + 1,
        minZ: mb.min.z - 1,
        maxZ: mb.max.z + 1
      })
      const sz = mb.getSize(new T.Vector3())
      const horiz = Math.max(sz.x, sz.z)
      // Favor flat, wide road strips carrying a double-yellow-line grey asphalt texture
      if (bestMatScore >= 1.1 && horiz >= 18 && sz.y < horiz * 0.35) {
        roadCandidates.push({
          mesh: obj,
          score: bestMatScore + Math.min(horiz / 120, 1.0),
          box: mb,
          size: sz,
          center: mb.getCenter(new T.Vector3())
        })
      }
    }
  })
  roadCandidates.sort((a, b) => b.score - a.score)
  scene.add(track)

  // Fallback distant terrain apron kept well BELOW the lowest track dip
  const apron = new T.Mesh(
    new T.PlaneGeometry(12000, 12000),
    new T.MeshStandardMaterial({ color: 0x3b5a3e, roughness: 0.96, metalness: 0 })
  )
  apron.rotation.x = -Math.PI / 2
  apron.position.y = -25
  scene.add(apron)

  loading.style.setProperty('--ready', '0.78')

  // Load selected car (GLB/USDZ/FBX or procedural fallback)
  const sel = getSelection()
  const spec = getActiveVehicle()
  const paint = getPaint(spec, sel.paintId)
  const wheel = getWheel(sel.wheelId)
  const carContainer = new T.Group()
  scene.add(carContainer)

  let activeGLB: LoadedGLBCar | null = null
  let activeRig: CarRig | null = null

  activeGLB = await tryLoadGLBCar(spec.id, undefined).catch(() => null)
  if (activeGLB) {
    if (sel.customPaintHex !== undefined) activeGLB.setCustomPaint(sel.customPaintHex)
    activeGLB.setHeadlights(0.8)
    carContainer.add(activeGLB.group)
  } else {
    activeRig = createCarModel(spec.id, paint.id, wheel.id)
    if (sel.customPaintHex !== undefined) activeRig.setCustomPaint(sel.customPaintHex)
    activeRig.setWheels(wheel, sel.wheelFinishId)
    activeRig.setBodyKit({
      splitter: sel.splitter,
      spoiler: sel.spoiler,
      skirts: sel.skirts,
      exhaust: sel.exhaust,
      tint: sel.tint
    })
    activeRig.setHeadlights(0.8)
    carContainer.add(activeRig.group)
  }

  // Fast spatial-filtered raycaster so per-frame ground tracking stays 60 FPS across 2,000+ meshes
  const raycaster = new T.Raycaster()
  const down = new T.Vector3(0, -1, 0)
  const trackTopY = new T.Box3().setFromObject(track).max.y + 300
  const trackSize = new T.Box3().setFromObject(track).getSize(new T.Vector3())

  function chunksAt(x: number, z: number): T.Mesh[] {
    const out: T.Mesh[] = []
    for (let i = 0; i < driveChunks.length; i++) {
      const c = driveChunks[i]
      if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ) out.push(c.mesh)
    }
    return out
  }

  function findSurfaceAt(x: number, z: number, fromY = trackTopY): { y: number; normalY: number; mesh: T.Object3D } | null {
    const targets = chunksAt(x, z)
    if (!targets.length) return null
    raycaster.set(new T.Vector3(x, fromY, z), down)
    const hits = raycaster.intersectObjects(targets, false)
    for (const h of hits) {
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new T.Vector3(0, 1, 0)
      if (Math.abs(n.y) > 0.82) {
        return { y: h.point.y, normalY: Math.abs(n.y), mesh: h.object }
      }
    }
    return null
  }

  function groundY(x: number, z: number, fallback: number): number {
    const targets = chunksAt(x, z)
    if (!targets.length) return fallback
    raycaster.set(new T.Vector3(x, fallback + 12, z), down)
    const hits = raycaster.intersectObjects(targets, false)
    if (hits.length > 0) return hits[0].point.y
    return fallback
  }

  let carX = 0
  let carZ = 0
  let carY = 0
  let spawnYaw = 0
  let found: { y: number; normalY: number; mesh: T.Object3D } | null = null

  // Priority 1: spawn directly on the highest-scoring flat double-yellow-line asphalt road strip
  for (const cand of roadCandidates.slice(0, 24)) {
    const { center: rc, size: rs, box: rb } = cand
    const offsets: [number, number][] = [
      [0, 0],
      [rs.x * 0.15, 0],
      [-rs.x * 0.15, 0],
      [0, rs.z * 0.15],
      [0, -rs.z * 0.15]
    ]
    for (const [ox, oz] of offsets) {
      const tx = rc.x + ox
      const tz = rc.z + oz
      const hit = findSurfaceAt(tx, tz, rb.max.y + 20)
      if (hit && hit.mesh === cand.mesh) {
        carX = tx
        carZ = tz
        found = hit
        // Align heading straight along the road's longer horizontal axis
        spawnYaw = rs.x > rs.z ? Math.PI / 2 : 0
        console.debug('[SilverLake spawn] locked onto road strip', cand.mesh.name, {
          score: cand.score.toFixed(2),
          widthM: Math.min(rs.x, rs.z).toFixed(1),
          lengthM: Math.max(rs.x, rs.z).toFixed(1),
          pos: [carX.toFixed(1), hit.y.toFixed(1), carZ.toFixed(1)]
        })
        break
      }
    }
    if (found) break
  }

  // Priority 2: fallback scan across drivable track chunks
  if (!found) {
    const maxR = Math.max(trackSize.x, trackSize.z) * 0.45
    const stepR = Math.max(25, maxR / 14)
    outerAny: for (let r = 0; r <= maxR; r += stepR) {
      const samples = r === 0 ? 1 : 20
      for (let a = 0; a < samples; a++) {
        const tx = Math.cos((a / samples) * Math.PI * 2) * r
        const tz = Math.sin((a / samples) * Math.PI * 2) * r
        const hit = findSurfaceAt(tx, tz)
        if (hit) {
          carX = tx
          carZ = tz
          found = hit
          break outerAny
        }
      }
    }
  }
  if (found) carY = found.y + 0.04

  let yaw = spawnYaw
  let speed = 0
  let sideways = 0
  let driftPts = 0
  let totalDriftM = 0
  let elapsedSec = 0
  let camMode: 'chase' | 'close' | 'bumper' = 'chase'
  let weather: WeatherId = sel.weather

  function applyWeather() {
    const label = WEATHER_MODES.find(w => w.id === weather)?.label ?? 'Clear'
    if (weatherBtn) weatherBtn.textContent = label
    document.body.classList.toggle('weather-rain', weather === 'rain')
    document.body.classList.toggle('weather-night', weather === 'night')
    if (weather === 'sunset') {
      scene.background = new T.Color(0xc26e4a)
      fog.color.setHex(0xbf7a5c)
      fog.density = 0.00095
      sun.color.setHex(0xff8e47)
      sun.intensity = 2.2
      hemi.intensity = 0.85
    } else if (weather === 'night') {
      scene.background = new T.Color(0x090f1d)
      fog.color.setHex(0x0a1020)
      fog.density = 0.0014
      sun.color.setHex(0x7ca2e0)
      sun.intensity = 0.65
      hemi.intensity = 0.35
    } else if (weather === 'fog') {
      scene.background = new T.Color(0x8c9aa6)
      fog.color.setHex(0x8c9aa6)
      fog.density = 0.0032
      sun.color.setHex(0xe8eff5)
      sun.intensity = 1.6
      hemi.intensity = 1.05
    } else if (weather === 'rain') {
      scene.background = new T.Color(0x4b5c6b)
      fog.color.setHex(0x4b5c6b)
      fog.density = 0.0024
      sun.color.setHex(0xa8bdd1)
      sun.intensity = 1.3
      hemi.intensity = 0.9
    } else {
      scene.background = new T.Color(0x88b4dc)
      fog.color.setHex(0xb6d6f0)
      fog.density = 0.00055
      sun.color.setHex(0xfff0d4)
      sun.intensity = 2.8
      hemi.intensity = 1.15
    }
  }
  applyWeather()

  title.textContent = 'Silver Lake'
  subtitle.textContent = `${spec.brand} ${spec.name}  ·  Burnout 3`
  status.textContent = `${spec.brand} ${spec.name}`
  if (camBtn) camBtn.textContent = 'Chase'

  const keys = new Set<string>()
  const events = new AbortController()
  const opts = { signal: events.signal }

  window.addEventListener('keydown', e => {
    keys.add(e.code)
    if (e.code === 'KeyG' && !e.repeat) {
      cleanup()
      onOpenGarage()
    } else if (e.code === 'KeyV' && !e.repeat) {
      camMode = camMode === 'chase' ? 'close' : camMode === 'close' ? 'bumper' : 'chase'
      if (camBtn) camBtn.textContent = camMode === 'chase' ? 'Chase' : camMode === 'close' ? 'Close' : 'Bumper'
    } else if (e.code === 'KeyT' && !e.repeat) {
      const idx = WEATHER_MODES.findIndex(w => w.id === weather)
      weather = WEATHER_MODES[(idx + 1) % WEATHER_MODES.length].id
      setSelection({ weather })
      applyWeather()
    } else if (e.code === 'KeyR' && !e.repeat) {
      speed = 0
      sideways = 0
      carY = groundY(carX, carZ, carY)
    } else if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      audio.unlock()
    }
  }, opts)
  window.addEventListener('keyup', e => keys.delete(e.code), opts)
  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false)
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
  }, opts)

  camBtn?.addEventListener('click', () => {
    camMode = camMode === 'chase' ? 'close' : camMode === 'close' ? 'bumper' : 'chase'
    if (camBtn) camBtn.textContent = camMode === 'chase' ? 'Chase' : camMode === 'close' ? 'Close' : 'Bumper'
  }, opts)
  weatherBtn?.addEventListener('click', () => {
    const idx = WEATHER_MODES.findIndex(w => w.id === weather)
    weather = WEATHER_MODES[(idx + 1) % WEATHER_MODES.length].id
    setSelection({ weather })
    applyWeather()
  }, opts)
  garageHud?.addEventListener('click', () => {
    cleanup()
    onOpenGarage()
  }, opts)

  let disposed = false
  function cleanup() {
    if (disposed) return
    disposed = true
    events.abort()
    renderer.setAnimationLoop(null)
    activeGLB?.dispose()
    activeRig?.dispose()
    renderer.dispose()
  }

  loading.style.setProperty('--ready', '1')
  if (loading.isConnected) loading.remove()

  let last = performance.now()
  const handling = spec.handling
  const topSpeedMS = (74 * handling.topSpeedScale)
  const accel = 24 * handling.powerScale

  renderer.setAnimationLoop(now => {
    if (disposed) return
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
    last = now
    elapsedSec += dt

    const throttle = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0
    const brake = keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0
    const left = keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0
    const right = keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0
    const handbrake = keys.has('Space')
    const nitro = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const steer = right - left

    // Responsive Suzuka drift physics
    if (throttle) speed += (accel + (nitro ? 16 : 0)) * dt
    if (brake) {
      if (speed > 1) speed -= 32 * handling.brakeScale * dt
      else speed = Math.max(-18, speed - 12 * dt)
    }
    if (!throttle && !brake) speed *= Math.exp(-0.55 * dt)
    if (handbrake) speed *= Math.exp(-1.1 * dt)
    speed = T.MathUtils.clamp(speed, -18, topSpeedMS)

    const steerRate = (handbrake ? 2.45 : 1.82) * handling.steerScale * Math.min(1, Math.abs(speed) / 9)
    yaw -= steer * steerRate * (speed >= -0.2 ? 1 : -1) * dt

    const slideTarget = handbrake ? steer * Math.abs(speed) * 0.42 : steer * Math.abs(speed) * 0.14
    sideways = T.MathUtils.lerp(sideways, slideTarget, dt * (handbrake ? 3.5 : 5.2))

    const sin = Math.sin(yaw)
    const cos = Math.cos(yaw)
    carX += (-sin * speed + cos * sideways) * dt
    carZ += (-cos * speed - sin * sideways) * dt
    carY = T.MathUtils.lerp(carY, groundY(carX, carZ, carY), Math.min(1, dt * 16))

    carContainer.position.set(carX, carY, carZ)
    carContainer.rotation.set(0, yaw, 0)

    const isBraking = brake > 0 || handbrake
    activeGLB?.setBraking(isBraking, speed)
    activeRig?.setBraking(isBraking, speed)

    // Drift score tracking
    const slipSpeed = Math.abs(sideways)
    if (slipSpeed > 2.2 && Math.abs(speed) > 8) {
      driftPts += slipSpeed * dt * 18
      totalDriftM += slipSpeed * dt
      status.textContent = `Drift · ${Math.round(Math.atan2(slipSpeed, Math.abs(speed)) * 57.3)}°`
    } else {
      status.textContent = isBraking ? 'Braking' : `${spec.brand} ${spec.name}`
    }

    // Camera positioning
    const kmh = Math.round(Math.abs(speed) * 3.6)
    const speedFrac = T.MathUtils.clamp(kmh / 260, 0, 1)
    if (camMode === 'bumper') {
      camera.position.set(carX - sin * 2.1, carY + 0.92, carZ - cos * 2.1)
      camera.lookAt(carX - sin * 24, carY + 0.8, carZ - cos * 24)
      camera.fov = 66 + speedFrac * 12
    } else {
      const dist = camMode === 'close' ? 4.3 : 5.4
      const height = camMode === 'close' ? 1.5 : 1.95
      camera.position.lerp(new T.Vector3(carX + sin * dist, carY + height, carZ + cos * dist), Math.min(1, dt * 9))
      camera.lookAt(carX - sin * 3.5, carY + 0.85, carZ - cos * 3.5)
      camera.fov = 56 + speedFrac * 12
    }
    camera.updateProjectionMatrix()

    // HUD updates
    const sStr = String(kmh)
    if (speedEl) speedEl.textContent = sStr
    if (leadingEl) leadingEl.textContent = '0'.repeat(Math.max(0, 3 - sStr.length))
    if (gearEl) gearEl.textContent = speed < -0.5 ? 'R' : String(Math.min(6, Math.max(1, Math.floor(kmh / 45) + 1)))
    if (pointsEl) pointsEl.textContent = Math.round(driftPts).toLocaleString('en-US')
    if (distanceEl) distanceEl.textContent = Math.round(totalDriftM) + ' m drift'
    if (timerEl) {
      const m = Math.floor(elapsedSec / 60)
      const s = String(Math.floor(elapsedSec % 60)).padStart(2, '0')
      const t = Math.floor((elapsedSec * 10) % 10)
      timerEl.textContent = `${m}:${s}.${t}`
    }

    renderer.render(scene, camera)
  })
}
