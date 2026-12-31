// Lightweight spatial-grid registry of solid tree trunks & boulders in map units.
// Gives O(1) collision checks with zero impact on frame rate.

export interface SolidObstacle {
  x: number
  z: number
  r: number
}

const CELL = 12
const grid = new Map<string, SolidObstacle[]>()

function key(cx: number, cz: number): string {
  return cx + ',' + cz
}

export function clearObstacles() {
  grid.clear()
}

export function registerObstacle(x: number, z: number, radius: number) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || radius <= 0.1) return
  const cx = Math.floor(x / CELL)
  const cz = Math.floor(z / CELL)
  const k = key(cx, cz)
  let bucket = grid.get(k)
  if (!bucket) {
    bucket = []
    grid.set(k, bucket)
  }
  bucket.push({ x, z, r: radius })
}

export interface CollidableCar {
  x: number
  z: number
  yaw: number
  forward: number
  sideways: number
  impact: number
}

export function resolveObstacles(car: CollidableCar, metersPerUnit: number): boolean {
  if (grid.size === 0) return false
  const carR = 1.15 / metersPerUnit
  const cx = Math.floor(car.x / CELL)
  const cz = Math.floor(car.z / CELL)
  let hit = false

  for (let ox = -1; ox <= 1; ox++) {
    for (let oz = -1; oz <= 1; oz++) {
      const bucket = grid.get(key(cx + ox, cz + oz))
      if (!bucket) continue
      for (let i = 0; i < bucket.length; i++) {
        const obs = bucket[i]
        const dx = car.x - obs.x
        const dz = car.z - obs.z
        const minDist = carR + obs.r
        const distSq = dx * dx + dz * dz
        if (distSq >= minDist * minDist) continue

        const dist = Math.sqrt(distSq) || 0.001
        const nx = dx / dist
        const nz = dz / dist
        const pen = minDist - dist
        car.x += nx * pen
        car.z += nz * pen

        // Resolve normal velocity with realistic inelastic bounce (cannot pass through trunk/stone)
        const sin = Math.sin(car.yaw)
        const cos = Math.cos(car.yaw)
        const along = nx * sin - nz * cos
        const across = nx * cos + nz * sin
        const vn = along * car.forward + across * car.sideways
        if (vn < 0) {
          car.impact = Math.max(car.impact, -vn)
          const bounce = -1.28 * vn
          car.forward += bounce * along
          car.sideways += bounce * across
          const scrub = Math.max(0.35, 1 + vn * 0.06)
          car.forward *= scrub
          car.sideways *= scrub
        }
        hit = true
      }
    }
  }
  return hit
}
