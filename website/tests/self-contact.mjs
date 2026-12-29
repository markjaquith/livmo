import assert from 'node:assert/strict'
import { Ray, Vector3 } from 'three'
import { curl, ribbon } from '../src/paper.ts'

// Match the reversed rows and triangle diagonal of printer.ts's PlaneGeometry.
const ray = new Ray(), hit = new Vector3()
function intersects([a, b, c], [d, e, f]) {
  function crosses(p, q) {
    ray.origin.copy(p)
    ray.direction.subVectors(q, p).normalize()
    return ray.intersectTriangle(d, e, f, false, hit) && hit.distanceToSquared(p) <= p.distanceToSquared(q)
  }
  return crosses(a, b) || crosses(b, c) || crosses(c, a)
}

function crossing(strip, length) {
  const rows = []
  for (let i = 0; i < length; i++) {
    const n = i < 8 ? 72 : i < 24 ? 32 : 16
    for (let j = 0; j < n; j++) rows.push([strip.sample(i + j/n, 0), strip.sample(i + j/n, 1)])
  }
  rows.push([strip.sample(length, 0), strip.sample(length, 1)])
  const bands = rows.slice(1).map(([c, d], i) => {
    const [a, b] = rows[i]
    return {
      i, triangles: [[c, a, d], [a, b, d]],
      min: a.clone().min(b).min(c).min(d), max: a.clone().max(b).max(c).max(d),
    }
  }).sort((a, b) => a.min.y - b.min.y)
  for (let i = 0; i < bands.length; i++) {
    const a = bands[i]
    for (let j = i+1; j < bands.length; j++) {
      const b = bands[j]
      if (b.min.y > a.max.y) break
      if (Math.abs(a.i-b.i) <= 1 || a.max.z < b.min.z || a.min.z > b.max.z ||
          a.max.x < b.min.x || a.min.x > b.max.x) continue
      for (const p of a.triangles) for (const q of b.triangles) {
        if (intersects(p, q) || intersects(q, p)) return [a.i, b.i]
      }
    }
  }
}

const results = {}
for (const [name, length, s, u, offset, frames] of [
  ['middle', 2, 1.25, .5, [0, -142, 47], 142],
  ['diagonal', 3, 1.6, .1, [-70, -120, 50], 18],
  ['fast', 3, 1.6, .1, [-70, -120, 50], 1],
  ['edge', 4, 2.56, .97, [70, -110, 15], 8],
  ['roll', 7, 3.7, .5, [0, -130, 15], 24],
  ['tip', 3, 2.98, .5, [0, -120, 35], 30],
  ['reverse', 3, 2.445, .25, [-77, 130, 78], 8],
  ['long', 32, 17, .9, [-90, -130, 45], 18],
]) {
  const strip = ribbon(length, curl(length), { s, u })
  const grip = () => strip.sample(s, 0).lerp(strip.sample(s, 1), u)
  const start = grip()
  assert.equal(crossing(strip, length), undefined)
  let first, count = 0
  for (let t = 1; t <= frames + 90; t++) {
    if (t <= frames) assert.equal(strip.move(new Vector3(...offset).multiplyScalar(t / frames)), false)
    if (t === frames + 20) {
      assert.ok(start.distanceTo(grip()) > 100, `${name}: grip did not travel`)
      strip.release()
    }
    strip.tick()
    const pair = crossing(strip, length)
    if (pair) {
      first ??= `tick ${t}: ${pair}`
      count++
    }
  }
  results[name] = { count, first }
}
console.table(results)
for (const [name, { count }] of Object.entries(results)) assert.equal(count, 0, name)
