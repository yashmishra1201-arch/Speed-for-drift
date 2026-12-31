import * as T from 'three'
import {
  type CarId,
  type ExhaustFinishId,
  type PaintOption,
  type SkirtsId,
  type SplitterId,
  type SpoilerId,
  type TintId,
  type VehicleSpec,
  type WheelFinishId,
  type WheelId,
  type WheelOption,
  WHEEL_FINISHES,
  getPaint,
  getVehicle,
  getWheel
} from './vehicles.ts'
import { radius } from './ride.ts'

export interface BodyKitConfig {
  splitter: SplitterId
  spoiler: SpoilerId
  skirts: SkirtsId
  exhaust: ExhaustFinishId
  tint: TintId
}

export interface CarRig {
  group: T.Group
  chassis: T.Group
  wheels: T.Object3D[]
  uprights: T.Object3D[]
  spec: VehicleSpec
  setPaint(paint: PaintOption): void
  setCustomPaint(hex: number): void
  setWheels(wheel: WheelOption, finishId?: WheelFinishId): void
  setBodyKit(kit: Partial<BodyKitConfig>): void
  setHeadlights(intensity: number): void
  setBraking(braking: boolean, speed?: number): void
  setExhaustGlow(intensity: number): void
  dispose(): void
}

type BodyProfilePoint = {
  z: number // local metres: -Z front, +Z rear
  bottom: number // height of underbody/sill
  belt: number // height of fender/beltline crest
  width: number // half-width at widest point
  flare?: number // extra shoulder/haunch bulge
  roof?: number // cabin roof height (undefined = no cabin here)
  roofWidth?: number // cabin half-width at roof
}

// Builds a smooth closed lofted automotive body shell along Z from a series of cross-section profiles.
function createLoftedBody(
  profiles: BodyProfilePoint[],
  samplesPerSide = 8,
  roofCurve?: (t: number) => number
): T.BufferGeometry {
  const ringPts = samplesPerSide * 2 + 1 // bottom-left -> side -> belt -> top -> belt -> side -> bottom-right
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  const zMin = profiles[0].z
  const zMax = profiles[profiles.length - 1].z
  const zSpan = Math.max(0.01, zMax - zMin)

  const rings: T.Vector3[][] = []
  for (let i = 0; i < profiles.length; i++) {
    const p = profiles[i]
    const w = p.width + (p.flare ?? 0)
    const belt = p.belt
    const bot = p.bottom
    const topCenter = Math.max(belt, p.roof ?? belt)
    const topW = p.roof ? (p.roofWidth ?? w * 0.72) : w * 0.78
    const ring: T.Vector3[] = []

    // Trace clockwise from bottom center (-X side up over top down +X side back to bottom)
    for (let s = 0; s <= samplesPerSide; s++) {
      const t = s / samplesPerSide // 0 = bottom center, 0.45 = widest side, 0.72 = shoulder, 1 = top center
      let x = 0
      let y = 0
      if (t < 0.25) {
        const u = t / 0.25
        x = -w * (0.28 + 0.64 * Math.sin(u * Math.PI * 0.5))
        y = bot + (belt - bot) * 0.08 * u
      } else if (t < 0.55) {
        const u = (t - 0.25) / 0.3
        x = -w * (0.92 + 0.08 * Math.sin(u * Math.PI))
        y = bot + (belt - bot) * (0.08 + 0.68 * u)
      } else if (t < 0.78) {
        const u = (t - 0.55) / 0.23
        x = -T.MathUtils.lerp(w * 0.94, topW, u * u)
        y = T.MathUtils.lerp(bot + (belt - bot) * 0.76, belt + (topCenter - belt) * 0.32, u)
      } else {
        const u = (t - 0.78) / 0.22
        const crown = roofCurve ? roofCurve(u) : Math.sin(u * Math.PI * 0.5)
        x = -T.MathUtils.lerp(topW, 0, u)
        y = belt + (topCenter - belt) * (0.32 + 0.68 * crown)
      }
      ring.push(new T.Vector3(x, y, p.z))
    }
    // Mirror +X side back down to bottom center
    for (let s = samplesPerSide - 1; s >= 0; s--) {
      const src = ring[s]
      ring.push(new T.Vector3(-src.x, src.y, src.z))
    }
    rings.push(ring)
    for (let k = 0; k < ringPts; k++) {
      const v = ring[k]
      positions.push(v.x, v.y, v.z)
      uvs.push(k / (ringPts - 1), (p.z - zMin) / zSpan)
    }
  }

  for (let i = 0; i < profiles.length - 1; i++) {
    const a = i * ringPts
    const b = (i + 1) * ringPts
    for (let k = 0; k < ringPts - 1; k++) {
      indices.push(a + k, b + k, a + k + 1)
      indices.push(a + k + 1, b + k, b + k + 1)
    }
    // Close bottom seam
    indices.push(a + ringPts - 1, b + ringPts - 1, a)
    indices.push(a, b + ringPts - 1, b)
  }

  // Cap front & rear cleanly
  const frontCenterIdx = positions.length / 3
  const fp = profiles[0]
  positions.push(0, (fp.bottom + fp.belt) * 0.5, fp.z - 0.015)
  uvs.push(0.5, 0)
  for (let k = 0; k < ringPts - 1; k++) indices.push(frontCenterIdx, k + 1, k)
  indices.push(frontCenterIdx, 0, ringPts - 1)

  const backStart = (profiles.length - 1) * ringPts
  const bp = profiles[profiles.length - 1]
  const backCenterIdx = positions.length / 3
  positions.push(0, (bp.bottom + bp.belt) * 0.5, bp.z + 0.015)
  uvs.push(0.5, 1)
  for (let k = 0; k < ringPts - 1; k++) indices.push(backCenterIdx, backStart + k, backStart + k + 1)
  indices.push(backCenterIdx, backStart + ringPts - 1, backStart)

  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

// Builds a curved aerodynamic canopy greenhouse sitting smoothly on the body beltline.
function createGreenhouse(
  points: { z: number; baseY: number; topY: number; baseW: number; topW: number }[],
  doubleBubble = false
): T.BufferGeometry {
  const segs = 12
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    for (let s = 0; s <= segs; s++) {
      const t = s / segs // 0 = -X base, 0.5 = center roof, 1 = +X base
      const sym = Math.abs(t * 2 - 1) // 1 at edges, 0 at center
      const x = (t * 2 - 1) * T.MathUtils.lerp(p.topW, p.baseW, Math.pow(sym, 1.35))
      const arch = Math.cos(sym * Math.PI * 0.5)
      const bubble = doubleBubble && p.topY - p.baseY > 0.16 ? 0.028 * Math.sin(sym * Math.PI) : 0
      const y = p.baseY + (p.topY - p.baseY) * Math.pow(Math.max(0, arch), 0.72) + bubble
      positions.push(x, y, p.z)
      uvs.push(t, i / (points.length - 1))
    }
  }

  const row = segs + 1
  for (let i = 0; i < points.length - 1; i++) {
    for (let s = 0; s < segs; s++) {
      const a = i * row + s
      const b = (i + 1) * row + s
      indices.push(a, b, a + 1)
      indices.push(a + 1, b, b + 1)
    }
  }

  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

// Builds a complete spinning wheel assembly (tire + rim + spokes + center lock/cap + rotor disc)
function buildWheelAssembly(
  wheelOption: WheelOption,
  tireR: number,
  tireW: number,
  side: number, // -1 left, +1 right
  caliperHex: number
) {
  const upright = new T.Group()
  const spinner = new T.Group()
  upright.add(spinner)

  const tireMat = new T.MeshStandardMaterial({
    color: 0x16181c,
    roughness: 0.82,
    metalness: 0.04
  })
  const rimMat = new T.MeshStandardMaterial({
    color: wheelOption.finishHex,
    metalness: wheelOption.metalness,
    roughness: wheelOption.roughness
  })
  const accentMat = new T.MeshStandardMaterial({
    color: wheelOption.accentHex ?? 0x1e2024,
    metalness: 0.78,
    roughness: 0.28
  })
  const rotorMat = new T.MeshStandardMaterial({
    color: 0x7e8389,
    metalness: 0.92,
    roughness: 0.32
  })
  const caliperMat = new T.MeshStandardMaterial({
    color: caliperHex,
    metalness: 0.45,
    roughness: 0.25
  })

  // Tire tread + rounded sidewall torus
  const tread = new T.Mesh(new T.CylinderGeometry(tireR, tireR, tireW, 32, 1, true), tireMat)
  tread.rotation.z = Math.PI / 2
  tread.castShadow = true
  tread.receiveShadow = true
  spinner.add(tread)

  const rimR = tireR * 0.72
  const sidewallProfile = [
    new T.Vector2(rimR - 0.005, -tireW * 0.48),
    new T.Vector2(tireR * 0.88, -tireW * 0.51),
    new T.Vector2(tireR, -tireW * 0.45),
    new T.Vector2(tireR, tireW * 0.45),
    new T.Vector2(tireR * 0.88, tireW * 0.51),
    new T.Vector2(rimR - 0.005, tireW * 0.48)
  ]
  const sidewallGeo = new T.LatheGeometry(sidewallProfile, 32)
  sidewallGeo.rotateZ(Math.PI / 2)
  const tireMesh = new T.Mesh(sidewallGeo, tireMat)
  tireMesh.castShadow = true
  tireMesh.receiveShadow = true
  spinner.add(tireMesh)

  // Deep outer barrel lip
  const barrel = new T.Mesh(new T.CylinderGeometry(rimR, rimR * 0.96, tireW * 0.84, 32, 1, true), rimMat)
  barrel.rotation.z = Math.PI / 2
  spinner.add(barrel)

  const lip = new T.Mesh(new T.TorusGeometry(rimR - 0.008, 0.014, 10, 32), rimMat)
  lip.rotation.y = Math.PI / 2
  lip.position.x = side * (tireW * 0.43)
  spinner.add(lip)

  // Brake rotor disc (spins with wheel)
  const rotor = new T.Mesh(new T.CylinderGeometry(rimR * 0.79, rimR * 0.79, 0.028, 28), rotorMat)
  rotor.rotation.z = Math.PI / 2
  rotor.position.x = side * (tireW * 0.08)
  spinner.add(rotor)

  const rotorHat = new T.Mesh(new T.CylinderGeometry(rimR * 0.36, rimR * 0.38, 0.048, 20), accentMat)
  rotorHat.rotation.z = Math.PI / 2
  rotorHat.position.x = side * (tireW * 0.1)
  spinner.add(rotorHat)

  // Spokes by wheel design
  const faceX = side * (tireW * 0.33)
  const spokeGroup = new T.Group()
  spokeGroup.position.x = faceX
  spinner.add(spokeGroup)

  const hubR = rimR * 0.24
  const hub = new T.Mesh(new T.CylinderGeometry(hubR, hubR * 1.06, 0.055, 20), accentMat)
  hub.rotation.z = Math.PI / 2
  spokeGroup.add(hub)

  const capHex = wheelOption.id === 'center-lock-gold' ? 0xc81c22 : wheelOption.accentHex ?? 0x22252b
  const centerNut = new T.Mesh(
    new T.CylinderGeometry(hubR * 0.56, hubR * 0.62, 0.068, wheelOption.id === 'center-lock-gold' ? 6 : 16),
    new T.MeshStandardMaterial({ color: capHex, metalness: 0.9, roughness: 0.2 })
  )
  centerNut.rotation.z = Math.PI / 2
  spokeGroup.add(centerNut)

  const addSpoke = (angle: number, width: number, thick: number, offset = 0, tilt = 0) => {
    const spoke = new T.Mesh(new T.BoxGeometry(thick, rimR - hubR * 0.68, width), rimMat)
    const r = (rimR + hubR * 0.5) * 0.5
    const a = angle + offset
    spoke.position.set(0, Math.cos(a) * r, Math.sin(a) * r)
    spoke.rotation.x = a
    spoke.rotation.z = side * tilt
    spokeGroup.add(spoke)
  }

  switch (wheelOption.id) {
    case 'carrera-s-10': {
      for (let i = 0; i < 5; i++) {
        const base = (i / 5) * Math.PI * 2
        addSpoke(base, 0.022, 0.024, -0.14, 0.06)
        addSpoke(base, 0.022, 0.024, 0.14, 0.06)
      }
      break
    }
    case 'forged-5-spoke': {
      for (let i = 0; i < 5; i++) {
        const base = (i / 5) * Math.PI * 2
        addSpoke(base, 0.044, 0.03, 0, 0.08)
      }
      break
    }
    case 'bbs-mesh': {
      for (let i = 0; i < 7; i++) {
        const base = (i / 7) * Math.PI * 2
        addSpoke(base, 0.015, 0.02, -0.11, 0.05)
        addSpoke(base, 0.015, 0.02, 0.11, 0.05)
      }
      break
    }
    case 'aero-carbon': {
      for (let i = 0; i < 5; i++) {
        const base = (i / 5) * Math.PI * 2
        addSpoke(base, 0.068, 0.018, 0.08, 0.04)
      }
      const aeroRing = new T.Mesh(new T.TorusGeometry(rimR * 0.66, 0.012, 8, 28), accentMat)
      aeroRing.rotation.y = Math.PI / 2
      aeroRing.position.x = side * 0.008
      spokeGroup.add(aeroRing)
      break
    }
    case 'center-lock-gold': {
      for (let i = 0; i < 10; i++) {
        const base = (i / 10) * Math.PI * 2
        addSpoke(base, 0.021, 0.025, i % 2 ? 0.06 : -0.06, 0.07)
      }
      break
    }
  }

  // Stationary painted brake caliper (mounted to upright, NOT spinner!)
  const caliper = new T.Mesh(new T.BoxGeometry(0.08, rimR * 0.56, 0.095), caliperMat)
  caliper.position.set(side * (tireW * 0.1), rimR * 0.16, side * 0 - rimR * 0.58)
  caliper.name = 'Caliper'
  upright.add(caliper)

  return { upright, spinner, caliperMat }
}

function addMirror(chassis: T.Group, x: number, y: number, z: number, paintMat: T.Material, trimMat: T.Material) {
  for (const side of [-1, 1]) {
    const stalk = new T.Mesh(new T.BoxGeometry(0.11, 0.032, 0.05), trimMat)
    stalk.position.set(side * x, y, z)
    stalk.rotation.z = side * 0.35
    chassis.add(stalk)

    const cap = new T.Mesh(new T.SphereGeometry(0.075, 16, 12), paintMat)
    cap.scale.set(1.38, 0.68, 1.05)
    cap.position.set(side * (x + 0.075), y + 0.03, z + 0.015)
    cap.castShadow = true
    chassis.add(cap)

    const glass = new T.Mesh(new T.BoxGeometry(0.09, 0.055, 0.01), trimMat)
    glass.position.set(side * (x + 0.08), y + 0.028, z + 0.075)
    chassis.add(glass)
  }
}

function addExhaustTips(
  chassis: T.Group,
  positions: [number, number, number][],
  tipR: number,
  length: number,
  chromeMat: T.Material,
  glowMat: T.MeshStandardMaterial
) {
  for (const [x, y, z] of positions) {
    const outer = new T.Mesh(new T.CylinderGeometry(tipR, tipR * 1.04, length, 20, 1, true), chromeMat)
    outer.rotation.x = Math.PI / 2
    outer.position.set(x, y, z)
    chassis.add(outer)

    const rim = new T.Mesh(new T.TorusGeometry(tipR, 0.008, 8, 20), chromeMat)
    rim.position.set(x, y, z + length * 0.5)
    chassis.add(rim)

    const core = new T.Mesh(new T.CircleGeometry(tipR * 0.85, 16), glowMat)
    core.position.set(x, y, z + length * 0.45)
    chassis.add(core)
  }
}

function makeCanvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  draw(ctx)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function createLicensePlateTex(text: string) {
  return makeCanvasTexture(512, 112, ctx => {
    ctx.fillStyle = '#f2f4f6'
    ctx.fillRect(0, 0, 512, 112)
    // Thin black border
    ctx.strokeStyle = '#181a1f'
    ctx.lineWidth = 5
    ctx.strokeRect(3, 3, 506, 106)
    // Blue EU band
    ctx.fillStyle = '#103f8a'
    ctx.fillRect(5, 5, 54, 102)
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 34px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('D', 32, 74)
    // Gold EU mini dots
    ctx.fillStyle = '#f4c430'
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      ctx.beginPath()
      ctx.arc(32 + Math.cos(a) * 14, 34 + Math.sin(a) * 14, 1.8, 0, Math.PI * 2)
      ctx.fill()
    }
    // Plate characters
    ctx.fillStyle = '#111317'
    ctx.font = '800 66px system-ui, Arial, sans-serif'
    ctx.fillText(text, 282, 60)
  })
}

function createWordmarkTex(word: string) {
  return makeCanvasTexture(512, 48, ctx => {
    ctx.clearRect(0, 0, 512, 48)
    ctx.fillStyle = '#e8ecf0'
    ctx.font = '700 28px system-ui, Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const chars = word.split('')
    const step = 56
    const startX = 256 - ((chars.length - 1) * step) / 2
    chars.forEach((c, i) => ctx.fillText(c, startX + i * step, 25))
  })
}

function createCrestTex() {
  return makeCanvasTexture(128, 128, ctx => {
    ctx.clearRect(0, 0, 128, 128)
    ctx.beginPath()
    ctx.moveTo(22, 14)
    ctx.lineTo(106, 14)
    ctx.lineTo(106, 62)
    ctx.quadraticCurveTo(106, 102, 64, 118)
    ctx.quadraticCurveTo(22, 102, 22, 62)
    ctx.closePath()
    ctx.fillStyle = '#c8a238'
    ctx.fill()
    ctx.lineWidth = 4
    ctx.strokeStyle = '#1b1d21'
    ctx.stroke()
    // Quarters
    ctx.fillStyle = '#b91b22'
    ctx.fillRect(64, 24, 34, 36)
    ctx.fillRect(30, 62, 34, 26)
    ctx.fillStyle = '#15171c'
    ctx.fillRect(30, 24, 34, 10)
    ctx.fillRect(30, 44, 34, 8)
    ctx.fillRect(64, 64, 34, 10)
    ctx.fillRect(64, 82, 34, 8)
  })
}

// Smooth Catmull-Rom 1D sampler for liquid-smooth automotive surfacing (zero kinks/dents)
function catmullRom1D(z: number, pts: [number, number][]): number {
  if (z <= pts[0][0]) return pts[0][1]
  if (z >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]
  let i = 0
  while (i < pts.length - 2 && z > pts[i + 1][0]) i++
  const p0 = pts[Math.max(0, i - 1)]
  const p1 = pts[i]
  const p2 = pts[i + 1]
  const p3 = pts[Math.min(pts.length - 1, i + 2)]
  const t = T.MathUtils.clamp((z - p1[0]) / Math.max(1e-5, p2[0] - p1[0]), 0, 1)
  const t2 = t * t
  const t3 = t2 * t
  return (
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
  )
}

// High-resolution subdivision-smooth Porsche 911 Carrera S (992) body shell:
// - sunken center bonnet flanked by raised rounded front fender crowns
// - Coke-bottle door waist flaring out to wide muscular rear shoulders
// - exact circular wheel-arch cutouts with smooth shoulder blend
// - rounded nose & smooth aerodynamic tail
function createPorsche911BodyGeo() {
  const zSlices = 84
  const zStart = -2.25
  const zEnd = 2.23
  const ringPts = 33
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  const frontZ = -1.225
  const rearZ = 1.225
  const archR = 0.372
  const wheelY = radius // 0.3266m

  const archCut = (z: number) => {
    const df = Math.abs(z - frontZ)
    const dr = Math.abs(z - rearZ)
    let lift = 0
    if (df < archR) lift = Math.max(lift, wheelY + Math.sqrt(Math.max(0, archR * archR - df * df)))
    if (dr < archR) lift = Math.max(lift, wheelY + Math.sqrt(Math.max(0, archR * archR - dr * dr)))
    return lift
  }

  // Authentic 992 width curve (Coke-bottle door waist -> wide sculpted rear shoulders)
  const widthPts: [number, number][] = [
    [-2.25, 0.50],
    [-2.14, 0.69],
    [-1.92, 0.84],
    [-1.58, 0.905],
    [-1.225, 0.922], // Front fender peak
    [-0.84, 0.892],
    [-0.45, 0.870], // Door waist tuck
    [0.10, 0.868],
    [0.58, 0.900],
    [0.98, 0.958], // Wide muscular 992 rear shoulder!
    [1.225, 0.968], // Rear fender peak
    [1.62, 0.935],
    [1.96, 0.865],
    [2.16, 0.785],
    [2.23, 0.700]
  ]

  // Fender crest height (rises prominently over both front and rear wheels)
  const beltPts: [number, number][] = [
    [-2.25, 0.39],
    [-2.12, 0.51],
    [-1.90, 0.65],
    [-1.58, 0.75],
    [-1.225, 0.792], // Sculpted front headlight/fender cannon crest
    [-0.82, 0.772],
    [-0.20, 0.785],
    [0.45, 0.825],
    [0.96, 0.872], // Muscular rear shoulder
    [1.225, 0.882],
    [1.64, 0.850],
    [1.98, 0.785],
    [2.23, 0.690]
  ]

  // Sunken center bonnet line between the two iconic 911 fender barrels
  const centerTopPts: [number, number][] = [
    [-2.25, 0.38],
    [-2.10, 0.48],
    [-1.85, 0.59],
    [-1.48, 0.68],
    [-1.10, 0.725], // Low sunken luggage bonnet
    [-0.82, 0.768], // Windshield base cowl
    [-0.20, 0.785],
    [0.80, 0.810],
    [1.35, 0.858], // Rear engine decklid
    [1.82, 0.815],
    [2.08, 0.745],
    [2.23, 0.680]
  ]

  for (let i = 0; i <= zSlices; i++) {
    const t = i / zSlices
    const z = zStart + (zEnd - zStart) * t
    const w = catmullRom1D(z, widthPts)
    const belt = catmullRom1D(z, beltPts)
    const centerTop = catmullRom1D(z, centerTopPts)
    const lift = archCut(z)
    const sillBase = z < -1.85 ? 0.145 + (-1.85 - z) * 0.04 : z > 1.85 ? 0.16 + (z - 1.85) * 0.14 : 0.142
    const bot = Math.max(sillBase, lift)

    // Smoothly blend fender crown height into bonnet center at nose and tail
    const frontCrown = T.MathUtils.smoothstep(z, -2.18, -1.78) * (1 - T.MathUtils.smoothstep(z, -0.92, -0.68))
    const rearCrown = T.MathUtils.smoothstep(z, 0.55, 0.92) * (1 - T.MathUtils.smoothstep(z, 1.92, 2.18))

    for (let k = 0; k < ringPts; k++) {
      const u = (k / (ringPts - 1)) * 2 - 1 // -1 left sill -> 0 centerline -> +1 right sill
      const a = Math.abs(u)
      let x = 0
      let y = 0

      if (a > 0.66) {
        // Clean curved lower door/fender flank tapering inward toward rocker sill
        const f = (a - 0.66) / 0.34 // 0 = widest belly, 1 = bottom edge
        const round = Math.sin(f * Math.PI * 0.5)
        x = Math.sign(u) * w * (1 - 0.105 * round * round)
        y = T.MathUtils.lerp(bot + (belt - bot) * 0.56, bot, round)
      } else if (a > 0.38) {
        // Muscular smooth upper shoulder curve
        const f = (0.66 - a) / 0.28 // 0 = widest belly, 1 = fender crest
        const round = Math.sin(f * Math.PI * 0.5)
        x = Math.sign(u) * w * (1 - 0.115 * round * round)
        y = T.MathUtils.lerp(bot + (belt - bot) * 0.56, belt, round)
      } else {
        // Smooth sculpted bonnet / rear decklid surface
        const f = a / 0.38 // 0 = centerline, 1 = fender crest
        const smoothF = f * f * (3 - 2 * f)
        x = u / 0.38 * (w * 0.885)
        // Iconic 911 raised fender cannons flanking sunken center luggage bonnet
        const crown = (frontCrown * 0.036 + rearCrown * 0.024) * Math.sin(f * Math.PI)
        y = T.MathUtils.lerp(centerTop, belt, smoothF) + crown
      }
      positions.push(x, y, z)
      uvs.push(k / (ringPts - 1), t)
    }
  }

  for (let i = 0; i < zSlices; i++) {
    const a = i * ringPts
    const b = (i + 1) * ringPts
    for (let k = 0; k < ringPts - 1; k++) {
      indices.push(a + k, b + k, a + k + 1)
      indices.push(a + k + 1, b + k, b + k + 1)
    }
  }

  // Smooth rounded end-caps at nose & tail
  const fc = positions.length / 3
  positions.push(0, 0.275, zStart - 0.018)
  uvs.push(0.5, 0)
  for (let k = 0; k < ringPts - 1; k++) indices.push(fc, k + 1, k)

  const bs = zSlices * ringPts
  const bc = positions.length / 3
  positions.push(0, 0.44, zEnd + 0.018)
  uvs.push(0.5, 1)
  for (let k = 0; k < ringPts - 1; k++) indices.push(bc, bs + k, bs + k + 1)

  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

// Smooth Catmull-Rom 992 fastback teardrop roof + glass canopy (zero floating edges)
function createPorscheCanopy(z0: number, z1: number, segsZ: number, segsU: number, widthScale: number, heightOffset: number, edgeTaper = 1) {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  const roofPts: [number, number][] = [
    [-0.86, 0.768],
    [-0.56, 1.075],
    [-0.36, 1.225],
    [0.06, 1.296], // Classic 911 peak above driver
    [0.48, 1.255],
    [0.92, 1.115],
    [1.34, 0.945],
    [1.60, 0.858]
  ]

  const baseWPts: [number, number][] = [
    [-0.86, 0.725],
    [-0.36, 0.735],
    [0.10, 0.742],
    [0.75, 0.725],
    [1.30, 0.680],
    [1.60, 0.610]
  ]

  for (let i = 0; i <= segsZ; i++) {
    const tz = i / segsZ
    const z = z0 + (z1 - z0) * tz
    const topY = catmullRom1D(z, roofPts) + heightOffset
    const botY = 0.772 + Math.max(0, (z + 0.86) * 0.036)
    const bw = catmullRom1D(z, baseWPts) * widthScale
    const tw = bw * 0.71
    for (let j = 0; j <= segsU; j++) {
      const u = (j / segsU) * 2 - 1
      const a = Math.abs(u)
      const x = Math.sign(u) * T.MathUtils.lerp(tw, bw, Math.pow(a, edgeTaper))
      const arch = Math.cos(a * Math.PI * 0.5)
      const y = T.MathUtils.lerp(botY, topY, Math.pow(Math.max(0, arch), 0.48))
      positions.push(x, y, z)
      uvs.push(j / segsU, tz)
    }
  }

  const row = segsU + 1
  for (let i = 0; i < segsZ; i++) {
    for (let j = 0; j < segsU; j++) {
      const a = i * row + j
      const b = (i + 1) * row + j
      indices.push(a, b, a + 1)
      indices.push(a + 1, b, b + 1)
    }
  }

  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

function buildPorsche911(
  chassis: T.Group,
  paintMat: T.MeshPhysicalMaterial,
  trimMat: T.MeshStandardMaterial,
  glassMat: T.MeshPhysicalMaterial,
  chromeMat: T.MeshStandardMaterial,
  headlightMat: T.MeshStandardMaterial,
  drlMat: T.MeshStandardMaterial,
  tailMat: T.MeshStandardMaterial,
  brakeMat: T.MeshStandardMaterial,
  glowMat: T.MeshStandardMaterial
) {
  const darkHousingMat = new T.MeshStandardMaterial({ color: 0x0c0f14, metalness: 0.55, roughness: 0.32 })
  const aluMat = new T.MeshStandardMaterial({ color: 0xdce1e6, metalness: 0.92, roughness: 0.16 })

  // 1. Sculpted 992 body shell with REAL circular wheel-well cutouts (zero buried tires!)
  const body = new T.Mesh(createPorsche911BodyGeo(), paintMat)
  body.castShadow = true
  body.receiveShadow = true
  chassis.add(body)

  // Inner dark wheel-well tubs recessed BEHIND each tire so nothing shows hollow through the car
  for (const [z, w] of [[-1.225, 0.34], [1.225, 0.38]] as const) {
    for (const side of [-1, 1]) {
      const tub = new T.Mesh(
        new T.CylinderGeometry(0.365, 0.365, w, 24, 1, true, 0, Math.PI),
        new T.MeshBasicMaterial({ color: 0x07090c, side: T.DoubleSide })
      )
      tub.rotation.z = Math.PI / 2
      tub.rotation.y = Math.PI / 2
      tub.position.set(side * 0.68, radius, z)
      chassis.add(tub)
    }
  }

  // Lower rocker panel dark trim between front and rear wheels
  for (const side of [-1, 1]) {
    const rocker = new T.Mesh(new T.BoxGeometry(0.06, 0.055, 1.88), darkHousingMat)
    rocker.position.set(side * 0.80, 0.155, 0.125)
    chassis.add(rocker)
  }

  // 2. Smooth flush fastback greenhouse glass (zero gap, exact Catmull-Rom contour!)
  const glassCanopy = new T.Mesh(createPorscheCanopy(-0.86, 1.60, 40, 24, 1.0, 0, 1.25), glassMat)
  glassCanopy.castShadow = true
  glassCanopy.receiveShadow = true
  chassis.add(glassCanopy)

  // Flush body-color painted center roof shell curving tightly over the glass top
  const roofShell = new T.Mesh(createPorscheCanopy(-0.36, 0.78, 28, 18, 0.73, 0.012, 1.85), paintMat)
  chassis.add(roofShell)

  // Subtle automotive panel-gap seam lines (bonnet edges & door seams)
  const seamMat = new T.MeshBasicMaterial({ color: 0x16191e })
  for (const side of [-1, 1]) {
    // Bonnet seam line along inner fender trough
    const hoodSeam = new T.CatmullRomCurve3([
      new T.Vector3(side * 0.42, 0.56, -1.96),
      new T.Vector3(side * 0.51, 0.675, -1.52),
      new T.Vector3(side * 0.55, 0.742, -1.10),
      new T.Vector3(side * 0.59, 0.768, -0.84)
    ])
    chassis.add(new T.Mesh(new T.TubeGeometry(hoodSeam, 24, 0.004, 6, false), seamMat))

    // Door shut-line (front edge)
    const doorFront = new T.CatmullRomCurve3([
      new T.Vector3(side * 0.855, 0.77, -0.68),
      new T.Vector3(side * 0.885, 0.50, -0.72),
      new T.Vector3(side * 0.825, 0.17, -0.74)
    ])
    chassis.add(new T.Mesh(new T.TubeGeometry(doorFront, 12, 0.004, 6, false), seamMat))

    // Door shut-line (rear edge)
    const doorRear = new T.CatmullRomCurve3([
      new T.Vector3(side * 0.865, 0.81, 0.46),
      new T.Vector3(side * 0.90, 0.50, 0.50),
      new T.Vector3(side * 0.83, 0.17, 0.54)
    ])
    chassis.add(new T.Mesh(new T.TubeGeometry(doorRear, 12, 0.004, 6, false), seamMat))
  }

  // Bright aluminum/silver side window surround trim curving around the daylight opening
  for (const side of [-1, 1]) {
    const windowCurve = new T.CatmullRomCurve3([
      new T.Vector3(side * 0.72, 0.81, -0.56),
      new T.Vector3(side * 0.59, 1.15, -0.18),
      new T.Vector3(side * 0.58, 1.21, 0.28),
      new T.Vector3(side * 0.64, 1.09, 0.82),
      new T.Vector3(side * 0.71, 0.90, 1.10),
      new T.Vector3(side * 0.74, 0.835, 0.22),
      new T.Vector3(side * 0.72, 0.81, -0.56)
    ])
    const trimTube = new T.Mesh(new T.TubeGeometry(windowCurve, 36, 0.01, 8, true), aluMat)
    chassis.add(trimTube)
  }

  // Full-color Porsche Crest badge flush on the nose hood
  const crestTex = createCrestTex()
  if (crestTex) {
    const crest = new T.Mesh(
      new T.PlaneGeometry(0.064, 0.078),
      new T.MeshStandardMaterial({ map: crestTex, transparent: true, metalness: 0.5, roughness: 0.25 })
    )
    crest.position.set(0, 0.57, -2.02)
    crest.rotation.x = -1.25
    chassis.add(crest)
  }

  // 3. Flush factory-installed 992 Matrix LED Headlights (zero protruding black boxes!)
  const glassCoverMat = new T.MeshPhysicalMaterial({
    color: 0xf4f8ff,
    transparent: true,
    opacity: 0.24,
    roughness: 0.04,
    metalness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    depthWrite: false
  })
  const indicatorMat = new T.MeshStandardMaterial({
    name: 'IndicatorLight',
    color: 0x553000,
    emissive: 0xff8c1a,
    emissiveIntensity: 0.0,
    roughness: 0.18
  })
  const reverseMat = new T.MeshStandardMaterial({
    name: 'ReverseLight',
    color: 0xc8d2dc,
    emissive: 0xffffff,
    emissiveIntensity: 0.0,
    roughness: 0.14
  })

  // 3. Flush Porsche 992.2 HD-Matrix LED Headlights (modeled directly from close-up photo!)
  const wordTex = createWordmarkTex('PORSCHE')
  const matrixTex = makeCanvasTexture(256, 36, ctx => {
    ctx.clearRect(0, 0, 256, 36)
    ctx.fillStyle = '#c8cfd6'
    ctx.font = '700 22px system-ui, Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('HD-MATRIX', 128, 18)
  })
  const darkChromeMat = new T.MeshStandardMaterial({
    color: 0x20252c,
    metalness: 0.94,
    roughness: 0.16
  })

  for (const side of [-1, 1]) {
    const tag = side < 0 ? 'L' : 'R'
    const unit = new T.Group()
    unit.name = `HeadlightUnit_${tag}`
    unit.position.set(side * 0.625, 0.624, -1.835)
    unit.rotation.set(0.46, side * -0.19, side * 0.11)

    const housing = new T.Mesh(new T.CylinderGeometry(0.148, 0.128, 0.032, 36), darkHousingMat)
    housing.scale.set(0.84, 1, 1.24)
    housing.position.y = -0.008
    unit.add(housing)

    const innerRing = new T.Mesh(new T.TorusGeometry(0.134, 0.009, 10, 36), darkChromeMat)
    innerRing.rotation.x = Math.PI / 2
    innerRing.scale.set(0.84, 1.22, 1)
    innerRing.position.y = 0.004
    unit.add(innerRing)

    const trimRing = new T.Mesh(new T.TorusGeometry(0.147, 0.005, 10, 40), aluMat)
    trimRing.rotation.x = Math.PI / 2
    trimRing.scale.set(0.84, 1.24, 1)
    trimRing.position.y = 0.010
    unit.add(trimRing)

    const midBar = new T.Mesh(new T.BoxGeometry(0.148, 0.008, 0.014), aluMat)
    midBar.position.set(0, 0.010, -0.008)
    unit.add(midBar)

    for (const dx of [-0.034, 0.034]) {
      const collar = new T.Mesh(new T.BoxGeometry(0.052, 0.014, 0.036), darkChromeMat)
      collar.position.set(dx, 0.009, -0.052)
      unit.add(collar)
      const pixelCore = new T.Mesh(new T.BoxGeometry(0.038, 0.010, 0.018), headlightMat)
      pixelCore.name = `HeadlightProjector_${tag}`
      pixelCore.position.set(dx, 0.014, -0.052)
      unit.add(pixelCore)
    }

    for (const [dx, r] of [[side * 0.026, 0.028], [side * -0.032, 0.022]] as const) {
      const pCollar = new T.Mesh(new T.TorusGeometry(r + 0.004, 0.004, 8, 20), aluMat)
      pCollar.rotation.x = Math.PI / 2
      pCollar.position.set(dx, 0.011, 0.036)
      unit.add(pCollar)
      const pLens = new T.Mesh(new T.SphereGeometry(r, 16, 10), headlightMat)
      pLens.name = `HeadlightLowBeam_${tag}`
      pLens.scale.set(1, 0.42, 1)
      pLens.position.set(dx, 0.012, 0.036)
      unit.add(pLens)
    }

    const drlGroup = new T.Group()
    drlGroup.name = `DRLFront_${tag}`
    for (const [dx, dz] of [
      [-0.058, -0.072],
      [0.058, -0.072],
      [-0.058, 0.072],
      [0.058, 0.072]
    ]) {
      const blade = new T.Mesh(new T.BoxGeometry(0.042, 0.007, 0.010), drlMat)
      blade.position.set(dx, 0.016, dz)
      drlGroup.add(blade)
    }
    unit.add(drlGroup)

    if (matrixTex) {
      const matrixLabel = new T.Mesh(
        new T.PlaneGeometry(0.095, 0.014),
        new T.MeshBasicMaterial({ map: matrixTex, transparent: true, opacity: 0.78, depthWrite: false })
      )
      matrixLabel.rotation.x = -Math.PI / 2
      matrixLabel.position.set(side * -0.005, 0.014, -0.106)
      unit.add(matrixLabel)
    }
    if (wordTex) {
      const badgeLabel = new T.Mesh(
        new T.PlaneGeometry(0.088, 0.010),
        new T.MeshBasicMaterial({ map: wordTex, transparent: true, opacity: 0.72, depthWrite: false })
      )
      badgeLabel.rotation.x = -Math.PI / 2
      badgeLabel.position.set(side * -0.005, 0.014, 0.108)
      unit.add(badgeLabel)
    }

    const outerGlass = new T.Mesh(
      new T.SphereGeometry(0.146, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.45),
      glassCoverMat
    )
    outerGlass.name = `HeadlightGlass_${tag}`
    outerGlass.scale.set(0.84, 0.25, 1.24)
    outerGlass.position.y = -0.007
    unit.add(outerGlass)

    chassis.add(unit)

    // Flush slim horizontal bumper DRL + integrated amber indicator blade above outer intakes
    const bumperStrip = new T.Mesh(new T.BoxGeometry(0.34, 0.016, 0.026), drlMat)
    bumperStrip.name = `FrontDRLBlade_${tag}`
    bumperStrip.position.set(side * 0.535, 0.398, -2.185)
    bumperStrip.rotation.y = side * -0.19
    chassis.add(bumperStrip)

    const frontTurn = new T.Mesh(new T.BoxGeometry(0.10, 0.012, 0.028), indicatorMat)
    frontTurn.name = `IndicatorFront_${tag}`
    frontTurn.position.set(side * 0.68, 0.398, -2.155)
    frontTurn.rotation.y = side * -0.22
    chassis.add(frontTurn)
  }

  // Front SportDesign tri-intake fascia matching exact 992 Carrera S reference photo:
  // - NO front license plate (clean smooth silver nose cone!)
  // - continuous sculpted silver lower chin lip
  // - center recessed dark radiator intake flanked by twin vertical dark ducts
  // - outer trapezoidal black vents split by a horizontal blade + chrome/LED DRL top strip
  // - crisp side marker blades ahead of front wheel arches & tiny parking sensor dots

  // Continuous sculpted painted lower chin lip
  const chinLip = new T.Mesh(new T.BoxGeometry(1.66, 0.042, 0.16), paintMat)
  chinLip.position.set(0, 0.155, -2.185)
  chassis.add(chinLip)
  const underSplitter = new T.Mesh(new T.BoxGeometry(1.62, 0.024, 0.24), darkHousingMat)
  underSplitter.position.set(0, 0.132, -2.155)
  chassis.add(underSplitter)

  // Center recessed dark radiator mesh + twin vertical intake pillars
  const centerIntake = new T.Mesh(new T.BoxGeometry(0.68, 0.155, 0.06), darkHousingMat)
  centerIntake.position.set(0, 0.262, -2.235)
  chassis.add(centerIntake)
  for (const dy of [-0.04, 0, 0.04]) {
    const meshBar = new T.Mesh(new T.BoxGeometry(0.64, 0.008, 0.066), trimMat)
    meshBar.position.set(0, 0.262 + dy, -2.238)
    chassis.add(meshBar)
  }
  for (const side of [-1, 1]) {
    // Bold vertical black accent duct flanking center grille
    const pillarDuct = new T.Mesh(new T.BoxGeometry(0.065, 0.16, 0.072), darkHousingMat)
    pillarDuct.position.set(side * 0.295, 0.262, -2.228)
    pillarDuct.rotation.z = side * 0.12
    chassis.add(pillarDuct)

    // Painted silver diagonal strake separating center grille from outer vent
    const strake = new T.Mesh(new T.BoxGeometry(0.075, 0.19, 0.09), paintMat)
    strake.position.set(side * 0.375, 0.275, -2.215)
    strake.rotation.set(0, side * -0.16, side * 0.22)
    chassis.add(strake)

    // Outer wide trapezoidal black cooling intake
    const outerVent = new T.Mesh(new T.BoxGeometry(0.42, 0.165, 0.07), darkHousingMat)
    outerVent.position.set(side * 0.61, 0.278, -2.185)
    outerVent.rotation.y = side * -0.22
    chassis.add(outerVent)

    // Horizontal louver divider bar splitting outer intake cleanly in half
    const divider = new T.Mesh(new T.BoxGeometry(0.41, 0.018, 0.076), trimMat)
    divider.position.set(side * 0.61, 0.282, -2.19)
    divider.rotation.y = side * -0.22
    chassis.add(divider)

    // Slim horizontal bumper surround frame & DRL strip already positioned above vent
    const drlHousing = new T.Mesh(new T.BoxGeometry(0.38, 0.032, 0.036), darkHousingMat)
    drlHousing.position.set(side * 0.56, 0.398, -2.178)
    drlHousing.rotation.y = side * -0.19
    chassis.add(drlHousing)

    // Parking sensor dot above inner corner of each outer intake
    const sensor = new T.Mesh(new T.CircleGeometry(0.012, 12), darkHousingMat)
    sensor.position.set(side * 0.365, 0.415, -2.238)
    sensor.rotation.y = side * -0.16
    chassis.add(sensor)

    // Clean horizontal side marker blade wrapping ahead of front wheel arch
    const sideMarker = new T.Mesh(new T.BoxGeometry(0.022, 0.022, 0.16), darkHousingMat)
    sideMarker.position.set(side * 0.895, 0.435, -1.66)
    chassis.add(sideMarker)
    const sideMarkerStrip = new T.Mesh(new T.BoxGeometry(0.024, 0.008, 0.13), aluMat)
    sideMarkerStrip.position.set(side * 0.897, 0.435, -1.66)
    chassis.add(sideMarkerStrip)
  }

  // Rear German-style license plate ("S GO 4090") — front left clean per reference image!
  const plateTex = createLicensePlateTex('S GO 4090')
  const plateMat = plateTex
    ? new T.MeshStandardMaterial({ map: plateTex, roughness: 0.36, metalness: 0.08 })
    : new T.MeshStandardMaterial({ color: 0xeff2f4, roughness: 0.4 })

  // 4. Flush rear engine decklid grille slats + twin vertical high-mount red brake lights
  const deckGrille = new T.Mesh(new T.BoxGeometry(0.84, 0.02, 0.32), darkHousingMat)
  deckGrille.position.set(0, 0.855, 1.72)
  deckGrille.rotation.x = 0.21
  chassis.add(deckGrille)
  for (let i = -5; i <= 5; i++) {
    const slat = new T.Mesh(new T.BoxGeometry(0.01, 0.024, 0.30), aluMat)
    slat.position.set(i * 0.072, 0.86, 1.72)
    slat.rotation.x = 0.21
    chassis.add(slat)
  }
  const highStopGroup = new T.Group()
  highStopGroup.name = 'HighMountStop'
  for (const dx of [-0.042, 0.042]) {
    const highStop = new T.Mesh(new T.BoxGeometry(0.016, 0.026, 0.18), brakeMat)
    highStop.position.set(dx, 0.864, 1.72)
    highStop.rotation.x = 0.21
    highStopGroup.add(highStop)
  }
  chassis.add(highStopGroup)

  // Factory-installed continuous full-width 992 Rear LED Light Bar & Housing
  const rearLightUnit = new T.Group()
  rearLightUnit.name = 'RearLightUnit'

  // Gloss-black smoked housing strip flush against the curved rear fascia
  const lightBarRecess = new T.Mesh(new T.BoxGeometry(1.52, 0.088, 0.056), darkHousingMat)
  lightBarRecess.name = 'RearLightHousing'
  lightBarRecess.position.set(0, 0.655, 2.212)
  rearLightUnit.add(lightBarRecess)

  // Signature razor-thin continuous glowing red LED light bar
  const lightBar = new T.Mesh(new T.BoxGeometry(1.48, 0.020, 0.028), tailMat)
  lightBar.name = 'RearLightBar'
  lightBar.position.set(0, 0.672, 2.238)
  rearLightUnit.add(lightBar)

  // Outer translucent smoked glass strip across full width
  const rearGlass = new T.Mesh(new T.BoxGeometry(1.50, 0.072, 0.012), glassCoverMat)
  rearGlass.name = 'RearLightGlass'
  rearGlass.position.set(0, 0.658, 2.244)
  rearLightUnit.add(rearGlass)

  // Separate controllable outer Brake lights, Amber Indicators, and Reverse lights
  for (const side of [-1, 1]) {
    const tag = side < 0 ? 'L' : 'R'
    const brakeBlade = new T.Mesh(new T.BoxGeometry(0.30, 0.028, 0.028), brakeMat)
    brakeBlade.name = `BrakeLight_${tag}`
    brakeBlade.position.set(side * 0.56, 0.668, 2.240)
    rearLightUnit.add(brakeBlade)

    const rearInd = new T.Mesh(new T.BoxGeometry(0.18, 0.011, 0.028), indicatorMat)
    rearInd.name = `IndicatorRear_${tag}`
    rearInd.position.set(side * 0.61, 0.642, 2.240)
    rearLightUnit.add(rearInd)

    const revLight = new T.Mesh(new T.BoxGeometry(0.12, 0.011, 0.028), reverseMat)
    revLight.name = `ReverseLight_${tag}`
    revLight.position.set(side * 0.42, 0.642, 2.240)
    rearLightUnit.add(revLight)
  }
  chassis.add(rearLightUnit)

  // Crisp "PORSCHE" wordmark centered inside the rear light bar recess
  if (wordTex) {
    const wordmark = new T.Mesh(
      new T.PlaneGeometry(0.52, 0.048),
      new T.MeshStandardMaterial({ map: wordTex, transparent: true, emissive: 0x3a4048, emissiveIntensity: 0.4 })
    )
    wordmark.position.set(0, 0.632, 2.242)
    chassis.add(wordmark)
  }

  // Rear license plate recess & matching "S GO 4090" plate
  const rearPlate = new T.Mesh(new T.BoxGeometry(0.48, 0.105, 0.02), plateMat)
  rearPlate.position.set(0, 0.42, 2.25)
  chassis.add(rearPlate)

  // Flush lower rear bumper diffuser
  const diffuser = new T.Mesh(new T.BoxGeometry(1.38, 0.14, 0.16), darkHousingMat)
  diffuser.position.set(0, 0.275, 2.17)
  chassis.add(diffuser)

  // Flush pop-out silver door handles
  for (const side of [-1, 1]) {
    const handle = new T.Mesh(new T.BoxGeometry(0.02, 0.026, 0.14), aluMat)
    handle.position.set(side * 0.885, 0.70, 0.12)
    chassis.add(handle)
  }

  addMirror(chassis, 0.84, 0.79, -0.50, paintMat, trimMat)
  addExhaustTips(chassis, [[-0.42, 0.27, 2.24], [0.42, 0.27, 2.24]], 0.058, 0.12, chromeMat, glowMat)
}

function buildNissanGTR(
  chassis: T.Group,
  paintMat: T.MeshPhysicalMaterial,
  trimMat: T.MeshStandardMaterial,
  glassMat: T.MeshPhysicalMaterial,
  chromeMat: T.MeshStandardMaterial,
  headlightMat: T.MeshStandardMaterial,
  drlMat: T.MeshStandardMaterial,
  tailMat: T.MeshStandardMaterial,
  brakeMat: T.MeshStandardMaterial,
  glowMat: T.MeshStandardMaterial
) {
  const body = new T.Mesh(
    createLoftedBody([
      { z: -2.35, bottom: 0.14, belt: 0.54, width: 0.76 },
      { z: -2.05, bottom: 0.14, belt: 0.72, width: 0.92 },
      { z: -1.42, bottom: 0.14, belt: 0.84, width: 0.96, flare: 0.03 },
      { z: -0.75, bottom: 0.15, belt: 0.88, width: 0.93 },
      { z: 0.20, bottom: 0.15, belt: 0.91, width: 0.93 },
      { z: 1.05, bottom: 0.15, belt: 0.94, width: 0.96, flare: 0.03 },
      { z: 1.42, bottom: 0.15, belt: 0.93, width: 0.95, flare: 0.03 },
      { z: 2.02, bottom: 0.18, belt: 0.89, width: 0.91 },
      { z: 2.34, bottom: 0.22, belt: 0.84, width: 0.86 }
    ]),
    paintMat
  )
  body.castShadow = true
  body.receiveShadow = true
  chassis.add(body)

  const canopy = new T.Mesh(
    createGreenhouse([
      { z: -0.82, baseY: 0.85, topY: 0.88, baseW: 0.78, topW: 0.64 },
      { z: -0.32, baseY: 0.88, topY: 1.33, baseW: 0.80, topW: 0.61 },
      { z: 0.38, baseY: 0.90, topY: 1.35, baseW: 0.80, topW: 0.61 },
      { z: 1.08, baseY: 0.92, topY: 1.24, baseW: 0.78, topW: 0.59 },
      { z: 1.56, baseY: 0.91, topY: 0.95, baseW: 0.76, topW: 0.58 }
    ]),
    glassMat
  )
  canopy.castShadow = true
  chassis.add(canopy)

  const roof = new T.Mesh(new T.BoxGeometry(1.16, 0.045, 0.96), paintMat)
  roof.position.set(0, 1.34, 0.06)
  chassis.add(roof)

  // Signature front V-motion blacked-out intake & carbon splitter
  const frontMask = new T.Mesh(new T.BoxGeometry(1.18, 0.38, 0.12), trimMat)
  frontMask.position.set(0, 0.36, -2.31)
  chassis.add(frontMask)
  const splitter = new T.Mesh(new T.BoxGeometry(1.88, 0.045, 0.26), trimMat)
  splitter.position.set(0, 0.15, -2.26)
  chassis.add(splitter)

  // Swept angular headlights with lightning-bolt DRL
  for (const side of [-1, 1]) {
    const hl = new T.Mesh(new T.BoxGeometry(0.32, 0.085, 0.34), headlightMat)
    hl.position.set(side * 0.72, 0.67, -2.06)
    hl.rotation.set(0.28, side * -0.26, 0)
    chassis.add(hl)
    const drl = new T.Mesh(new T.BoxGeometry(0.30, 0.02, 0.32), drlMat)
    drl.position.set(side * 0.72, 0.64, -2.09)
    drl.rotation.set(0.28, side * -0.26, 0)
    chassis.add(drl)

    // Fender vent badge behind front wheel
    const vent = new T.Mesh(new T.BoxGeometry(0.03, 0.18, 0.24), trimMat)
    vent.position.set(side * 0.95, 0.63, -0.82)
    chassis.add(vent)
  }

  // Iconic QUAD ROUND GT-R taillights (outer larger, inner smaller)
  const rearPanel = new T.Mesh(new T.BoxGeometry(1.70, 0.22, 0.08), trimMat)
  rearPanel.position.set(0, 0.70, 2.31)
  chassis.add(rearPanel)
  for (const side of [-1, 1]) {
    for (const [dx, r] of [[0.64, 0.082], [0.43, 0.064]]) {
      const ring = new T.Mesh(new T.TorusGeometry(r, 0.017, 10, 24), tailMat)
      ring.position.set(side * dx, 0.71, 2.352)
      chassis.add(ring)
      const inner = new T.Mesh(new T.CircleGeometry(r * 0.65, 16), brakeMat)
      inner.position.set(side * dx, 0.71, 2.345)
      chassis.add(inner)
    }
  }

  // Tall sculpted pedestal rear GT wing
  const wing = new T.Mesh(new T.BoxGeometry(1.68, 0.045, 0.24), paintMat)
  wing.position.set(0, 1.07, 2.16)
  wing.castShadow = true
  chassis.add(wing)
  for (const side of [-1, 1]) {
    const pylon = new T.Mesh(new T.BoxGeometry(0.045, 0.21, 0.16), trimMat)
    pylon.position.set(side * 0.54, 0.96, 2.14)
    chassis.add(pylon)
    const endplate = new T.Mesh(new T.BoxGeometry(0.025, 0.11, 0.26), paintMat)
    endplate.position.set(side * 0.84, 1.07, 2.16)
    chassis.add(endplate)
  }

  // Aggressive rear diffuser & iconic quad exhausts
  const diffuser = new T.Mesh(new T.BoxGeometry(1.62, 0.19, 0.2), trimMat)
  diffuser.position.set(0, 0.26, 2.27)
  chassis.add(diffuser)

  addMirror(chassis, 0.90, 0.85, -0.58, paintMat, trimMat)
  addExhaustTips(
    chassis,
    [[-0.58, 0.25, 2.34], [-0.44, 0.25, 2.34], [0.44, 0.25, 2.34], [0.58, 0.25, 2.34]],
    0.046,
    0.15,
    chromeMat,
    glowMat
  )
}

function buildSupra(
  chassis: T.Group,
  paintMat: T.MeshPhysicalMaterial,
  trimMat: T.MeshStandardMaterial,
  glassMat: T.MeshPhysicalMaterial,
  chromeMat: T.MeshStandardMaterial,
  headlightMat: T.MeshStandardMaterial,
  drlMat: T.MeshStandardMaterial,
  tailMat: T.MeshStandardMaterial,
  brakeMat: T.MeshStandardMaterial,
  glowMat: T.MeshStandardMaterial
) {
  // Long hood, compact rear-set cabin, bold bulging rear haunches
  const body = new T.Mesh(
    createLoftedBody([
      { z: -2.18, bottom: 0.13, belt: 0.48, width: 0.68 },
      { z: -1.88, bottom: 0.13, belt: 0.68, width: 0.88 },
      { z: -1.24, bottom: 0.13, belt: 0.79, width: 0.91, flare: 0.03 },
      { z: -0.52, bottom: 0.14, belt: 0.82, width: 0.89 },
      { z: 0.25, bottom: 0.14, belt: 0.84, width: 0.88 },
      { z: 0.92, bottom: 0.14, belt: 0.90, width: 0.96, flare: 0.05 }, // Dramatic A90 haunches
      { z: 1.32, bottom: 0.14, belt: 0.88, width: 0.95, flare: 0.04 },
      { z: 1.88, bottom: 0.17, belt: 0.80, width: 0.86 },
      { z: 2.16, bottom: 0.21, belt: 0.73, width: 0.76 }
    ]),
    paintMat
  )
  body.castShadow = true
  body.receiveShadow = true
  chassis.add(body)

  // Signature A90 double-bubble roof greenhouse
  const canopy = new T.Mesh(
    createGreenhouse([
      { z: -0.45, baseY: 0.80, topY: 0.84, baseW: 0.73, topW: 0.58 },
      { z: 0.02, baseY: 0.82, topY: 1.27, baseW: 0.74, topW: 0.53 },
      { z: 0.54, baseY: 0.84, topY: 1.28, baseW: 0.74, topW: 0.52 },
      { z: 1.15, baseY: 0.88, topY: 1.09, baseW: 0.72, topW: 0.54 },
      { z: 1.62, baseY: 0.83, topY: 0.86, baseW: 0.68, topW: 0.50 }
    ], true),
    glassMat
  )
  canopy.castShadow = true
  chassis.add(canopy)

  const roof = new T.Mesh(
    createGreenhouse([
      { z: 0.04, baseY: 1.25, topY: 1.28, baseW: 0.52, topW: 0.40 },
      { z: 0.54, baseY: 1.25, topY: 1.29, baseW: 0.52, topW: 0.40 }
    ], true),
    paintMat
  )
  chassis.add(roof)

  // Integrated sharp ducktail trunk spoiler
  const ducktail = new T.Mesh(new T.BoxGeometry(1.42, 0.065, 0.21), paintMat)
  ducktail.position.set(0, 0.81, 2.02)
  ducktail.rotation.x = -0.32
  ducktail.castShadow = true
  chassis.add(ducktail)

  // Sculpted front intakes
  for (const [x, w] of [[-0.58, 0.46], [0, 0.52], [0.58, 0.46]]) {
    const intake = new T.Mesh(new T.BoxGeometry(w, 0.2, 0.08), trimMat)
    intake.position.set(x, 0.28, -2.14)
    chassis.add(intake)
  }

  // Sleek curved Supra headlights & horizontal blade taillights
  for (const side of [-1, 1]) {
    const hl = new T.Mesh(new T.BoxGeometry(0.42, 0.075, 0.24), headlightMat)
    hl.position.set(side * 0.62, 0.58, -1.96)
    hl.rotation.set(0.28, side * -0.32, side * -0.1)
    chassis.add(hl)
    const drl = new T.Mesh(new T.BoxGeometry(0.38, 0.02, 0.16), drlMat)
    drl.position.set(side * 0.62, 0.54, -1.99)
    chassis.add(drl)

    const tl = new T.Mesh(new T.BoxGeometry(0.46, 0.055, 0.05), tailMat)
    tl.position.set(side * 0.56, 0.66, 2.16)
    chassis.add(tl)
    const tb = new T.Mesh(new T.BoxGeometry(0.30, 0.028, 0.052), brakeMat)
    tb.position.set(side * 0.58, 0.66, 2.165)
    chassis.add(tb)

    const doorVent = new T.Mesh(new T.BoxGeometry(0.03, 0.26, 0.16), trimMat)
    doorVent.position.set(side * 0.90, 0.54, 0.52)
    chassis.add(doorVent)
  }

  const diffuser = new T.Mesh(new T.BoxGeometry(1.48, 0.18, 0.18), trimMat)
  diffuser.position.set(0, 0.25, 2.12)
  chassis.add(diffuser)

  addMirror(chassis, 0.85, 0.80, -0.25, trimMat, trimMat)
  addExhaustTips(chassis, [[-0.50, 0.25, 2.17], [0.50, 0.25, 2.17]], 0.052, 0.14, chromeMat, glowMat)
}

function buildBMWM4(
  chassis: T.Group,
  paintMat: T.MeshPhysicalMaterial,
  trimMat: T.MeshStandardMaterial,
  glassMat: T.MeshPhysicalMaterial,
  chromeMat: T.MeshStandardMaterial,
  headlightMat: T.MeshStandardMaterial,
  drlMat: T.MeshStandardMaterial,
  tailMat: T.MeshStandardMaterial,
  brakeMat: T.MeshStandardMaterial,
  glowMat: T.MeshStandardMaterial
) {
  const body = new T.Mesh(
    createLoftedBody([
      { z: -2.38, bottom: 0.14, belt: 0.55, width: 0.78 },
      { z: -2.02, bottom: 0.14, belt: 0.76, width: 0.92 },
      { z: -1.42, bottom: 0.14, belt: 0.85, width: 0.95, flare: 0.035 },
      { z: -0.78, bottom: 0.15, belt: 0.88, width: 0.92 },
      { z: 0.25, bottom: 0.15, belt: 0.90, width: 0.92 },
      { z: 1.05, bottom: 0.15, belt: 0.92, width: 0.95, flare: 0.035 },
      { z: 1.44, bottom: 0.15, belt: 0.91, width: 0.95, flare: 0.03 },
      { z: 2.04, bottom: 0.18, belt: 0.86, width: 0.89 },
      { z: 2.38, bottom: 0.22, belt: 0.81, width: 0.83 }
    ]),
    paintMat
  )
  body.castShadow = true
  body.receiveShadow = true
  chassis.add(body)

  const canopy = new T.Mesh(
    createGreenhouse([
      { z: -0.82, baseY: 0.85, topY: 0.89, baseW: 0.78, topW: 0.64 },
      { z: -0.28, baseY: 0.88, topY: 1.36, baseW: 0.80, topW: 0.61 },
      { z: 0.44, baseY: 0.89, topY: 1.37, baseW: 0.80, topW: 0.61 },
      { z: 1.12, baseY: 0.90, topY: 1.24, baseW: 0.78, topW: 0.59 },
      { z: 1.62, baseY: 0.87, topY: 0.92, baseW: 0.75, topW: 0.57 }
    ]),
    glassMat
  )
  canopy.castShadow = true
  chassis.add(canopy)

  // Signature carbon roof panel
  const carbonRoof = new T.Mesh(new T.BoxGeometry(1.18, 0.04, 1.04), trimMat)
  carbonRoof.position.set(0, 1.36, 0.08)
  chassis.add(carbonRoof)

  // Iconic G82 tall vertical twin kidney grille
  for (const side of [-1, 1]) {
    const kidney = new T.Mesh(new T.BoxGeometry(0.24, 0.42, 0.08), trimMat)
    kidney.position.set(side * 0.16, 0.42, -2.36)
    chassis.add(kidney)
    for (let s = -1; s <= 1; s++) {
      const bar = new T.Mesh(new T.BoxGeometry(0.22, 0.014, 0.09), chromeMat)
      bar.position.set(side * 0.16, 0.42 + s * 0.11, -2.365)
      chassis.add(bar)
    }

    // Sharp laser headlights + dual L DRLs
    const hl = new T.Mesh(new T.BoxGeometry(0.36, 0.072, 0.24), headlightMat)
    hl.position.set(side * 0.65, 0.65, -2.20)
    hl.rotation.set(0.2, side * -0.24, 0)
    chassis.add(hl)
    const drl = new T.Mesh(new T.BoxGeometry(0.32, 0.02, 0.20), drlMat)
    drl.position.set(side * 0.65, 0.62, -2.23)
    drl.rotation.set(0.2, side * -0.24, 0)
    chassis.add(drl)

    // L-shaped red rear taillights
    const tl = new T.Mesh(new T.BoxGeometry(0.46, 0.055, 0.05), tailMat)
    tl.position.set(side * 0.56, 0.72, 2.36)
    chassis.add(tl)
    const tb = new T.Mesh(new T.BoxGeometry(0.36, 0.028, 0.052), brakeMat)
    tb.position.set(side * 0.56, 0.72, 2.365)
    chassis.add(tb)
  }

  // Carbon trunk lip spoiler
  const lip = new T.Mesh(new T.BoxGeometry(1.48, 0.036, 0.12), trimMat)
  lip.position.set(0, 0.85, 2.29)
  chassis.add(lip)

  const diffuser = new T.Mesh(new T.BoxGeometry(1.66, 0.19, 0.18), trimMat)
  diffuser.position.set(0, 0.25, 2.31)
  chassis.add(diffuser)

  addMirror(chassis, 0.89, 0.84, -0.58, trimMat, trimMat)
  addExhaustTips(
    chassis,
    [[-0.56, 0.25, 2.37], [-0.42, 0.25, 2.37], [0.42, 0.25, 2.37], [0.56, 0.25, 2.37]],
    0.044,
    0.15,
    chromeMat,
    glowMat
  )
}

function buildHuracan(
  chassis: T.Group,
  paintMat: T.MeshPhysicalMaterial,
  trimMat: T.MeshStandardMaterial,
  glassMat: T.MeshPhysicalMaterial,
  chromeMat: T.MeshStandardMaterial,
  headlightMat: T.MeshStandardMaterial,
  drlMat: T.MeshStandardMaterial,
  tailMat: T.MeshStandardMaterial,
  brakeMat: T.MeshStandardMaterial,
  glowMat: T.MeshStandardMaterial
) {
  // Ultra-low wide mid-engine wedge silhouette
  const body = new T.Mesh(
    createLoftedBody([
      { z: -2.26, bottom: 0.11, belt: 0.38, width: 0.72 },
      { z: -1.86, bottom: 0.11, belt: 0.56, width: 0.92 },
      { z: -1.31, bottom: 0.12, belt: 0.69, width: 0.98, flare: 0.03 },
      { z: -0.68, bottom: 0.12, belt: 0.74, width: 0.95 },
      { z: 0.22, bottom: 0.12, belt: 0.79, width: 0.96 },
      { z: 0.92, bottom: 0.12, belt: 0.84, width: 0.99, flare: 0.04 }, // Wide V10 engine bay haunches
      { z: 1.32, bottom: 0.12, belt: 0.85, width: 0.99, flare: 0.035 },
      { z: 1.94, bottom: 0.15, belt: 0.78, width: 0.93 },
      { z: 2.24, bottom: 0.20, belt: 0.71, width: 0.88 }
    ]),
    paintMat
  )
  body.castShadow = true
  body.receiveShadow = true
  chassis.add(body)

  // Sweeping sharp wedge canopy
  const canopy = new T.Mesh(
    createGreenhouse([
      { z: -1.16, baseY: 0.66, topY: 0.69, baseW: 0.74, topW: 0.60 },
      { z: -0.34, baseY: 0.75, topY: 1.15, baseW: 0.78, topW: 0.56 },
      { z: 0.32, baseY: 0.79, topY: 1.17, baseW: 0.79, topW: 0.56 },
      { z: 1.05, baseY: 0.83, topY: 1.06, baseW: 0.76, topW: 0.54 },
      { z: 1.74, baseY: 0.79, topY: 0.82, baseW: 0.70, topW: 0.52 }
    ]),
    glassMat
  )
  canopy.castShadow = true
  chassis.add(canopy)

  // Louvered rear V10 engine bay slats
  for (let i = 0; i < 4; i++) {
    const slat = new T.Mesh(new T.BoxGeometry(0.92 - i * 0.05, 0.022, 0.11), trimMat)
    slat.position.set(0, 0.96 - i * 0.038, 1.05 + i * 0.21)
    slat.rotation.x = 0.18
    chassis.add(slat)
  }

  // Aggressive hexagonal front splitter intakes
  const splitter = new T.Mesh(new T.BoxGeometry(1.90, 0.04, 0.26), trimMat)
  splitter.position.set(0, 0.13, -2.18)
  chassis.add(splitter)
  for (const side of [-1, 1]) {
    const intake = new T.Mesh(new T.BoxGeometry(0.58, 0.15, 0.08), trimMat)
    intake.position.set(side * 0.54, 0.25, -2.23)
    chassis.add(intake)

    // Angular Y-inspired LED headlights
    const hl = new T.Mesh(new T.BoxGeometry(0.38, 0.06, 0.28), headlightMat)
    hl.position.set(side * 0.66, 0.50, -1.96)
    hl.rotation.set(0.34, side * -0.26, 0)
    chassis.add(hl)
    const drl = new T.Mesh(new T.BoxGeometry(0.34, 0.018, 0.24), drlMat)
    drl.position.set(side * 0.66, 0.48, -1.99)
    drl.rotation.set(0.34, side * -0.26, 0)
    chassis.add(drl)

    // Dramatic side V10 engine intakes
    const sideIntake = new T.Mesh(new T.BoxGeometry(0.055, 0.30, 0.44), trimMat)
    sideIntake.position.set(side * 0.98, 0.56, 0.68)
    chassis.add(sideIntake)

    // Crisp rear Y-strip taillights
    const tl = new T.Mesh(new T.BoxGeometry(0.54, 0.048, 0.05), tailMat)
    tl.position.set(side * 0.56, 0.63, 2.24)
    chassis.add(tl)
    const tb = new T.Mesh(new T.BoxGeometry(0.38, 0.025, 0.052), brakeMat)
    tb.position.set(side * 0.56, 0.63, 2.245)
    chassis.add(tb)
  }

  // Rear grille & fierce vertical-fin diffuser
  const rearGrille = new T.Mesh(new T.BoxGeometry(1.74, 0.22, 0.06), trimMat)
  rearGrille.position.set(0, 0.56, 2.22)
  chassis.add(rearGrille)
  const diffuser = new T.Mesh(new T.BoxGeometry(1.68, 0.22, 0.20), trimMat)
  diffuser.position.set(0, 0.24, 2.18)
  chassis.add(diffuser)
  for (let i = -3; i <= 3; i++) {
    const fin = new T.Mesh(new T.BoxGeometry(0.024, 0.22, 0.22), trimMat)
    fin.position.set(i * 0.22, 0.24, 2.21)
    chassis.add(fin)
  }

  addMirror(chassis, 0.92, 0.72, -0.58, paintMat, trimMat)
  // Signature high-mounted central twin Huracán EVO exhausts
  addExhaustTips(chassis, [[-0.28, 0.44, 2.24], [0.28, 0.44, 2.24]], 0.058, 0.14, chromeMat, glowMat)
}

export function createCarModel(
  carId: CarId,
  paintId?: string,
  wheelId?: WheelId,
  envMap?: T.Texture
): CarRig {
  const spec = getVehicle(carId)
  const initialPaint = getPaint(spec, paintId)
  const initialWheel = getWheel(wheelId)

  const group = new T.Group()
  group.name = `Vehicle:${spec.id}`
  const chassis = new T.Group()
  chassis.name = 'Chassis'
  group.add(chassis)

  // Shared premium automotive PBR materials
  const paintMat = new T.MeshPhysicalMaterial({
    name: 'BodyPaint',
    color: initialPaint.hex,
    metalness: initialPaint.metalness,
    roughness: initialPaint.roughness,
    clearcoat: initialPaint.clearcoat,
    clearcoatRoughness: initialPaint.clearcoatRoughness,
    envMap: envMap ?? null,
    envMapIntensity: 1.35
  })
  const trimMat = new T.MeshStandardMaterial({
    name: 'AeroTrim',
    color: 0x1a1d22,
    metalness: 0.45,
    roughness: 0.48,
    envMap: envMap ?? null
  })
  const glassMat = new T.MeshPhysicalMaterial({
    name: 'TintedGlass',
    color: 0x0b1218,
    metalness: 0.1,
    roughness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    envMap: envMap ?? null,
    envMapIntensity: 1.85
  })
  const chromeMat = new T.MeshStandardMaterial({
    name: 'Chrome',
    color: 0xe6e9ed,
    metalness: 0.96,
    roughness: 0.12,
    envMap: envMap ?? null
  })
  const headlightMat = new T.MeshStandardMaterial({
    name: 'HeadlightLens',
    color: 0xd8e4f0,
    emissive: 0xeaf4ff,
    emissiveIntensity: 0.35,
    roughness: 0.1,
    metalness: 0.3
  })
  const drlMat = new T.MeshStandardMaterial({
    name: 'DRL',
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.15,
    roughness: 0.1
  })
  const tailMat = new T.MeshStandardMaterial({
    name: 'TailLight',
    color: 0x990b12,
    emissive: 0xe61922,
    emissiveIntensity: 1.1,
    roughness: 0.15
  })
  const brakeMat = new T.MeshStandardMaterial({
    name: 'BrakeLight',
    color: 0xff2222,
    emissive: 0xff1e24,
    emissiveIntensity: 0.35,
    roughness: 0.12
  })
  const glowMat = new T.MeshStandardMaterial({
    name: 'ExhaustCore',
    color: 0x101012,
    emissive: 0xff621a,
    emissiveIntensity: 0,
    roughness: 0.8
  })

  // Construct authentic car coachwork
  switch (spec.id) {
    case 'porsche-911':
      buildPorsche911(chassis, paintMat, trimMat, glassMat, chromeMat, headlightMat, drlMat, tailMat, brakeMat, glowMat)
      break
    case 'nissan-gtr-r35':
      buildNissanGTR(chassis, paintMat, trimMat, glassMat, chromeMat, headlightMat, drlMat, tailMat, brakeMat, glowMat)
      break
    case 'toyota-gr-supra':
      buildSupra(chassis, paintMat, trimMat, glassMat, chromeMat, headlightMat, drlMat, tailMat, brakeMat, glowMat)
      break
    case 'bmw-m4':
      buildBMWM4(chassis, paintMat, trimMat, glassMat, chromeMat, headlightMat, drlMat, tailMat, brakeMat, glowMat)
      break
    case 'lamborghini-huracan':
      buildHuracan(chassis, paintMat, trimMat, glassMat, chromeMat, headlightMat, drlMat, tailMat, brakeMat, glowMat)
      break
  }

  // Build underbody shadow floor plate so car always looks grounded
  const underbody = new T.Mesh(
    new T.BoxGeometry(spec.widthM * 0.84, 0.06, spec.lengthM * 0.86),
    new T.MeshBasicMaterial({ color: 0x050608 })
  )
  underbody.position.set(0, 0.16, 0)
  chassis.add(underbody)

  // Headlight volumetric cones (visible when illuminated in garage or driving)
  const beamGroup = new T.Group()
  const beamMat = new T.MeshBasicMaterial({
    color: 0xf0f6ff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide
  })
  for (const side of [-1, 1]) {
    const cone = new T.Mesh(new T.ConeGeometry(0.95, 4.8, 20, 1, true), beamMat)
    cone.rotation.x = Math.PI / 2 - 0.12
    cone.position.set(side * (spec.widthM * 0.34), 0.45, -spec.lengthM * 0.5 - 2.1)
    beamGroup.add(cone)
  }
  chassis.add(beamGroup)

  // Wheel mounting anchors
  const halfWB = spec.wheelbaseM * 0.5
  const frontX = spec.frontTrackM * 0.5
  const rearX = spec.rearTrackM * 0.5
  const wheelCoords: [string, number, number, number, number][] = [
    ['FL', -frontX, -halfWB, 0.255, -1],
    ['FR', frontX, -halfWB, 0.255, 1],
    ['RL', -rearX, halfWB, 0.295, -1],
    ['RR', rearX, halfWB, 0.295, 1]
  ]

  let uprights: T.Object3D[] = []
  let wheels: T.Object3D[] = []
  let caliperMats: T.MeshStandardMaterial[] = []
  let currentCaliperHex = initialPaint.caliperHex
  let currentWheel = initialWheel
  let currentWheelFinish: WheelFinishId = 'default'

  // Optional aftermarket body kit attachments (scaled to vehicle dimensions)
  const kitMat = new T.MeshStandardMaterial({
    color: 0x16191e,
    metalness: 0.55,
    roughness: 0.32,
    envMap: envMap ?? null
  })
  const halfL = spec.lengthM * 0.5
  const halfW = spec.widthM * 0.5

  const sportSplitter = new T.Mesh(new T.BoxGeometry(spec.widthM * 0.96, 0.032, 0.24), kitMat)
  sportSplitter.position.set(0, 0.135, -halfL + 0.04)
  sportSplitter.visible = false
  chassis.add(sportSplitter)

  const carbonSplitter = new T.Group()
  const cLip = new T.Mesh(new T.BoxGeometry(spec.widthM * 1.03, 0.036, 0.34), kitMat)
  cLip.position.set(0, 0.13, -halfL + 0.02)
  carbonSplitter.add(cLip)
  for (const side of [-1, 1]) {
    const canard = new T.Mesh(new T.BoxGeometry(0.08, 0.065, 0.22), kitMat)
    canard.position.set(side * (halfW + 0.01), 0.19, -halfL + 0.18)
    canard.rotation.z = side * 0.25
    carbonSplitter.add(canard)
  }
  carbonSplitter.visible = false
  chassis.add(carbonSplitter)

  const aeroSkirts = new T.Group()
  for (const side of [-1, 1]) {
    const skirt = new T.Mesh(new T.BoxGeometry(0.11, 0.038, spec.wheelbaseM * 0.72), kitMat)
    skirt.position.set(side * (halfW - 0.01), 0.145, 0)
    aeroSkirts.add(skirt)
    const fin = new T.Mesh(new T.BoxGeometry(0.06, 0.11, 0.16), kitMat)
    fin.position.set(side * (halfW + 0.01), 0.18, spec.wheelbaseM * 0.34)
    aeroSkirts.add(fin)
  }
  aeroSkirts.visible = false
  chassis.add(aeroSkirts)

  const ducktailKit = new T.Mesh(new T.BoxGeometry(spec.widthM * 0.78, 0.065, 0.2), paintMat)
  ducktailKit.position.set(0, spec.id === 'lamborghini-huracan' ? 0.8 : 0.87, halfL - 0.14)
  ducktailKit.rotation.x = -0.34
  ducktailKit.castShadow = true
  ducktailKit.visible = false
  chassis.add(ducktailKit)

  const gtWingKit = new T.Group()
  const wingBlade = new T.Mesh(new T.BoxGeometry(spec.widthM * 0.98, 0.042, 0.26), kitMat)
  wingBlade.position.set(0, spec.heightM * 0.86, halfL - 0.14)
  wingBlade.rotation.x = 0.08
  wingBlade.castShadow = true
  gtWingKit.add(wingBlade)
  for (const side of [-1, 1]) {
    const pylon = new T.Mesh(new T.BoxGeometry(0.032, 0.26, 0.14), kitMat)
    pylon.position.set(side * 0.44, spec.heightM * 0.74, halfL - 0.16)
    gtWingKit.add(pylon)
    const plate = new T.Mesh(new T.BoxGeometry(0.024, 0.14, 0.30), kitMat)
    plate.position.set(side * (spec.widthM * 0.49), spec.heightM * 0.86, halfL - 0.14)
    gtWingKit.add(plate)
  }
  gtWingKit.visible = false
  chassis.add(gtWingKit)

  function mountWheels(option: WheelOption, finishId: WheelFinishId = 'default') {
    currentWheel = option
    currentWheelFinish = finishId
    const finish = finishId === 'default' ? undefined : WHEEL_FINISHES.find(f => f.id === finishId)
    const resolved: WheelOption = finish
      ? { ...option, finishHex: finish.hex, metalness: finish.metalness, roughness: finish.roughness }
      : option
    for (const u of uprights) group.remove(u)
    uprights = []
    wheels = []
    caliperMats = []
    for (const [id, x, z, width, side] of wheelCoords) {
      const { upright, spinner, caliperMat } = buildWheelAssembly(resolved, radius, width, side, currentCaliperHex)
      upright.name = 'Upright' + id
      spinner.name = 'Wheel' + id
      upright.position.set(x, radius, z)
      group.add(upright)
      uprights.push(upright)
      wheels.push(spinner)
      caliperMats.push(caliperMat)
    }
  }
  mountWheels(initialWheel, currentWheelFinish)

  function applyBodyKit(kit: Partial<BodyKitConfig>) {
    if (kit.splitter !== undefined) {
      sportSplitter.visible = kit.splitter === 'sport'
      carbonSplitter.visible = kit.splitter === 'carbon-gt'
    }
    if (kit.spoiler !== undefined) {
      ducktailKit.visible = kit.spoiler === 'ducktail'
      gtWingKit.visible = kit.spoiler === 'gt-wing'
    }
    if (kit.skirts !== undefined) {
      aeroSkirts.visible = kit.skirts === 'aero'
    }
    if (kit.exhaust !== undefined) {
      if (kit.exhaust === 'chrome') {
        chromeMat.color.setHex(0xe6e9ed)
        chromeMat.metalness = 0.96
        chromeMat.roughness = 0.12
      } else if (kit.exhaust === 'titanium') {
        chromeMat.color.setHex(0x6e8fd4)
        chromeMat.metalness = 0.92
        chromeMat.roughness = 0.18
      } else {
        chromeMat.color.setHex(0x1e2126)
        chromeMat.metalness = 0.55
        chromeMat.roughness = 0.42
      }
    }
    if (kit.tint !== undefined) {
      if (kit.tint === 'light') {
        glassMat.color.setHex(0x283644)
        glassMat.envMapIntensity = 1.4
      } else if (kit.tint === 'medium') {
        glassMat.color.setHex(0x0b1218)
        glassMat.envMapIntensity = 1.85
      } else {
        glassMat.color.setHex(0x020406)
        glassMat.envMapIntensity = 2.2
      }
    }
  }

  return {
    group,
    chassis,
    get wheels() {
      return wheels
    },
    get uprights() {
      return uprights
    },
    spec,
    setPaint(paint: PaintOption) {
      paintMat.color.setHex(paint.hex)
      paintMat.metalness = paint.metalness
      paintMat.roughness = paint.roughness
      paintMat.clearcoat = paint.clearcoat
      paintMat.clearcoatRoughness = paint.clearcoatRoughness
      currentCaliperHex = paint.caliperHex
      for (const m of caliperMats) m.color.setHex(paint.caliperHex)
    },
    setCustomPaint(hex: number) {
      paintMat.color.setHex(hex)
      paintMat.metalness = 0.65
      paintMat.roughness = 0.21
      paintMat.clearcoat = 1
      paintMat.clearcoatRoughness = 0.05
    },
    setWheels(wheel: WheelOption, finishId?: WheelFinishId) {
      mountWheels(wheel ?? currentWheel, finishId ?? currentWheelFinish)
    },
    setBodyKit: applyBodyKit,
    setHeadlights(intensity: number) {
      headlightMat.emissiveIntensity = 0.25 + intensity * 2.6
      drlMat.emissiveIntensity = 0.8 + intensity * 2.4
      tailMat.emissiveIntensity = 0.8 + intensity * 1.4
      beamMat.opacity = T.MathUtils.clamp(intensity * 0.095, 0, 0.14)
    },
    setBraking(braking: boolean, speed = 0) {
      const active = braking ? 2.6 : 0.25 + 0.35 * T.MathUtils.smoothstep(Math.abs(speed), 0.7, 11)
      brakeMat.emissiveIntensity = active
      tailMat.emissiveIntensity = braking ? 2.1 : 1.0
      chassis.traverse(o => {
        if (o instanceof T.Mesh && o.name.startsWith('ReverseLight_') && o.material instanceof T.MeshStandardMaterial) {
          o.material.emissiveIntensity = speed < -0.15 ? 2.2 : 0
        }
      })
    },
    setExhaustGlow(intensity: number) {
      glowMat.emissiveIntensity = intensity * 3.2
    },
    dispose() {
      group.traverse(obj => {
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose()
          if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose())
          else obj.material.dispose()
        }
      })
    }
  }
}
