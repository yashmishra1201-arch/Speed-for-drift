import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { USDZLoader } from 'three/addons/loaders/USDZLoader.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { type CarId, type PaintOption, getVehicle } from './vehicles.ts'

// Expected 3D model file path per vehicle inside `public/models/` (supports .glb, .usdz, and .fbx).
export const GLB_PATHS: Partial<Record<CarId, string>> = {
  'porsche-911': '/models/porsche-911-full.glb',
  'nissan-gtr-r35': '/models/gtr/FINAL_MODEL_JRM.fbx',
  'toyota-gr-supra': '/models/ford-gt40.glb',
  'bmw-m4': '/models/bmw-m2/FINAL_MODEL.fbx',
  'lamborghini-huracan': '/models/mazda-787b.glb'
}

export interface LoadedGLBCar {
  group: T.Group
  wheels: T.Object3D[]
  uprights: T.Object3D[]
  chassis: T.Object3D
  setPaint(paint: PaintOption): void
  setCustomPaint(hex: number): void
  setHeadlights(intensity: number): void
  setBraking(braking: boolean, speed?: number): void
  setExhaustGlow(intensity: number): void
  setWheels(frontSpin: number, rearSpin: number, steer: number): void
  dispose(): void
}

// Per-model orientation offset (raw GLB/FBX forward axis -> Fuji Drift -Z forward)
const FORWARD_YAW: Partial<Record<CarId, number>> = {
  'porsche-911': Math.PI,
  'nissan-gtr-r35': Math.PI,
  'toyota-gr-supra': Math.PI,
  'bmw-m4': Math.PI,
  'lamborghini-huracan': Math.PI
}

const loader = new GLTFLoader()
const usdzLoader = new USDZLoader()
const fbxLoader = new FBXLoader()
const inflightBytes = new Map<string, Promise<ArrayBuffer | null>>()
const parsedCache = new Map<CarId, Promise<T.Group | null>>()
const progressListeners = new Map<string, Set<(pct: number) => void>>()
const lastProgress = new Map<string, number>()
const CACHE_NAME = 'fuji-drift-glb-v3'

function addProgressListener(key: string, cb?: (pct: number) => void): () => void {
  if (!cb) return () => {}
  let set = progressListeners.get(key)
  if (!set) {
    set = new Set()
    progressListeners.set(key, set)
  }
  set.add(cb)
  const prev = lastProgress.get(key)
  if (prev !== undefined && prev > 0) cb(prev)
  return () => {
    set?.delete(cb)
  }
}

function emitProgress(key: string, pct: number) {
  lastProgress.set(key, pct)
  progressListeners.get(key)?.forEach(fn => fn(pct))
}

// Download with streaming progress, avoiding triple RAM copies on large GLBs (e.g. 59 MB Porsche).
// Huge files (> 25 MB) rely on the immutable HTTP cache header in vercel.json instead of Cache.put().
async function fetchGLBBytes(url: string, onProgress?: (pct: number) => void): Promise<ArrayBuffer | null> {
  const detach = addProgressListener(url, onProgress)
  if (inflightBytes.has(url)) {
    try {
      return await inflightBytes.get(url)!
    } finally {
      detach()
    }
  }
  const job = (async () => {
    const cache = typeof caches !== 'undefined' ? await caches.open(CACHE_NAME).catch(() => undefined) : undefined
    const cached = await cache?.match(url).catch(() => undefined)
    if (cached) {
      emitProgress(url, 100)
      return await cached.arrayBuffer()
    }
    const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8
    const CHUNK = 4 * 1024 * 1024 // 4 MB parallel resumable chunks (zero compression, full resolution)
    const CONCURRENCY = 6
    try {
      // Probe total byte length & range support with a tiny 1-byte Range GET (also works where HEAD fails)
      const probe = await fetch(url, { headers: { Range: 'bytes=0-0' }, priority: 'high' })
      if (!probe.ok) return null
      const contentType = probe.headers.get('Content-Type') ?? ''
      if (contentType.includes('text/html')) return null
      const cr = probe.headers.get('Content-Range') ?? ''
      const m = cr.match(/\/(\d+)$/)
      const total = m ? Number(m[1]) : Number(probe.headers.get('Content-Length') ?? 0)
      let ab: ArrayBuffer

      if (probe.status === 206 && total > CHUNK) {
        const out = new Uint8Array(total)
        const ranges: Array<[number, number]> = []
        for (let offset = 0; offset < total; offset += CHUNK) {
          ranges.push([offset, Math.min(total - 1, offset + CHUNK - 1)])
        }
        let nextIdx = 0
        let downloaded = 0
        let failed = false

        const worker = async () => {
          while (!failed) {
            const idx = nextIdx++
            if (idx >= ranges.length) return
            const [offset, end] = ranges[idx]
            let gotChunk = false
            for (let attempt = 0; attempt < 4; attempt++) {
              try {
                const r = await fetch(url, {
                  headers: { Range: `bytes=${offset}-${end}` },
                  priority: 'high'
                })
                if (!r.ok) continue
                const part = new Uint8Array(await r.arrayBuffer())
                if (part.byteLength === 0) continue
                out.set(part.subarray(0, Math.min(part.byteLength, total - offset)), offset)
                downloaded += part.byteLength
                gotChunk = true
                emitProgress(url, Math.min(99, Math.round((downloaded / total) * 100)))
                break
              } catch (err) {
                console.warn(`Chunk ${offset}-${end} attempt ${attempt + 1} failed for ${url}:`, err)
              }
            }
            if (!gotChunk) {
              failed = true
              return
            }
          }
        }

        const workers = Array.from({ length: Math.min(CONCURRENCY, ranges.length) }, () => worker())
        await Promise.all(workers)
        if (failed) return null
        ab = out.buffer
      } else {
        // Fallback single-shot fetch for small files or servers without 206 Range support
        const res = await fetch(url, { priority: 'high' })
        if (!res.ok) return null
        ab = await res.arrayBuffer()
      }

      // Persist finished bytes into Cache Storage (zero res.clone() RAM spike during download)
      // so reloads of ALL cars — including the 59 MB Porsche — are instant on >= 4 GB devices.
      if (cache && (devMem >= 4 || ab.byteLength < 25 * 1024 * 1024)) {
        void cache.put(
          url,
          new Response(ab, {
            headers: {
              'Content-Type': contentType || 'model/gltf-binary',
              'Content-Length': String(ab.byteLength)
            }
          })
        ).catch(() => {})
      }
      emitProgress(url, 100)
      return ab
    } catch (err) {
      console.warn(`Failed to download ${url}:`, err)
      return null
    }
  })().then(res => {
    // Never cache failures so Retry / revisiting a car can recover cleanly.
    if (!res) {
      inflightBytes.delete(url)
      lastProgress.delete(url)
    }
    return res
  })
  inflightBytes.set(url, job)
  try {
    return await job
  } finally {
    detach()
  }
}

// Pre-warm AND pre-parse a vehicle GLB during the intro screen.
export function preloadGLBCar(carId: CarId) {
  return getParsedTemplate(carId)
}

// Sequential background preloader: runs one car at a time (smallest first) after the
// currently viewed car is already on screen, then warms the White Mountain map file.
let bgQueueStarted = false
const bgOrder: CarId[] = ['bmw-m4', 'nissan-gtr-r35', 'toyota-gr-supra', 'lamborghini-huracan', 'porsche-911']

export function preloadAllGLBCars(skipCarId?: CarId) {
  if (bgQueueStarted) return
  bgQueueStarted = true
  void (async () => {
    for (const id of bgOrder) {
      if (id === skipCarId || parsedCache.has(id)) continue
      await getParsedTemplate(id)
    }
    // Warm White Mountain track into HTTP cache at low priority once all cars are ready.
    try {
      const r = await fetch('/models/white-mountain.usdz', { priority: 'low' as RequestPriority })
      if (r.ok) await r.arrayBuffer()
    } catch {
      // Ignore background warm failures; clicking White Mountain will retry normally.
    }
  })()
}

function getParsedTemplate(carId: CarId, onProgress?: (pct: number) => void): Promise<T.Group | null> {
  const url = GLB_PATHS[carId]
  if (!url) return Promise.resolve(null)
  const existing = parsedCache.get(carId)
  if (existing) {
    const detach = addProgressListener(url, onProgress)
    return existing.finally(detach)
  }

  const job = (async () => {
    if (url.toLowerCase().endsWith('.fbx')) {
      const detach = addProgressListener(url, onProgress)
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const fbx = await fbxLoader.loadAsync(url, ev => {
              if (ev.total > 0) {
                emitProgress(url, Math.min(99, Math.round((ev.loaded / ev.total) * 100)))
              }
            })
            emitProgress(url, 100)
            return fbx
          } catch (err) {
            console.warn(`FBX attempt ${attempt + 1} failed for ${url}:`, err)
          }
        }
        return null
      } finally {
        detach()
      }
    }
    const bytes = await fetchGLBBytes(url, onProgress)
    if (!bytes) return null
    if (url.toLowerCase().endsWith('.usdz')) {
      return usdzLoader.parse(bytes)
    }
    const gltf = await loader.parseAsync(bytes, '')
    return gltf.scene
  })()
    .catch(err => {
      console.warn(`Failed to parse model ${url}:`, err)
      return null
    })
    .then(group => {
      // Never cache null failures permanently.
      if (!group) {
        parsedCache.delete(carId)
        lastProgress.delete(url)
      }
      return group
    })
  parsedCache.set(carId, job)
  return job
}

function isBodyMaterial(name: string, meshName = '') {
  const n = name.toLowerCase()
  const m = meshName.toLowerCase()
  const combined = n + ' ' + m
  if (/glass|win|tire|tyre|rim|esr_|brake|disc|caliper|logo|light|lamp|head|tail|drl|turn|rev|stop|seat|leather|carpet|interior|int_|stitch|speaker|cluster|gps|mirror/.test(combined)) {
    return false
  }
  return (
    n === 'ext_body_paint' ||
    n === 'carpaint_flake' ||
    n.includes('body_paint') ||
    n.includes('carpaint') ||
    n.includes('lacquer') ||
    n.includes('body') ||
    n.includes('paint') ||
    n.includes('shell') ||
    m.includes('body') ||
    m.includes('hood') ||
    m.includes('door') ||
    m.includes('bumper') ||
    m.includes('fender') ||
    m.includes('trunk') ||
    m.includes('roof')
  )
}

function isCaliperMaterial(name: string) {
  return name.toLowerCase().includes('caliper')
}

function isGlassMaterial(name: string, meshName = '') {
  const n = name.toLowerCase()
  const m = meshName.toLowerCase()
  const combined = n + ' ' + m
  // Exclude headlight/taillight glass covers so lights stay crystal-clear
  if (/head|tail|hl|tl|lamp|light|red|drl|turn|rev|brake|stop/.test(combined)) return false
  return /glass|window|windshield|win/.test(combined)
}

function isLightMaterial(name: string, kind: 'head' | 'brake') {
  const n = name.toLowerCase()
  return kind === 'head'
    ? n.includes('headlight') || n.includes('frontlight') || n.includes('drl') || n.includes('emissive_bulb') || n.includes('emissive_strip') || n === 'emit'
    : n.includes('tailght') || n.includes('taillight') || n.includes('brake') || n.includes('third_brake') || n.includes('wmit_red') || n.includes('red_glass')
}

function createCustomPlateTexture(text: string): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#050608'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#2c3138'
  ctx.lineWidth = 10
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20)
  ctx.fillStyle = '#f5f7fa'
  ctx.font = '800 84px system-ui, "Segoe UI", Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 6)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.flipY = false
  tex.anisotropy = 4
  return tex
}

function cleanBmwM2Texture(mat: T.MeshStandardMaterial) {
  const img = mat.map?.image as (HTMLImageElement | ImageBitmap | HTMLCanvasElement) | undefined
  if (!img || typeof document === 'undefined') return
  const src = (img as HTMLImageElement).src || ''
  if (!src.includes('car_bmw_m2_special_edition_occ')) return
  const w = (img as HTMLImageElement).naturalWidth || (img as HTMLImageElement).width
  const h = (img as HTMLImageElement).naturalHeight || (img as HTMLImageElement).height
  if (!w || !h) return
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h)
  // Paint over BOTH Asphalt Airborne 8 plates (horizontal front & vertical rear) with clean matte-black plates
  ctx.fillStyle = '#0c0f14'
  ctx.strokeStyle = '#323844'
  ctx.lineWidth = Math.max(2, Math.round(w * 0.004))
  // Horizontal plate (front)
  ctx.fillRect(w * 0.270, h * 0.398, w * 0.175, h * 0.075)
  ctx.strokeRect(w * 0.270, h * 0.398, w * 0.175, h * 0.075)
  // Vertical plate (rear)
  ctx.fillRect(w * 0.278, h * 0.598, w * 0.105, h * 0.118)
  ctx.strokeRect(w * 0.278, h * 0.598, w * 0.105, h * 0.118)
  // Small secondary side-bumper plate decals
  ctx.fillRect(w * 0.252, h * 0.168, w * 0.048, h * 0.070)
  ctx.fillRect(w * 0.315, h * 0.480, w * 0.032, h * 0.048)

  const cleaned = new T.CanvasTexture(canvas)
  cleaned.colorSpace = T.SRGBColorSpace
  cleaned.flipY = mat.map!.flipY
  cleaned.wrapS = mat.map!.wrapS
  cleaned.wrapT = mat.map!.wrapT
  cleaned.anisotropy = 4
  mat.map = cleaned
  // Restore true Alpine White & vibrant BMW M-stripe colors (remove dusty salmon/pink tint)
  mat.color.setHex(0xffffff)
  mat.roughness = 0.22
  mat.metalness = 0.22
  if (mat instanceof T.MeshPhysicalMaterial) {
    mat.clearcoat = 1.0
    mat.clearcoatRoughness = 0.05
  }
  mat.needsUpdate = true
}

export async function tryLoadGLBCar(
  carId: CarId,
  envMap?: T.Texture,
  onProgress?: (pct: number) => void
): Promise<LoadedGLBCar | null> {
  const template = await getParsedTemplate(carId, onProgress)
  if (!template) return null

  // Clone geometry/hierarchy from cached template so subsequent swaps are near-instant!
  // Wrap inside a pivot group before applying FORWARD_YAW so FBXLoader's internal
  // root rotation (e.g. BMW M2) is NEVER corrupted or flipped upside down.
  const modelRoot = template.clone(true)
  const root = new T.Group()
  root.name = `GLBVehicle:${carId}`
  root.add(modelRoot)
  if (FORWARD_YAW[carId]) root.rotation.y = FORWARD_YAW[carId]!

  const paintMats: T.MeshStandardMaterial[] = []
  const caliperMats: T.MeshStandardMaterial[] = []
  const headMats: T.MeshStandardMaterial[] = []
  const brakeMats: T.MeshStandardMaterial[] = []
  const customPlateTex = carId === 'porsche-911' ? createCustomPlateTexture('akshat@31') : null

  root.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    obj.castShadow = true
    obj.receiveShadow = true
    // Clone materials per instance so garage & gameplay colors stay isolated
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map(m => m.clone())
    } else {
      obj.material = obj.material.clone()
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const mat of mats) {
      if (!(mat instanceof T.MeshStandardMaterial)) continue
      // Only assign envMap in the static Garage Showroom (never assign the live driving CubeCamera texture,
      // which creates a WebGL feedback loop during probe.update and blanks the driving canvas!).
      if (envMap && !(envMap as T.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture) {
        mat.envMap = envMap
      } else {
        // In live driving without a CubeCamera envMap, keep metallic PBR materials from crushing to pure black
        // in forest shade while preserving glossy clearcoat reflections from scene sunlight.
        if (mat.metalness > 0.45 && !isGlassMaterial(mat.name, obj.name)) {
          mat.metalness = 0.45
        }
        mat.envMapIntensity = Math.max(mat.envMapIntensity || 1, 1.45)
        if (mat.roughness < 0.24 && !isGlassMaterial(mat.name, obj.name)) {
          mat.roughness = 0.24
        }
      }
      // Lift ultra-dark untextured body paint so cars like the BMW M4 read clearly in shade
      if (isBodyMaterial(mat.name, obj.name) && !mat.map) {
        const luma = 0.2126 * mat.color.r + 0.7152 * mat.color.g + 0.0722 * mat.color.b
        if (luma < 0.14) {
          mat.color.offsetHSL(0, 0, 0.22 - luma * 0.7)
          mat.needsUpdate = true
        }
      }
      if (customPlateTex && (mat.name === 'Wheel_Paint_Red_61' || obj.name === 'Object_1113')) {
        mat.map = customPlateTex
        mat.color.setHex(0xffffff)
        mat.needsUpdate = true
      }
      if (carId === 'bmw-m4') {
        // Restore true Alpine White + Motorsport Blue colors & remove Asphalt Airborne 8 plates
        cleanBmwM2Texture(mat)
        const nameKey = (mat.name + ' ' + obj.name).toLowerCase()
        if (!isGlassMaterial(mat.name, obj.name) && !/tyre|tire|wheel|rim|bottom|carbon|glow/.test(nameKey)) {
          mat.color.setHex(0xffffff)
          mat.roughness = Math.min(mat.roughness, 0.28)
          mat.needsUpdate = true
        }
      }
      if (isBodyMaterial(mat.name, obj.name)) paintMats.push(mat)
      if (isCaliperMaterial(mat.name)) caliperMats.push(mat)
      if (isLightMaterial(mat.name, 'head')) headMats.push(mat)
      if (isLightMaterial(mat.name, 'brake')) brakeMats.push(mat)
      if (carId !== 'lamborghini-huracan' && isGlassMaterial(mat.name, obj.name)) {
        // Deep glossy limo-black window tint so the interior is completely hidden
        mat.color.setHex(0x030508)
        mat.transparent = false
        mat.opacity = 1
        mat.roughness = 0.06
        mat.metalness = 0.25
        mat.depthWrite = true
        if (mat instanceof T.MeshPhysicalMaterial) {
          mat.transmission = 0
          mat.clearcoat = 1
          mat.clearcoatRoughness = 0.03
          mat.envMapIntensity = 2.0
        }
        mat.needsUpdate = true
      }
    }
  })

  // Fallback for USDZ/GLB models whose paint shader uses generic or stripped names
  if (paintMats.length === 0) {
    const seen = new Set<T.MeshStandardMaterial>()
    root.traverse(obj => {
      if (!(obj instanceof T.Mesh)) return
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const mat of mats) {
        if (!(mat instanceof T.MeshStandardMaterial) || seen.has(mat)) continue
        const key = (mat.name + ' ' + obj.name).toLowerCase()
        if (/glass|win|tire|tyre|rim|esr_|brake|disc|caliper|logo|light|lamp|head|tail|drl|turn|rev|stop|seat|leather|carpet|interior|int_|stitch|speaker|cluster|gps|mirror|exhaust|chrome|grill/.test(key)) {
          continue
        }
        if (!mat.map || /tex\.|carpaint|body|paint|carbon/i.test(key)) {
          seen.add(mat)
          paintMats.push(mat)
        }
      }
    })
  }
  console.debug(`[3D Model:${carId}] bound paintMats=${paintMats.length}`, paintMats.map(m => m.name || '(unnamed)'))

  const findPivot = (names: string[]) => {
    for (const name of names) {
      const found = root.getObjectByName(name)
      if (found) return found
    }
    return undefined
  }

  const wheelIds = [
    ['WheelFL', 'WHEEL_LF', 'Wheel_FL', 'wheel_fl', 'x0_wheel_fl_13'],
    ['WheelFR', 'WHEEL_RF', 'Wheel_FR', 'wheel_fr', 'x0_wheel_fr_12'],
    ['WheelRL', 'WHEEL_LR', 'Wheel_RL', 'wheel_rl', 'x0_wheel_bl_30'],
    ['WheelRR', 'WHEEL_RR', 'Wheel_RR', 'wheel_rr', 'x0_wheel_br_27']
  ]
  const uprightIds = [
    ['UprightFL', 'SUSP_LF', 'Upright_FL'],
    ['UprightFR', 'SUSP_RF', 'Upright_FR'],
    ['UprightRL', 'SUSP_LR', 'Upright_RL'],
    ['UprightRR', 'SUSP_RR', 'Upright_RR']
  ]

  const wheels = wheelIds.map(list => findPivot(list)).filter((x): x is T.Object3D => !!x)
  const wheelBaseQuats = wheels.map(w => w.quaternion.clone())
  const spinAxisX = new T.Vector3(1, 0, 0)
  const steerAxisY = new T.Vector3(0, 1, 0)
  const tmpSpinQ = new T.Quaternion()
  const tmpSteerQ = new T.Quaternion()
  const uprights = uprightIds.map(list => findPivot(list)).filter((x): x is T.Object3D => !!x)
  const uprightBaseQuats = uprights.map(u => u.quaternion.clone())
  const chassis = root.getObjectByName('Chassis') ?? root

  // Normalize scale to exact real-world metres so every imported car matches the road
  root.updateMatrixWorld(true)
  const rawBox = new T.Box3().setFromObject(root)
  const rawSize = rawBox.getSize(new T.Vector3())
  const horizMax = Math.max(rawSize.x, rawSize.z)
  const targetLen = getVehicle(carId).lengthM
  if (Number.isFinite(horizMax) && horizMax > 0.01 && Math.abs(horizMax - targetLen) > 0.08) {
    const s = targetLen / horizMax
    root.scale.setScalar(s)
    root.updateMatrixWorld(true)
  }

  // Ground bounding box bottom cleanly onto y = 0 & center horizontally around origin
  const box = new T.Box3().setFromObject(root)
  const center = box.getCenter(new T.Vector3())
  if (Number.isFinite(box.min.y)) {
    root.position.x -= center.x
    root.position.z -= center.z
    root.position.y -= box.min.y
  }

  const group = new T.Group()
  group.add(root)

  // Soft local fill light in live driving mode so shaded forest bends never turn dark cars into silhouettes
  if (!envMap) {
    const fillRear = new T.PointLight(0xdfeaff, 4.2, 8.5, 1.4)
    fillRear.position.set(0, 2.6, 3.8)
    group.add(fillRear)
    const fillTop = new T.PointLight(0xfff6e8, 2.6, 7.5, 1.6)
    fillTop.position.set(0.8, 3.4, -1.6)
    group.add(fillTop)
  }


  return {
    group,
    wheels,
    uprights,
    chassis,
    setPaint(paint: PaintOption) {
      for (const m of paintMats) {
        m.color.setHex(paint.hex)
        m.metalness = paint.metalness
        m.roughness = paint.roughness
        if (m instanceof T.MeshPhysicalMaterial) {
          m.clearcoat = paint.clearcoat
          m.clearcoatRoughness = paint.clearcoatRoughness
        }
      }
      for (const c of caliperMats) {
        c.color.setHex(paint.caliperHex)
      }
    },
    setCustomPaint(hex: number) {
      for (const m of paintMats) {
        m.color.setHex(hex)
        m.metalness = 0.72
        m.roughness = 0.2
        if (m instanceof T.MeshPhysicalMaterial) {
          m.clearcoat = 1
          m.clearcoatRoughness = 0.05
        }
      }
    },
    setHeadlights(intensity: number) {
      for (const m of headMats) {
        m.emissive.setHex(0xf0f6ff)
        m.emissiveIntensity = 0.35 + intensity * 2.5
      }
    },
    setBraking(braking: boolean, speed = 0) {
      const val = braking ? 2.6 : 0.25 + 0.35 * T.MathUtils.smoothstep(Math.abs(speed), 0.7, 11)
      for (const m of brakeMats) {
        m.emissive.setHex(0xff1e24)
        m.emissiveIntensity = val
      }
    },
    setExhaustGlow(_intensity: number) {
      // Handled by Fuji Drift's exhaust afterfire plume shader in gameplay.
    },
    setWheels(frontSpin: number, rearSpin: number, steer: number) {
      for (let i = 0; i < wheels.length; i++) {
        const w = wheels[i]
        const base = wheelBaseQuats[i]
        if (!w || !base) continue
        const spin = i < 2 ? frontSpin : rearSpin
        tmpSpinQ.setFromAxisAngle(spinAxisX, spin)
        if (i < 2 && !uprights[i]) {
          tmpSteerQ.setFromAxisAngle(steerAxisY, steer)
          w.quaternion.copy(base).premultiply(tmpSteerQ).multiply(tmpSpinQ)
        } else {
          w.quaternion.copy(base).multiply(tmpSpinQ)
        }
      }
      for (let i = 0; i < Math.min(2, uprights.length); i++) {
        const u = uprights[i]
        const base = uprightBaseQuats[i]
        if (!u || !base) continue
        tmpSteerQ.setFromAxisAngle(steerAxisY, steer)
        u.quaternion.copy(base).premultiply(tmpSteerQ)
      }
    },
    dispose() {
      // Shared geometry belongs to parsedCache template; only dispose cloned materials!
      group.traverse(obj => {
        if (obj instanceof T.Mesh) {
          if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose())
          else obj.material.dispose()
        }
      })
    }
  }
}
