import { frame, length } from './map.ts'
import type { RemotePlayer } from './multiplayer.ts'

// Pre-sample the real Mount Fuji circuit once for a blazing-fast 3D-tilted minimap.
const SAMPLE_STEP = 12
const fujiPts: { x: number; z: number }[] = []
let fMinX = Infinity, fMaxX = -Infinity, fMinZ = Infinity, fMaxZ = -Infinity
for (let s = 0; s < length; s += SAMPLE_STEP) {
  const { p } = frame(s)
  fujiPts.push({ x: p.x, z: p.z })
  if (p.x < fMinX) fMinX = p.x
  if (p.x > fMaxX) fMaxX = p.x
  if (p.z < fMinZ) fMinZ = p.z
  if (p.z > fMaxZ) fMaxZ = p.z
}

const PLAYER_COLORS = ['#e1262d', '#38bdf8', '#22c55e', '#facc15']

export function updateMinimap(
  player: { x: number; z: number; yaw: number; slot: number } | undefined,
  remotes: RemotePlayer[],
  customTrack?: { pts: { x: number; z: number }[]; minX: number; maxX: number; minZ: number; maxZ: number; scaleToMeters?: number }
) {
  const wrap = document.querySelector<HTMLElement>('#minimap')
  const canvas = document.querySelector<HTMLCanvasElement>('#minimap-canvas')
  const label = document.querySelector<HTMLElement>('.minimap-label')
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

  const useCustom = customTrack && customTrack.pts.length > 2
  const pts = useCustom ? customTrack.pts : fujiPts
  const pad = useCustom ? 25 : 35
  const minX = (useCustom ? customTrack.minX : fMinX) - pad
  const maxX = (useCustom ? customTrack.maxX : fMaxX) + pad
  const minZ = (useCustom ? customTrack.minZ : fMinZ) - pad
  const maxZ = (useCustom ? customTrack.maxZ : fMaxZ) + pad
  const spanX = Math.max(1, maxX - minX)
  const spanZ = Math.max(1, maxZ - minZ)
  const scale = (W - 22) / Math.max(spanX, spanZ)
  const ox = (W - spanX * scale) * 0.5
  const oz = (W - spanZ * scale) * 0.5
  const project = (x: number, z: number): [number, number] => [ox + (x - minX) * scale, oz + (z - minZ) * scale]

  // Soft radar grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'
  ctx.lineWidth = 1
  for (let i = 1; i < 4; i++) {
    const p = (W / 4) * i
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, W); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(W, p); ctx.stroke()
  }

  if (useCustom) {
    // Chain nearest-neighbor points into smooth connected road strokes (no dotted clutter!)
    const remaining = pts.map(p => ({ x: p.x, z: p.z }))
    const ordered: { x: number; z: number }[] = []
    let cur = remaining.shift()!
    ordered.push(cur)
    while (remaining.length > 0) {
      let bestIdx = 0
      let bestD = Infinity
      for (let i = 0; i < remaining.length; i++) {
        const dx = remaining[i].x - cur.x
        const dz = remaining[i].z - cur.z
        const d = dx * dx + dz * dz
        if (d < bestD) { bestD = d; bestIdx = i }
      }
      cur = remaining.splice(bestIdx, 1)[0]
      ordered.push(cur)
    }

    const maxSegDist = Math.max(spanX, spanZ) * 0.14
    const drawRibbon = (stroke: string, width: number, dashed = false) => {
      ctx.strokeStyle = stroke
      ctx.lineWidth = width
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      if (dashed) ctx.setLineDash([4, 4])
      ctx.beginPath()
      let started = false
      for (let i = 0; i < ordered.length; i++) {
        const [px, pz] = project(ordered[i].x, ordered[i].z)
        if (!started) {
          ctx.moveTo(px, pz)
          started = true
        } else {
          const prev = ordered[i - 1]
          const dist = Math.hypot(ordered[i].x - prev.x, ordered[i].z - prev.z)
          if (dist < maxSegDist) ctx.lineTo(px, pz)
          else ctx.moveTo(px, pz)
        }
      }
      ctx.stroke()
      if (dashed) ctx.setLineDash([])
    }

    drawRibbon('rgba(0, 0, 0, 0.58)', 10.5)
    drawRibbon('rgba(220, 228, 240, 0.85)', 5.2)
    drawRibbon('rgba(255, 189, 56, 0.72)', 1.2, true)
  } else {
    // Draw Fuji continuous shadowed asphalt ribbon
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    pts.forEach((pt, idx) => {
      const [px, pz] = project(pt.x, pt.z)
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
  }

  // Start / finish marker placed at your actual start position
  const [sx, sz] = project(player.x, player.z)
  if (!useCustom) {
    const [fx, fz] = project(pts[0].x, pts[0].z)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(fx, fz, 4.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#e1262d'
    ctx.lineWidth = 2
    ctx.stroke()
  } else {
    // Soft glowing pulse ring behind the player arrow on White Mountain
    ctx.fillStyle = 'rgba(225, 38, 45, 0.25)'
    ctx.beginPath()
    ctx.arc(sx, sz, 11, 0, Math.PI * 2)
    ctx.fill()
  }

  // Remote multiplayer friends with live distance in metres
  const mFactor = customTrack?.scaleToMeters ?? 1
  const distLabels: string[] = []
  for (const r of remotes) {
    const [rx, rz] = project(r.x, r.z)
    const color = PLAYER_COLORS[r.slot % PLAYER_COLORS.length]
    const distM = Math.round(Math.hypot(r.x - player.x, r.z - player.z) * mFactor)
    distLabels.push(`P${r.slot + 1}: ${distM}m`)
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
    ctx.fillText(`P${r.slot + 1} · ${distM}m`, rx, rz - 8)
  }

  if (label) {
    label.textContent = distLabels.length > 0 ? distLabels.join('  ·  ') : '3D TRACK RADAR'
  }

  // Local player directional arrow
  const [ux, uz] = project(player.x, player.z)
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
