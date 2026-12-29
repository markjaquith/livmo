import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { curl, outlet, ribbon, stockWidth } from '../src/paper.ts'

// Invert the model's fascia transform independently. Dimensions below
// are millimetres in its tilted frame, including the front bevels.
const c = Math.cos(.545), s = Math.sin(.545)
function clearance(point, scale) {
  const x = outlet.x * 10 + scale * (point.x - stockWidth / 2)
  const y = 10 * (outlet.y - 7) + scale * point.y
  const z = 10 * (outlet.z - 5.59) + scale * point.z
  const h = c*y - s*z, depth = s*y + c*z
  if (h >= -7 && h <= .8) return depth - 4.48 // cutter and slot
  if (h >= -10.4 && h < -7) return depth - 3.61 // aluminium trim
  if (h > -28 && h <= -10.4) {
    const r2 = (Math.abs(x) - 48.6)**2 + (h + 19.1)**2
    const button = r2 < 6.26**2 ? 3.63 + .46 * Math.sqrt(6.26**2 - r2) : 0
    const rim = r2 < 8.3**2 ? 1.6 + .46 * Math.sqrt(8.3**2 - r2) : 0
    return depth - Math.max(1.82, button, rim)
  }
  return Infinity
}

for (const [name, length, at, u, direction, scale] of [
  ['down', 1, .75, .5, [0, -90, 0], 1],
  ['left', 1, .72, .07, [-29, -74, 23], 1],
  ['right', 1, .8, .98, [47, -89, 0], 1],
  ['diagonal', 3, 1.6, .1, [-70, -120, 50], 1],
  ['scaled', 32, 3, .8, [90, -160, -140], .25],
]) {
  const strip = ribbon(length, curl(length), { s: at, u })
  strip.setScale(scale)
  let minimum = Infinity
  for (let t = 1; t <= 90; t++) {
    if (t <= 60 && strip.move(new Vector3(...direction).multiplyScalar(t / 60))) break
    if (t === 61) strip.release()
    strip.tick()
    for (const side of [0, 1]) {
      assert.deepEqual(strip.sample(0, side).toArray(), [side * stockWidth, 0, 0])
    }
    // Twice the WebGL row density; check both rails and the crossbar
    // between them, including the curved spans between solver nodes.
    for (let i = 1; i <= length * 144; i++) {
      const a = strip.sample(i / 144, 0), b = strip.sample(i / 144, 1)
      minimum = Math.min(minimum, clearance(a, scale), clearance(b, scale), clearance(a.lerp(b, .5), scale))
    }
  }
  console.log(name, 'minimum fascia clearance (mm)', minimum.toFixed(3))
  assert.ok(Number.isFinite(minimum) && minimum > .01)
}
