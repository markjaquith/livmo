import assert from 'node:assert/strict'
import { pose, shapes } from '../src/model-morph.ts'

for (const single of [shapes['450'], shapes.turbo]) {
  const grow = ms => pose(single, shapes.twin, ms)
  const shrink = ms => pose(shapes.twin, single, ms)
  assert.ok(grow(267).wide > 1.08)
  assert.ok(shrink(657).wide < -.08)
  for (let ms = 0; ms <= 850; ms++) {
    const a = grow(ms), b = shrink(ms)
    if (ms <= 460) assert.equal(a.split, 0, 'case grows before mouth splits')
    if (ms <= 390) assert.equal(b.wide, 1, 'mouths merge before case shrinks')
    for (const frame of [a,b]) {
      // End of the outer bevel must stay within the plate.
      assert.ok(4.86 * Math.max(0, frame.split) + 4.34 < 4.76 + 4.66 * frame.wide)
    }
  }
  assert.ok(shrink(230).split < 0, 'merged mouth squashes briefly')
  assert.deepEqual(grow(850), shapes.twin)
  assert.deepEqual(shrink(850), single)
  const stopped = grow(575)
  assert.deepEqual(pose(stopped, single, 0), stopped)
  assert.deepEqual(pose(stopped, single, 900), single)
}

for (const from of Object.values(shapes)) for (const to of Object.values(shapes)) {
  const names = new Set()
  for (let t = 0; t <= 850; t += 10) names.add(pose(from, to, t).name)
  const steps = [...names]
  assert.equal(steps[0], from.name)
  assert.equal(steps.at(-1), to.name)
  for (let i = 1; i < steps.length; i++) {
    const [short, long] = [steps[i-1],steps[i]].sort((a,b) => a.length - b.length)
    assert.ok(long.startsWith(short) && long.length === short.length + 1)
  }
}
console.log('Housing overshoot, outlet clearance, reversal and badge edits passed')
