import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { cycle } from '../src/sound.ts'
import { curl, extend, pitch, recoveryHz, ribbon } from '../src/paper.ts'

function feed(length, old) {
  const strip = extend(length, old)
  const ticks = Math.ceil(cycle * recoveryHz)
  for (let i = 1; i <= ticks; i++) {
    strip.feed(1 - i / ticks)
    strip.tick()
    if (length === 2 && i === Math.ceil(ticks / 2)) {
      // The old tip should already be turning back toward the slot
      // halfway through the second feed, with the motor still running.
      const exposed = 1 + i / ticks
      assert.ok(strip.sample(exposed, 0).length() < exposed * pitch * .5)
    }
  }
  return strip
}

// Equivalent diameter from total turning along the free end.
function diameterAtTip(strip, length) {
  const points = Array.from({ length: 13 }, (_, i) => strip.sample(length - 1 + i / 12, 0))
  const edges = points.slice(1).map((p, i) => p.clone().sub(points[i]))
  const turn = edges.slice(1).reduce((sum, e, i) => sum + e.angleTo(edges[i]), 0)
  return 2 * pitch * 11 / 12 / turn
}

for (const length of [1, 6]) {
  let strip
  for (let n = 1; n <= length; n++) strip = feed(n, strip)
  const fed = diameterAtTip(strip, length)
  const loose = ribbon(length, curl(length), { s: .66, u: .2 }, strip.sample)
  loose.detach()
  loose.release()
  for (let i = 0; i < 4 * recoveryHz && !loose.settled; i++) loose.tick()
  assert.ok(loose.settled)
  const released = diameterAtTip(loose, length)
  assert.ok(Math.abs(released / fed - 1) < .15)
  console.log({ length, fed, released })
  for (let i = 0; i < 4 * recoveryHz && !strip.settled; i++) strip.tick()
  assert.ok(strip.settled)
  const diameter = diameterAtTip(strip, length)
  const target = length === 1 ? 80 : 52.4
  assert.ok(Math.abs(diameter / target - 1) < .15)

  const pulled = ribbon(length, curl(length), { s: .85 * length, u: .5 }, strip.sample)
  const offset = length === 1 ? new Vector3(-25, -58, 17) : new Vector3(-140, -300, 65)
  for (let i = 1; i <= 45; i++) {
    assert.equal(pulled.move(offset.clone().multiplyScalar(i / 45)), false)
    pulled.tick()
  }
  pulled.release()
  const tip = pulled.sample(length, 0)
  for (let i = 0; i < recoveryHz / 5; i++) pulled.tick()
  const recoil = tip.distanceTo(pulled.sample(length, 0))
  assert.ok(recoil > offset.length() / 2)
  console.log({ length, diameter, recoilAt200ms: recoil })

  // Start another print while the strip is moving. Every old material
  // point should still be in the same place before the motor advances.
  const next = extend(length + 1, pulled)
  for (let i = 0; i <= length * 72; i++) for (const side of [0, 1]) {
    const s = i / 72
    assert.ok(next.sample(s, side).distanceTo(pulled.sample(s, side)) < 1e-6)
  }
}
