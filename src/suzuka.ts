import * as T from 'three'
import { USDZLoader } from 'three/addons/loaders/USDZLoader.js'
import { createCarModel, type CarRig } from './carModels.ts'
import { tryLoadGLBCar, type LoadedGLBCar } from './glbCarLoader.ts'
import { getActiveVehicle, getSelection, setSelection } from './garageState.ts'
import { WEATHER_MODES, type WeatherId, getPaint, getWheel } from './vehicles.ts'
import { mp } from './multiplayer.ts'
import { updateMinimap } from './minimap.ts'
import { updateInstruments } from './instruments.ts'
import { cancelF1Lights, isLaunchLocked, startF1Lights } from './startLights.ts'
import { nitroCooldown, nitroDuration, type Car } from './driving.ts'
import type { CarId } from './vehicles.ts'
import type { sound } from './sound.ts'

// Loads Burnout Revenge — White Mountain (.usdz) with full driving physics,
// solid track/building boundary collision, calibrated scale, and alpine lighting.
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
  const startLightsActive = mp.active

  document.body.classList.remove('mapping', 'in-garage', 'in-intro')
  document.body.classList.add('driving', 'chase')
  if (!loading.isConnected) document.body.append(loading)
  loading.textContent = 'Loading White Mountain…'
  loading.style.setProperty('--ready', '0.18')

  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.setSize(window.innerWidth, window.innerHeight, false)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.86

  const scene = new T.Scene()
  const fog = new T.FogExp2(0xb8d0e8, 0.00048)
  scene.fog = fog
  scene.background = new T.Color(0x8fb8e0)

  const camera = new T.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.25, 6500)

  const sun = new T.DirectionalLight(0xfff1d6, 1.65)
  sun.position.set(160, 280, 140)
  scene.add(sun)
  const hemi = new T.HemisphereLight(0xc8e0ff, 0x2c3642, 0.65)
  scene.add(hemi)
  // Soft atmospheric rim fill for crisp alpine car reflections
  const rim = new T.DirectionalLight(0x90bdf0, 0.45)
  rim.position.set(-140, 120, -180)
  scene.add(rim)

  // Load White Mountain USDZ
  const usdzLoader = new USDZLoader()
  const res = await fetch('/models/white-mountain.usdz')
  if (!res.ok) throw new Error('Could not load White Mountain')
  loading.style.setProperty('--ready', '0.52')
  const bytes = await res.arrayBuffer()
  const track = usdzLoader.parse(bytes)
  track.name = 'Burnout_Revenge_White_Mountain'

  // White Mountain USDZ is scaled ~49x too big if normalized by its tiny un-updated root node.
  // Compute the true world bounds of every non-backdrop `unit_*` geometry mesh directly.
  track.scale.setScalar(1)
  track.position.set(0, 0, 0)
  track.updateMatrixWorld(true)
  const unitBox = new T.Box3()
  const tmpBox = new T.Box3()
  track.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    obj.updateMatrixWorld(true)
    const nm = (obj.name || '').toLowerCase()
    if (nm.includes('backdrop_grp')) return
    tmpBox.setFromObject(obj)
    if (!tmpBox.isEmpty() && Number.isFinite(tmpBox.min.x)) unitBox.union(tmpBox)
  })
  const unitSize = unitBox.getSize(new T.Vector3())
  const unitMax = Math.max(unitSize.x, unitSize.z, 0.01)
  // Scale the real `unit_*` track & village so a single road lane matches real sports/racing proportions (~3.6 m lane for a 2.0 m car)
  track.scale.setScalar(1280 / unitMax)
  track.updateMatrixWorld(true)

  const box = new T.Box3()
  track.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    obj.updateMatrixWorld(true)
    if ((obj.name || '').toLowerCase().includes('backdrop_grp')) return
    tmpBox.setFromObject(obj)
    if (!tmpBox.isEmpty()) box.union(tmpBox)
  })
  const center = box.getCenter(new T.Vector3())
  track.position.x -= center.x
  track.position.z -= center.z
  track.position.y -= box.min.y
  track.updateMatrixWorld(true)

  // Brief tick for USDZ blob textures to decode before scanning for the paved road
  await new Promise<void>(resolve => setTimeout(resolve, 120))

  // Detect grey asphalt road textures with white lane stripes (rejecting bright snow & green trees)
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
    // Wait for image decode and inspect pixel fractions
    const img = std.map?.image as (CanvasImageSource & { width?: number; height?: number }) | undefined
    if (probeCtx && img && (img.width ?? 0) > 0 && (img.height ?? 0) > 0) {
      try {
        probeCtx.clearRect(0, 0, 32, 32)
        probeCtx.drawImage(img, 0, 0, 32, 32)
        const data = probeCtx.getImageData(0, 0, 32, 32).data
        let asphalt = 0, whiteLine = 0, snow = 0, green = 0, opaque = 0
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3]
          if (a < 200) continue
          opaque++
          const max = Math.max(r, g, b), min = Math.min(r, g, b)
          const sat = max === 0 ? 0 : (max - min) / max
          const lum = (r + g + b) / 765
          if (sat < 0.25 && lum >= 0.10 && lum <= 0.50) asphalt++
          if (sat < 0.16 && lum >= 0.62 && lum <= 0.96) whiteLine++
          if (lum > 0.85 && sat < 0.1) snow++
          if (g > r + 10 && g > b + 8) green++
        }
        if (opaque > 200) {
          const aFrac = asphalt / opaque
          const wFrac = whiteLine / opaque
          const sFrac = snow / opaque
          const gFrac = green / opaque
          if (aFrac > 0.20 && sFrac < 0.35 && gFrac < 0.20) {
            score = aFrac * 2.0 + Math.min(wFrac * 10, 2.5)
          }
        }
      } catch (err) {
        console.warn('[WM canvas err]', err)
        score = 0
      }
    }
    matRoadScore.set(mat, score)
    return score
  }

  // Collect all meshes with cached XZ bounds for fast raycasting & solid wall collisions
  const driveChunks: { mesh: T.Mesh; minX: number; maxX: number; minZ: number; maxZ: number; roadScore: number }[] = []
  const roadCandidates: { mesh: T.Mesh; score: number; box: T.Box3; size: T.Vector3; center: T.Vector3 }[] = []

  track.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    let bestMatScore = 0
    for (const m of mats) {
      if (m instanceof T.Material) {
        m.side = T.DoubleSide
        const std = m as T.MeshStandardMaterial
        if (std.transparent || std.alphaMap) {
          std.alphaTest = 0.42
          std.depthWrite = true
        }
        const s = scoreRoadMaterial(m)
        if (s > bestMatScore) bestMatScore = s
      }
    }
    obj.receiveShadow = true
    const lowerName = (obj.name || '').toLowerCase()
    if (lowerName.includes('backdrop_grp')) return
    const mb = new T.Box3().setFromObject(obj)
    if (!mb.isEmpty()) {
      driveChunks.push({
        mesh: obj,
        minX: mb.min.x - 1,
        maxX: mb.max.x + 1,
        minZ: mb.min.z - 1,
        maxZ: mb.max.z + 1,
        roadScore: bestMatScore
      })
      const sz = mb.getSize(new T.Vector3())
      const horiz = Math.max(sz.x, sz.z)
      const narrow = Math.min(sz.x, sz.z)
      const isElongatedRoad = horiz >= 14 && narrow >= 4 && narrow <= 42 && sz.y <= Math.max(12, horiz * 0.28)
      if (isElongatedRoad && !lowerName.includes('material_002')) {
        roadCandidates.push({
          mesh: obj,
          score: (horiz / Math.max(narrow, 1)) + bestMatScore * 2,
          box: mb,
          size: sz,
          center: mb.getCenter(new T.Vector3())
        })
      }
    }
  })
  roadCandidates.sort((a, b) => b.score - a.score)
  const ys: number[] = []
  track.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    const mb = new T.Box3().setFromObject(obj)
    if (!mb.isEmpty()) ys.push(mb.getCenter(new T.Vector3()).y)
  })
  ys.sort((a, b) => a - b)
  scene.add(track)

  loading.style.setProperty('--ready', '0.78')

  // Load selected car (GLB/USDZ/FBX or procedural fallback)
  const sel = getSelection()
  const spec = getActiveVehicle()
  const paint = getPaint(spec, sel.paintId)
  const wheel = getWheel(sel.wheelId)
  const carContainer = new T.Group()
  // Exact 1.0x real-world Mount Fuji car scale matching calibrated sports-game road lanes
  carContainer.scale.setScalar(1.0)
  scene.add(carContainer)

  // Real front headlight beams synced with Mount Fuji weather presets
  const headSpotL = new T.SpotLight(0xf2f7ff, 0, 58, Math.PI / 6.2, 0.55, 1.4)
  const headSpotR = new T.SpotLight(0xf2f7ff, 0, 58, Math.PI / 6.2, 0.55, 1.4)
  headSpotL.position.set(-0.62, 0.66, -1.9)
  headSpotR.position.set(0.62, 0.66, -1.9)
  headSpotL.target.position.set(-0.7, 0.15, -24)
  headSpotR.target.position.set(0.7, 0.15, -24)
  carContainer.add(headSpotL, headSpotL.target, headSpotR, headSpotR.target)

  // Soft grounded contact shadow underneath the car
  const shadowGeo = new T.PlaneGeometry(2.5, 5.1)
  const shadowCanvas = document.createElement('canvas')
  shadowCanvas.width = 64; shadowCanvas.height = 128
  const sctx = shadowCanvas.getContext('2d')!
  const grad = sctx.createRadialGradient(32, 64, 6, 32, 64, 58)
  grad.addColorStop(0, 'rgba(0,0,0,0.62)')
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  sctx.fillStyle = grad
  sctx.fillRect(0, 0, 64, 128)
  const contactShadow = new T.Mesh(
    shadowGeo,
    new T.MeshBasicMaterial({ map: new T.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false })
  )
  contactShadow.rotation.x = -Math.PI / 2
  contactShadow.position.y = 0.03
  carContainer.add(contactShadow)

  // Tire drift smoke system (rear left & rear right billowing puffs)
  interface SmokePuff { mesh: T.Mesh; vx: number; vy: number; vz: number; age: number; life: number }
  const smokePuffs: SmokePuff[] = []
  const smokeGeo = new T.PlaneGeometry(0.95, 0.95)
  const smCanvas = document.createElement('canvas')
  smCanvas.width = 64; smCanvas.height = 64
  const smCtx = smCanvas.getContext('2d')!
  const smGrad = smCtx.createRadialGradient(32, 32, 4, 32, 32, 30)
  smGrad.addColorStop(0, 'rgba(235, 240, 245, 0.52)')
  smGrad.addColorStop(0.55, 'rgba(220, 226, 232, 0.24)')
  smGrad.addColorStop(1, 'rgba(220, 226, 232, 0)')
  smCtx.fillStyle = smGrad
  smCtx.fillRect(0, 0, 64, 64)
  const smokeTex = new T.CanvasTexture(smCanvas)
  let smokeTimer = 0
  function emitSmoke(wx: number, wy: number, wz: number, intensity: number) {
    if (smokePuffs.length > 75) return
    const mat = new T.MeshBasicMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: Math.min(0.65, intensity) })
    const mesh = new T.Mesh(smokeGeo, mat)
    mesh.position.set(wx + (Math.random() - 0.5) * 0.25, wy + 0.18, wz + (Math.random() - 0.5) * 0.25)
    scene.add(mesh)
    smokePuffs.push({
      mesh,
      vx: (Math.random() - 0.5) * 1.4,
      vy: 0.75 + Math.random() * 0.95,
      vz: (Math.random() - 0.5) * 1.4,
      age: 0,
      life: 0.75 + Math.random() * 0.45
    })
  }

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

  const raycaster = new T.Raycaster()
  const down = new T.Vector3(0, -1, 0)
  const trackTopY = new T.Box3().setFromObject(track).max.y + 200
  const trackSize = new T.Box3().setFromObject(track).getSize(new T.Vector3())

  function chunksAt(x: number, z: number): T.Mesh[] {
    const out: T.Mesh[] = []
    for (let i = 0; i < driveChunks.length; i++) {
      const c = driveChunks[i]
      if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ) out.push(c.mesh)
    }
    return out
  }

  function findFlatSurface(x: number, z: number, fromY = trackTopY): { y: number; mesh: T.Object3D } | null {
    const targets = chunksAt(x, z)
    if (!targets.length) return null
    raycaster.set(new T.Vector3(x, fromY, z), down)
    const hits = raycaster.intersectObjects(targets, false)
    for (const h of hits) {
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new T.Vector3(0, 1, 0)
      if (Math.abs(n.y) > 0.84) return { y: h.point.y, mesh: h.object }
    }
    return null
  }

  function sampleRoadGround(x: number, z: number, currentY: number): number | null {
    const targets = chunksAt(x, z)
    if (!targets.length) return null
    raycaster.set(new T.Vector3(x, currentY + 3.2, z), down)
    const hits = raycaster.intersectObjects(targets, false)
    for (const h of hits) {
      if (Math.abs(h.point.y - currentY) > 1.8) continue
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new T.Vector3(0, 1, 0)
      if (Math.abs(n.y) > 0.78) return h.point.y
    }
    return null
  }

  // Raycast returning wall normal so the car smoothly slides off pillars/curbs instead of ever getting stuck
  function hitWallNormal(x: number, y: number, z: number, dirX: number, dirZ: number, maxDist: number): { nx: number; nz: number } | null {
    const targets = chunksAt(x + dirX * maxDist * 0.5, z + dirZ * maxDist * 0.5)
    if (!targets.length) return null
    raycaster.set(new T.Vector3(x, y + 0.9, z), new T.Vector3(dirX, 0, dirZ).normalize())
    raycaster.far = maxDist
    const hits = raycaster.intersectObjects(targets, false)
    raycaster.far = Infinity
    for (const h of hits) {
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new T.Vector3(0, 1, 0)
      if (Math.abs(n.y) < 0.55) {
        const len = Math.hypot(n.x, n.z) || 1
        return { nx: n.x / len, nz: n.z / len }
      }
    }
    return null
  }
  function hitWall(x: number, y: number, z: number, dirX: number, dirZ: number, maxDist: number): boolean {
    return hitWallNormal(x, y, z, dirX, dirZ, maxDist) !== null
  }

  // Check that a candidate spot has open sky above, dark asphalt surface, AND a clear driving runway
  const upVec = new T.Vector3(0, 1, 0)
  function hasClearRunway(x: number, y: number, z: number, dirX: number, dirZ: number): boolean {
    // Open sky check (rejects inside tunnels / under roofs)
    raycaster.set(new T.Vector3(x, y + 1.2, z), upVec)
    raycaster.far = 22
    const overhead = raycaster.intersectObjects(chunksAt(x, z), false)
    raycaster.far = Infinity
    if (overhead.length > 0) return false
    // Clear straight ahead & behind (rejects rooftops, tiny ledges, and walls)
    if (hitWall(x, y, z, dirX, dirZ, 12)) return false
    if (hitWall(x, y, z, -dirX, -dirZ, 10)) return false
    // Ground continuity ahead (rejects edges/cliffs/building roofs!)
    const aheadY = sampleRoadGround(x + dirX * 8, z + dirZ * 8, y)
    const backY = sampleRoadGround(x - dirX * 8, z - dirZ * 8, y)
    return aheadY !== null && backY !== null && Math.abs(aheadY - y) < 1.8 && Math.abs(backY - y) < 1.8
  }

  // Spawn strictly on a verified, flat, open-sky paved alpine road with clear runway
  let carX = 0, carZ = 0, carY = 0, spawnYaw = 0
  let found: { y: number; mesh: T.Object3D } | null = null
  const valleyMaxY = new T.Box3().setFromObject(track).max.y
  const valleyMinY = new T.Box3().setFromObject(track).min.y
  // Use robust valley percentiles so we target the village street (not sky/backdrop or mountain peak)
  const yP10 = ys[Math.floor(ys.length * 0.1)] ?? valleyMinY
  const yP65 = ys[Math.floor(ys.length * 0.65)] ?? valleyMaxY
  const maxRoadY = yP65 + (yP65 - yP10) * 0.25

  for (const cand of roadCandidates) {
    const { center: rc, size: rs, box: rb } = cand
    if (rb.min.y > maxRoadY) continue
    const axisYaw = rs.x > rs.z ? Math.PI / 2 : 0
    const dirX = -Math.sin(axisYaw), dirZ = -Math.cos(axisYaw)
    const offsets: [number, number][] = [[0, 0], [rs.x * 0.16, 0], [-rs.x * 0.16, 0], [0, rs.z * 0.16], [0, -rs.z * 0.16]]
    for (const [ox, oz] of offsets) {
      const tx = rc.x + ox, tz = rc.z + oz
      const hit = findFlatSurface(tx, tz, rb.max.y + 18)
      if (hit && hit.mesh === cand.mesh && hit.y < maxRoadY && hasClearRunway(tx, hit.y, tz, dirX, dirZ)) {
        carX = tx; carZ = tz; found = hit; spawnYaw = axisYaw
        break
      }
    }
    if (found) break
  }

  // Fallback: scan flat low-elevation valley surfaces with a verified clear runway
  if (!found) {
    const maxR = Math.max(trackSize.x, trackSize.z) * 0.35
    const stepR = Math.max(12, maxR / 18)
    outer: for (let r = 0; r <= maxR; r += stepR) {
      const samples = r === 0 ? 1 : 24
      for (let a = 0; a < samples; a++) {
        const tx = Math.cos((a / samples) * Math.PI * 2) * r
        const tz = Math.sin((a / samples) * Math.PI * 2) * r
        const hit = findFlatSurface(tx, tz)
        if (!hit || hit.y > maxRoadY) continue
        for (const testYaw of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
          const dx = -Math.sin(testYaw), dz = -Math.cos(testYaw)
          if (hasClearRunway(tx, hit.y, tz, dx, dz)) {
            carX = tx; carZ = tz; found = hit; spawnYaw = testYaw
            break outer
          }
        }
      }
    }
  }
  if (found) carY = found.y + 0.04

  const spawnOrigin = { x: carX, y: carY, z: carZ, yaw: spawnYaw }
  let lastSafe = { x: carX, y: carY, z: carZ }
  let yaw = spawnYaw
  let speed = 0
  let sideways = 0
  let throttleRamp = 0
  let wheelSpin = 0
  let driftPts = 0
  let totalDriftM = 0
  let elapsedSec = 0
  let rpmLive = 935
  let boostLive = 0
  let nitroActiveSec = 0
  let nitroCooldownSec = 0
  let nitroHeld = false
  let prevGear = 1
  let shiftTimer = 0
  let afterfireAge = 0
  let afterfireStrength = 0
  let camMode: 'chase' | 'close' | 'bumper' = 'chase'
  let weather: WeatherId = sel.weather

  function setCarHeadlights(level: number) {
    activeGLB?.setHeadlights(level)
    activeRig?.setHeadlights(level)
    const beam = level >= 1.1 ? level * 14 : level >= 0.9 ? level * 6 : 0
    headSpotL.intensity = beam
    headSpotR.intensity = beam
  }

  function applyWeather() {
    const label = WEATHER_MODES.find(w => w.id === weather)?.label ?? 'Clear'
    if (weatherBtn) weatherBtn.textContent = label
    document.body.classList.toggle('weather-rain', weather === 'rain')
    document.body.classList.toggle('weather-night', weather === 'night')
    if (weather === 'sunset') {
      scene.background = new T.Color(0xc26e4a); fog.color.setHex(0xbf7a5c); fog.density = 0.0011; sun.color.setHex(0xff8e47); sun.intensity = 2.2; hemi.intensity = 0.85; setCarHeadlights(0.95)
    } else if (weather === 'night') {
      scene.background = new T.Color(0x090f1d); fog.color.setHex(0x0a1020); fog.density = 0.0016; sun.color.setHex(0x7ca2e0); sun.intensity = 0.65; hemi.intensity = 0.35; setCarHeadlights(1.85)
    } else if (weather === 'fog') {
      scene.background = new T.Color(0xa6b2be); fog.color.setHex(0xa6b2be); fog.density = 0.0036; sun.color.setHex(0xeef3f8); sun.intensity = 1.65; hemi.intensity = 1.1; setCarHeadlights(1.15)
    } else if (weather === 'rain') {
      scene.background = new T.Color(0x526474); fog.color.setHex(0x526474); fog.density = 0.0024; sun.color.setHex(0xb8ccd8); sun.intensity = 1.35; hemi.intensity = 0.9; setCarHeadlights(1.3)
    } else {
      scene.background = new T.Color(0x8fb8e0); fog.color.setHex(0xb8d0e8); fog.density = 0.00048; sun.color.setHex(0xfff1d6); sun.intensity = 1.65; hemi.intensity = 0.65; setCarHeadlights(0.35)
    }
  }
  applyWeather()

  title.textContent = 'White Mountain'
  subtitle.textContent = `${spec.brand} ${spec.name}  ·  Alpine Pass`
  status.textContent = `${spec.brand} ${spec.name}`
  if (camBtn) camBtn.textContent = 'Chase'

  const keys = new Set<string>()
  const events = new AbortController()
  const opts = { signal: events.signal }

  window.addEventListener('keydown', e => {
    keys.add(e.code)
    if (e.code === 'KeyG' && !e.repeat) { cleanup(); onOpenGarage() }
    else if (e.code === 'KeyV' && !e.repeat) {
      camMode = camMode === 'chase' ? 'close' : camMode === 'close' ? 'bumper' : 'chase'
      if (camBtn) camBtn.textContent = camMode === 'chase' ? 'Chase' : camMode === 'close' ? 'Close' : 'Bumper'
    } else if (e.code === 'KeyT' && !e.repeat) {
      const idx = WEATHER_MODES.findIndex(w => w.id === weather)
      weather = WEATHER_MODES[(idx + 1) % WEATHER_MODES.length].id
      setSelection({ weather })
      applyWeather()
    } else if (e.code === 'KeyR' && !e.repeat) {
      carX = spawnOrigin.x; carY = spawnOrigin.y; carZ = spawnOrigin.z; yaw = spawnOrigin.yaw
      speed = 0; sideways = 0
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
  garageHud?.addEventListener('click', () => { cleanup(); onOpenGarage() }, opts)

  // Multiplayer remote 3D cars with floating name sprites & car-to-car collision
  interface RemoteCarEntry {
    group: T.Group
    carId: CarId
    glb?: LoadedGLBCar
    rig?: CarRig
    targetPos: T.Vector3
    targetYaw: number
  }
  const remoteCars = new Map<string, RemoteCarEntry>()
  function createNameSprite(name: string, slot: number): T.Sprite {
    const canvas = document.createElement('canvas')
    canvas.width = 256; canvas.height = 64
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'rgba(10, 14, 20, 0.82)'
    ctx.beginPath(); ctx.roundRect(12, 10, 232, 44, 10); ctx.fill()
    ctx.strokeStyle = slot === 0 ? '#e1262d' : '#ffbd38'
    ctx.lineWidth = 3; ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.font = '800 24px system-ui, "Segoe UI", sans-serif'
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(`P${slot + 1} · ${name.slice(0, 12)}`, 128, 33)
    const tex = new T.CanvasTexture(canvas)
    tex.colorSpace = T.SRGBColorSpace
    const sprite = new T.Sprite(new T.SpriteMaterial({ map: tex, depthTest: false, transparent: true }))
    sprite.scale.set(3.4, 0.85, 1)
    sprite.position.set(0, 2.35, 0)
    sprite.renderOrder = 10
    return sprite
  }
  function disposeRemote(entry: RemoteCarEntry) {
    scene.remove(entry.group)
    entry.glb?.dispose()
    entry.rig?.dispose()
  }

  let disposed = false
  function cleanup() {
    if (disposed) return
    disposed = true
    cancelF1Lights()
    events.abort()
    renderer.setAnimationLoop(null)
    remoteCars.forEach(disposeRemote)
    remoteCars.clear()
    audio.update(undefined, 0, 1, [])
    activeGLB?.dispose()
    activeRig?.dispose()
    renderer.dispose()
  }

  const minimapTrack = {
    pts: roadCandidates.map(c => ({ x: c.center.x, z: c.center.z })),
    minX: Math.min(...roadCandidates.map(c => c.center.x), -100),
    maxX: Math.max(...roadCandidates.map(c => c.center.x), 100),
    minZ: Math.min(...roadCandidates.map(c => c.center.z), -100),
    maxZ: Math.max(...roadCandidates.map(c => c.center.z), 100),
    scaleToMeters: 1
  }

  loading.style.setProperty('--ready', '1')
  if (loading.isConnected) loading.remove()
  if (startLightsActive) {
    startF1Lights()
  }

  let last = performance.now()
  const handling = spec.handling
  const topSpeedMS = 74 * handling.topSpeedScale
  const accel = 7.5 * handling.powerScale

  renderer.setAnimationLoop(now => {
    if (disposed) return
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
    last = now
    elapsedSec += dt

    const locked = startLightsActive && isLaunchLocked()
    const throttle = locked ? 0 : keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0
    const brake = locked ? 0 : keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0
    const left = keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0
    const right = keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0
    const handbrake = locked ? true : keys.has('Space')
    const nitroPressed = !locked && (keys.has('ShiftLeft') || keys.has('ShiftRight'))
    const steer = right - left

    // Exact Mount Fuji nitro burst (2 s duration / 5 s cooldown)
    const freshNitro = nitroPressed && !nitroHeld
    nitroHeld = nitroPressed
    const nitroAllowed = nitroPressed && !brake && speed >= 0
    if (nitroActiveSec > 0 && (!nitroAllowed || nitroActiveSec >= nitroDuration)) {
      nitroActiveSec = 0
      nitroCooldownSec = nitroCooldown
    }
    if (nitroCooldownSec > 0) nitroCooldownSec = Math.max(0, nitroCooldownSec - dt)
    const nitro = nitroCooldownSec <= 0 && nitroAllowed && (freshNitro || nitroActiveSec > 0)
    if (nitro) nitroActiveSec += dt

    if (throttle) {
      // Progressive launch: the longer you hold W, the smoother and stronger it pulls
      throttleRamp = Math.min(1, throttleRamp + dt * 0.72)
      const curve = 0.45 + 0.55 * throttleRamp
      const speedFactor = 1 - 0.35 * T.MathUtils.clamp(Math.abs(speed) / topSpeedMS, 0, 1)
      speed += (accel * curve * speedFactor + (nitro ? 14 * (1 - T.MathUtils.smoothstep(speed, 30, 52)) : 0)) * dt
    } else {
      throttleRamp = Math.max(0, throttleRamp - dt * 2.5)
    }
    if (brake) {
      // S is dedicated to reverse (Space handles handbrake)
      speed = Math.max(-22, speed - 18 * handling.brakeScale * dt)
    }
    if (!throttle && !brake) speed *= Math.exp(-0.62 * dt)
    if (handbrake) speed *= Math.exp(-1.15 * dt)
    speed = T.MathUtils.clamp(speed, -22, topSpeedMS)

    const steerRate = (handbrake ? 2.15 : 1.55) * handling.steerScale * Math.min(1, Math.abs(speed) / 8)
    yaw -= steer * steerRate * (speed >= -0.2 ? 1 : -1) * dt

    // Tighter, planted grip (low slip unless handbraking)
    const slideTarget = handbrake ? steer * Math.abs(speed) * 0.34 : steer * Math.abs(speed) * 0.08
    sideways = T.MathUtils.lerp(sideways, slideTarget, dt * (handbrake ? 4.0 : 6.8))

    const sin = Math.sin(yaw), cos = Math.cos(yaw)
    const dx = (-sin * speed + cos * sideways) * dt
    const dz = (-cos * speed - sin * sideways) * dt
    const nextX = carX + dx
    const nextZ = carZ + dz

    // Smooth directional wall-slide collision so the car never gets stuck on pillars, curbs, or walls.
    // Reversing or steering away from an obstacle is ALWAYS unrestricted.
    const moveDirLen = Math.hypot(dx, dz)
    let targetX = nextX
    let targetZ = nextZ
    let blockedWall = false
    if (moveDirLen > 0.005) {
      const mnx = dx / moveDirLen
      const mnz = dz / moveDirLen
      const wall = hitWallNormal(carX, carY, carZ, mnx, mnz, 1.9 + moveDirLen)
      if (wall) {
        blockedWall = true
        // Remove only the velocity component going INTO the wall and slide freely along the tangent
        const dot = dx * wall.nx + dz * wall.nz
        if (dot < 0) {
          const slideX = dx - wall.nx * dot
          const slideZ = dz - wall.nz * dot
          // Nudge gently away from the wall face so we never clip or lock against pillars
          targetX = carX + slideX + wall.nx * 0.06
          targetZ = carZ + slideZ + wall.nz * 0.06
          speed *= 0.78
          sideways *= 0.4
        }
      }
    }
    const nextGround = sampleRoadGround(targetX, targetZ, carY)

    if (nextGround !== null && Math.abs(nextGround - carY) < 1.85) {
      carX = targetX
      carZ = targetZ
      carY = T.MathUtils.lerp(carY, nextGround + 0.04, Math.min(1, dt * 16))
      if (!blockedWall) lastSafe = { x: carX, y: carY, z: carZ }
    } else if (!blockedWall) {
      // Gently return onto last safe road point only if leaving the road edge completely
      carX = T.MathUtils.lerp(carX, lastSafe.x, 0.35)
      carZ = T.MathUtils.lerp(carZ, lastSafe.z, 0.35)
      carY = T.MathUtils.lerp(carY, lastSafe.y, 0.5)
      speed *= 0.55
      sideways *= 0.25
    }

    // Multiplayer sync + live remote 3D cars + solid car-to-car collision + radar
    let carHit = false
    if (mp.active) {
      mp.sendState({
        name: localStorage.getItem('dfs-driver-name') || 'Driver',
        carId: spec.id,
        x: carX,
        y: carY,
        z: carZ,
        yaw,
        speed,
        steer,
        braking: brake > 0 || handbrake,
        lap: 1,
        driftPts: Math.round(driftPts)
      })
      const remotes = mp.getRemotes()
      const activeIds = new Set(remotes.map(r => r.id))
      for (const [id, entry] of remoteCars) {
        if (!activeIds.has(id)) {
          disposeRemote(entry)
          remoteCars.delete(id)
        }
      }
      const alpha = Math.min(1, dt * 12)
      for (const r of remotes) {
        let entry = remoteCars.get(r.id)
        if (!entry || entry.carId !== r.carId) {
          if (entry) disposeRemote(entry)
          const group = new T.Group()
          group.scale.setScalar(1.0)
          group.position.set(r.x, r.y, r.z)
          group.rotation.y = r.yaw
          group.add(createNameSprite(r.name, r.slot))
          scene.add(group)
          entry = { group, carId: r.carId, targetPos: new T.Vector3(r.x, r.y, r.z), targetYaw: r.yaw }
          remoteCars.set(r.id, entry)
          const currentEntry = entry
          void tryLoadGLBCar(r.carId, undefined).then(glb => {
            if (remoteCars.get(r.id) !== currentEntry) { glb?.dispose(); return }
            if (glb) { glb.setHeadlights(0.85); currentEntry.glb = glb; currentEntry.group.add(glb.group) }
            else { const rig = createCarModel(r.carId); rig.setHeadlights(0.85); currentEntry.rig = rig; currentEntry.group.add(rig.group) }
          })
        }
        entry.targetPos.set(r.x, r.y, r.z)
        entry.targetYaw = r.yaw
        entry.group.position.lerp(entry.targetPos, alpha)
        let diff = entry.targetYaw - entry.group.rotation.y
        while (diff > Math.PI) diff -= Math.PI * 2
        while (diff < -Math.PI) diff += Math.PI * 2
        entry.group.rotation.y += diff * alpha
        entry.glb?.setBraking(r.braking, r.speed)
        entry.rig?.setBraking(r.braking, r.speed)

        // Solid car-to-car collision bounce
        const cdx = carX - entry.group.position.x
        const cdz = carZ - entry.group.position.z
        const dist = Math.hypot(cdx, cdz)
        if (dist > 0.01 && dist < 2.9) {
          const push = (2.9 - dist) * 0.55
          carX += (cdx / dist) * push
          carZ += (cdz / dist) * push
          speed *= 0.72
          carHit = true
        }
      }
    } else if (remoteCars.size > 0) {
      remoteCars.forEach(disposeRemote)
      remoteCars.clear()
    }
    updateMinimap(
      { x: carX, z: carZ, yaw, slot: mp.active ? mp.slot : 0 },
      mp.active ? mp.getRemotes() : [],
      minimapTrack
    )

    wheelSpin -= (speed * dt) / 0.34
    carContainer.position.set(carX, carY, carZ)
    const pitch = T.MathUtils.clamp((throttle - brake) * 0.025, -0.04, 0.04)
    const roll = T.MathUtils.clamp(-sideways * 0.008 - steer * Math.min(1, Math.abs(speed) / 25) * 0.022, -0.06, 0.06)
    carContainer.rotation.set(pitch, yaw, roll)

    const isBraking = brake > 0 || handbrake
    activeGLB?.setBraking(isBraking, speed)
    activeGLB?.setWheels(wheelSpin, wheelSpin, -steer * 0.42)
    activeGLB?.setExhaustGlow(nitro ? 1 : afterfireStrength)
    activeRig?.setBraking(isBraking, speed)
    activeRig?.setExhaustGlow(nitro ? 1 : afterfireStrength)

    // Emit rear tire drift smoke on slides, handbrake, or nitro launches
    const slipSpeed = Math.abs(sideways)
    const smoking = (slipSpeed > 1.4 && Math.abs(speed) > 5) || (handbrake && Math.abs(speed) > 4) || (nitro && throttle > 0 && Math.abs(speed) < 26)
    smokeTimer -= dt
    if (smoking && smokeTimer <= 0) {
      smokeTimer = 0.032
      const rearDist = 1.65
      const trackHalf = 0.68
      const rCenterX = carX + sin * rearDist
      const rCenterZ = carZ + cos * rearDist
      emitSmoke(rCenterX + cos * trackHalf, carY, rCenterZ - sin * trackHalf, 0.45 + Math.min(0.25, slipSpeed * 0.03))
      emitSmoke(rCenterX - cos * trackHalf, carY, rCenterZ + sin * trackHalf, 0.45 + Math.min(0.25, slipSpeed * 0.03))
    }
    for (let i = smokePuffs.length - 1; i >= 0; i--) {
      const p = smokePuffs[i]
      p.age += dt
      if (p.age >= p.life) {
        scene.remove(p.mesh)
        ;(p.mesh.material as T.Material).dispose()
        smokePuffs.splice(i, 1)
        continue
      }
      const frac = p.age / p.life
      p.mesh.position.x += p.vx * dt
      p.mesh.position.y += p.vy * dt
      p.mesh.position.z += p.vz * dt
      p.mesh.scale.setScalar(0.8 + frac * 2.5)
      p.mesh.lookAt(camera.position)
      ;(p.mesh.material as T.MeshBasicMaterial).opacity = (1 - frac) * 0.46
    }

    // Live engine, exhaust, turbo & tire sound matched to Mount Fuji
    const kmh = Math.round(Math.abs(speed) * 3.6)
    const reversing = brake > 0 || speed < -0.5
    const gearNum = reversing ? 0 : Math.min(6, Math.max(1, Math.floor(kmh / 45) + 1))
    if (gearNum !== prevGear) {
      if (gearNum > prevGear && prevGear > 0 && throttle > 0.7 && boostLive > 0.6) {
        afterfireAge = 0
        afterfireStrength = boostLive
      }
      prevGear = gearNum
      shiftTimer = 0.16
    }
    shiftTimer = Math.max(0, shiftTimer - dt)
    if (afterfireStrength > 0) {
      afterfireAge += dt
      if (afterfireAge >= 0.42) afterfireStrength = 0
    }
    const gearBase = gearNum > 0 ? (gearNum - 1) * 45 : 0
    const rpmTarget = locked && (keys.has('KeyW') || keys.has('ArrowUp'))
      ? 4800
      : 935 + Math.min(7200, Math.abs(kmh - gearBase) * 125 + throttle * 1100)
    rpmLive = T.MathUtils.lerp(rpmLive, rpmTarget, Math.min(1, dt * 12))
    const boostTarget = nitro ? 1 : T.MathUtils.smoothstep(rpmLive, 2100, 5200) * throttle * 0.85 * handling.boostScale
    boostLive = T.MathUtils.lerp(boostLive, boostTarget, Math.min(1, dt * (boostTarget > boostLive ? 6 : 9)))

    const simCar = {
      x: carX,
      z: carZ,
      s: 0,
      yaw,
      forward: speed,
      sideways,
      rpm: rpmLive,
      gas: throttle,
      gear: gearNum,
      shiftTime: shiftTimer,
      boost: boostLive,
      lift: 0,
      nitroTicks: nitro ? 10 : 0,
      cooldownTicks: nitroCooldownSec > 0 ? 10 : 0,
      nitroHeld,
      afterfireAge,
      afterfireStrength,
      lock: handbrake ? 1 : 0,
      skid: Math.min(1, slipSpeed / 9),
      impact: blockedWall || carHit ? 0.85 : 0,
      articulation: 0.2
    } as unknown as Car
    audio.update(simCar, 0.25, 1, [])
    if (slipSpeed > 2.2 && Math.abs(speed) > 8) {
      driftPts += slipSpeed * dt * 18
      totalDriftM += slipSpeed * dt
      status.textContent = `Drift · ${Math.round(Math.atan2(slipSpeed, Math.abs(speed)) * 57.3)}°`
    } else {
      status.textContent = locked ? 'Hold for Green!' : handbrake ? 'Handbrake' : reversing ? 'Reverse' : `${spec.brand} ${spec.name}`
    }

    // Chase camera calibrated to the 1.0x car scale with strict floor clamp
    const speedFrac = T.MathUtils.clamp(kmh / 260, 0, 1)
    if (camMode === 'bumper') {
      camera.position.set(carX - sin * 2.45, carY + 1.12, carZ - cos * 2.45)
      camera.lookAt(carX - sin * 28, carY + 0.9, carZ - cos * 28)
      camera.fov = 66 + speedFrac * 12
    } else {
      const dist = camMode === 'close' ? 4.6 : 5.9
      const height = camMode === 'close' ? 1.62 : 2.18
      const desired = new T.Vector3(carX + sin * dist, carY + height, carZ + cos * dist)
      camera.position.lerp(desired, Math.min(1, dt * 9))
      if (camera.position.y < carY + 1.05) camera.position.y = carY + 1.05
      camera.lookAt(carX - sin * 3.8, carY + 0.85, carZ - cos * 3.8)
      camera.fov = 56 + speedFrac * 12
    }
    camera.updateProjectionMatrix()

    updateInstruments(simCar, brake)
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
