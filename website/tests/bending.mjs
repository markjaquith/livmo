import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { curl, pitch, ribbon, stockWidth } from '../src/paper.ts'

function pull(length, s, u, direction, frames) {
  const strip = ribbon(length, curl(length), { s, u })
  const point = (at, across) => strip.sample(at, 0).lerp(strip.sample(at, 1), across)
  const start = point(s, u)
  const resolution = length < 16 ? 12 : length < 64 ? 8 : 6
  let peak = 0, grip = 0, mesh = 0, error = 0, shortest = Infinity, longest = 0
  for (let tick = 1; tick <= frames + 30; tick++) {
    const offset = new Vector3(...direction).multiplyScalar(Math.min(tick / frames, 1))
    const torn = strip.move(offset)
    strip.tick()
    if (torn) break
    const target = start.clone().add(offset)
    // Beyond the diagonal reach of either corner the pointer intentionally
    // travels farther than the stock, building tension before the tear.
    if ([0, 1].every(side => target.distanceTo(strip.sample(0, side)) <=
      Math.hypot(s * pitch, (u - side) * stockWidth))) {
      error = Math.max(error, point(s, u).distanceTo(target))
    }
    for (const across of [0, .5, 1]) {
      let previous
      for (let i = 1; i <= length * resolution; i++) {
        const edge = point(i / resolution, across).sub(point((i - 1) / resolution, across))
        shortest = Math.min(shortest, edge.length() * resolution / pitch)
        longest = Math.max(longest, edge.length() * resolution / pitch)
        if (previous) {
          const angle = edge.angleTo(previous) * 180 / Math.PI
          peak = Math.max(peak, angle)
          if (Math.abs(i - 1 - s * resolution) <= 1) grip = Math.max(grip, angle)
        }
        previous = edge
      }
      previous = undefined
      for (let i = 1; i <= length * 72; i++) {
        const edge = point(i / 72, across).sub(point((i - 1) / 72, across))
        if (previous) mesh = Math.max(mesh, edge.angleTo(previous) * 180 / Math.PI)
        previous = edge
      }
    }
  }
  return { peak, grip, mesh, error, shortest, longest }
}

const cases = {
  middle: pull(1, .5, .5, [0, -65, 23], 60),
  leftEdge: pull(1, .72, .07, [-29, -74, 23], 42),
  coil: pull(2, 1.25, .5, [0, -142, 47], 142),
  rightEdge: pull(2, .93, .94, [42, -112, 40], 60),
  diagonal: pull(3, 1.6, .1, [-70, -120, 50], 18),
  abrupt: pull(1, .72, .07, [-29, -74, 23], 1),
}
console.table(cases)
// Angles in degrees at the 7.41 mm solver spacing. At 572e0e8 the
// sharpest joint turned 137–180 degrees across these same trajectories.
for (const [name, result] of Object.entries(cases)) {
  assert.ok(result.peak > 0 && result.peak < 50 && result.grip < 43, `${name}: sharp hinge`)
  assert.ok(result.mesh < 14, `${name}: visible crease between mesh bands`)
  assert.ok(result.error < 5, `${name}: grip drift in mm`)
  assert.ok(result.shortest > .85 && result.longest < (name === 'abrupt' ? 1.23 : 1.15),
    `${name}: excessive local compression or stretch`)
}

// A stationary grip should retain the printed curl at each solver resolution.
for (const length of [1, 2, 7, 32, 64]) {
  const strip = ribbon(length, curl(length), { s: .5, u: .5 })
  const initial = Array.from({ length: length * 12 + 1 }, (_, i) => strip.sample(i / 12, 0))
  for (let i = 0; i < 120; i++) strip.tick()
  const drift = Math.max(...initial.map((p, i) => p.distanceTo(strip.sample(i / 12, 0))))
  assert.ok(drift < 1, `${length} pitches: resting curl moved ${drift} mm`)
}
