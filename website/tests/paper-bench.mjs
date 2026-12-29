// Run with bun tests/paper-bench.mjs before and after solver changes.
// Compare digests on the same machine and runtime, not across engines.
import { Vector3 } from 'three'
import { curl, extend, recoveryHz, ribbon } from '../src/paper.ts'
import { cycle } from '../src/sound.ts'

const ticks = Math.ceil(cycle * recoveryHz)
function run(record) {
  const hash = new Bun.CryptoHasher('sha256')
  const state = new Float64Array(6)
  function capture(strip, length) {
    if (!record) return
    for (let i = 0; i <= 12 * length; i++) {
      strip.sample(i / 12, 0).toArray(state, 0)
      strip.sample(i / 12, 1).toArray(state, 3)
      hash.update(state)
    }
  }
  let strip
  const start = performance.now()
  for (let n = 1; n <= 6; n++) {
    strip = extend(n, strip)
    for (let i = 1; i <= ticks; i++) {
      strip.feed(1 - i / ticks)
      strip.tick()
      if (i % 8 === 0) capture(strip, n - 1 + i / ticks)
    }
  }
  const fed = performance.now()
  for (let i = 0; i < 480; i++) {
    if (i < 30) strip.turn(i < 15 ? .04 : -.04, 0)
    strip.tick()
    capture(strip, 6)
  }
  for (const tear of [false, true]) {
    strip = ribbon(6, curl(6), { s: 5.1, u: .5 }, strip.sample)
    for (let i = 1; i <= 45; i++) {
      strip.move(new Vector3(-140, -300, 65).multiplyScalar(i / 45))
      strip.tick()
      capture(strip, 6)
    }
    if (tear) strip.detach()
    strip.release()
    for (let i = 0; i < 480; i++) {
      strip.tick()
      capture(strip, 6)
    }
  }
  if (record) console.log('Trajectory:', hash.digest('hex'))
  return [fed - start, performance.now() - fed]
}
run(true)
const times = Array.from({ length: 3 }, () => run(false))
const median = i => Math.round(times.map(row => row[i]).sort((a, b) => a - b)[1])
console.log(`Median: ${median(0)} ms feeding, ${median(1)} ms turning, pulling and tearing`)
