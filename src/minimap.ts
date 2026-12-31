import { frame, length } from './map.ts'
import type { RemotePlayer } from './multiplayer.ts'

// Pre-sample the real Mount Fuji circuit once for a blazing-fast 3D-tilted minimap.
const SAMPLE_STEP = 12
const pts: { x: number; z: number }[] = []
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
for (let s = 0; s < length; s += SAMPLE_STEP) {
  const { p } = frame(s)
  pts.push({ x: p.x, z: p.z })
  if (p.x < minX) minX = p.x
  if (p.x > maxX) maxX = p.x
  if (p.z < minZ) minZ = p.z
  if (p.z > maxZ) maxZ = p.z
}
const pad = 35
minX -= pad; maxX += pad; minZ -= pad; maxZ += pad
const spanX = Math.max(1, maxX - minX)
const spanZ = Math.max(1, maxZ - minZ)

const PLAYER_COLORS = ['#e1262d', '#38bdf8', '#22c55e', '#facc15']

function project(x: number, z: number, size: number): [number, number] {
  const scale = (size - 22) / Math.max(spanX, spanZ)
  const ox = (size - spanX * scale) * 0.5
  const oz = (size - spanZ * scale) * 0.5
  return [ox + (x - minX) * scale, oz + (z - minZ) * scale]
}

export function updateMinimap(
  player: { x: number; z: number; yaw: number; slot: number } | undefined,
  remotes: RemotePlayer[]
) {
  const wrap = document.querySelector<HTMLElement>('#minimap')
  const canvas = document.querySelector<HTMLCanvasElement>('#minimap-canvas')
  if (!wrap || !canvas) return
  if (!player) {
    wrap.hidden = true
    return
  }
  wrap.hidden = false
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const W = canvas.width
  ctx.clearRect(0, 0, W, W)

  // Soft radar grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
  ctx.lineWidth = 1
  for (let i = 1; i < 4; i++) {
    const p = (W / 4) * i
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, W); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(W, p); ctx.stroke()
  }

  // Track shadow + asphalt ribbon (gives depth under 3D CSS tilt)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  pts.forEach((pt, idx) => {
    const [px, pz] = project(pt.x, pt.z, W)
    if (idx === 0) ctx.moveTo(px, pz)
    else ctx.lineTo(px, pz)
  })
  ctx.closePath()
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)'
  ctx.lineWidth = 11
  ctx.stroke()

  ctx.strokeStyle = 'rgba(235, 240, 248, 0.78)'
  ctx.lineWidth = 5.5
  ctx.stroke()

  ctx.strokeStyle = 'rgba(255, 189, 56, 0.65)'
  ctx.lineWidth = 1.4
  ctx.setLineDash([4, 4])
  ctx.stroke()
  ctx.setLineDash([])

  // Start / finish marker (s = 0)
  const [sx, sz] = project(pts[0].x, pts[0].z, W)
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(sx, sz, 4.2, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#e1262d'
  ctx.lineWidth = 2
  ctx.stroke()

  // Remote multiplayer friends (color-coded P1–P4)
  for (const r of remotes) {
    const [rx, rz] = project(r.x, r.z, W)
    const color = PLAYER_COLORS[r.slot % PLAYER_COLORS.length]
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(rx, rz, 5.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1.6
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 10px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(`P${r.slot + 1}`, rx, rz - 8)
  }

  // Local player directional arrow
  const [ux, uz] = project(player.x, player.z, W)
  ctx.save()
  ctx.translate(ux, uz)
  ctx.rotate(player.yaw)
  ctx.fillStyle = PLAYER_COLORS[player.slot % PLAYER_COLORS.length]
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(0, -8.5)
  ctx.lineTo(6.2, 6.2)
  ctx.lineTo(0, 3)
  ctx.lineTo(-6.2, 6.2)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}
