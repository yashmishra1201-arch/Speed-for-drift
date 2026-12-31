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
  'bmw-m4': '/models/bmw-m4-limited.glb',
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

// Per-model orientation offset (raw GLB forward axis -> Fuji Drift -Z forward)
const FORWARD_YAW: Partial<Record<CarId, number>> = {
  'porsche-911': Math.PI,
  'bmw-m4': Math.PI,
  'lamborghini-huracan': Math.PI
}

const loader = new GLTFLoader()
const usdzLoader = new USDZLoader()
const fbxLoader = new FBXLoader()
const availability = new Map<string, boolean>()
const inflightBytes = new Map<string, Promise<ArrayBuffer | null>>()
const parsedCache = new Map<CarId, Promise<T.Group | null>>()
const CACHE_NAME = 'fuji-drift-glb-v3'

async function modelExists(url: string): Promise<boolean> {
  if (availability.has(url)) return availability.get(url)!
  try {
    const res = await fetch(url, { method: 'HEAD' })
    const ok = res.ok && !(res.headers.get('Content-Type') ?? '').includes('text/html')
    availability.set(url, ok)
    return ok
  } catch {
    availability.set(url, false)
    return false
  }
}

// Download once and persist in Cache Storage so reloads & re-entering the Garage are instant.
async function fetchGLBBytes(url: string): Promise<ArrayBuffer | null> {
  if (inflightBytes.has(url)) return inflightBytes.get(url)!
  const job = (async () => {
    try {
      const ok = await modelExists(url)
      if (!ok) return null
      const cache = typeof caches !== 'undefined' ? await caches.open(CACHE_NAME).catch(() => undefined) : undefined
      const cached = await cache?.match(url).catch(() => undefined)
      if (cached) return await cached.arrayBuffer()
      const res = await fetch(url, { priority: 'high' })
      if (!res.ok) return null
      void cache?.put(url, res.clone()).catch(() => {})
      return await res.arrayBuffer()
    } catch {
      return null
    }
  })()
  inflightBytes.set(url, job)
  return job
}

// Pre-warm AND pre-parse a vehicle GLB during the intro screen.
export function preloadGLBCar(carId: CarId) {
  return getParsedTemplate(carId)
}

// Preload every vehicle GLB in the background so switching cars is instantaneous.
export function preloadAllGLBCars() {
  for (const id of Object.keys(GLB_PATHS) as CarId[]) {
    void getParsedTemplate(id)
  }
}

function getParsedTemplate(carId: CarId): Promise<T.Group | null> {
  const existing = parsedCache.get(carId)
  if (existing) return existing
  const url = GLB_PATHS[carId]
  if (!url) return Promise.resolve(null)

  const job = (async () => {
    if (url.toLowerCase().endsWith('.fbx')) {
      const ok = await modelExists(url)
      if (!ok) return null
      const fbx = await fbxLoader.loadAsync(url)
      return fbx
    }
    const bytes = await fetchGLBBytes(url)
    if (!bytes) return null
    if (url.toLowerCase().endsWith('.usdz')) {
      const group = usdzLoader.parse(bytes.slice(0))
      return group
    }
    const gltf = await loader.parseAsync(bytes.slice(0), '')
    return gltf.scene
  })().catch(err => {
    console.warn(`Failed to parse model ${url}:`, err)
    return null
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

export async function tryLoadGLBCar(
  carId: CarId,
  envMap?: T.Texture
): Promise<LoadedGLBCar | null> {
  const template = await getParsedTemplate(carId)
  if (!template) return null

  // Clone geometry/hierarchy from cached template so subsequent swaps are near-instant!
  const root = template.clone(true)
  root.name = `GLBVehicle:${carId}`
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

  // Mount crisp custom "OMM" rear license plate flush against the actual BMW rear bumper mesh
  if (carId === 'bmw-m4') {
    const ommTex = createCustomPlateTexture('OMM')
    if (ommTex) {
      ommTex.flipY = true
      root.updateMatrixWorld(true)
      const boxNow = new T.Box3().setFromObject(root)
      const size = boxNow.getSize(new T.Vector3())
      const plateMat = new T.MeshStandardMaterial({
        map: ommTex,
        roughness: 0.32,
        metalness: 0.15,
        side: T.DoubleSide
      })
      const plateGeo = new T.PlaneGeometry(0.46, 0.115)
      const rearPlate = new T.Mesh(plateGeo, plateMat)
      rearPlate.name = 'BMW_CustomPlate_OMM'

      // Raycast from behind the car (+Z rear after FORWARD_YAW) onto the exact rear number-plate recess
      const rayY = size.y * 0.54
      const raycaster = new T.Raycaster(
        new T.Vector3(0, rayY, boxNow.max.z + 2),
        new T.Vector3(0, 0, -1)
      )
      const hits = raycaster.intersectObject(root, true)
      if (hits.length > 0) {
        const hit = hits[0]
        rearPlate.position.copy(hit.point)
        rearPlate.position.z += 0.008
        if (hit.face) {
          const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
          if (n.z < 0) n.negate()
          rearPlate.lookAt(rearPlate.position.clone().add(n))
        }
      } else {
        rearPlate.position.set(0, rayY, boxNow.max.z + 0.008)
      }
      group.add(rearPlate)
    }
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
