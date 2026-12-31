import assert from 'node:assert/strict'
import { stocks } from '../../src/lib/label-stock.ts'
import { curl, extend, paperSize, recoveryHz, ribbon } from '../src/paper.ts'
import { cycle } from '../src/sound.ts'

const ticks = Math.ceil(cycle * recoveryHz)
for (const stock of stocks) {
  const size = paperSize(stock.id)
  let strip
  for (let n = 1; n <= 2; n++) {
    strip = extend(n, strip, size)
    for (let i = 1; i <= ticks; i++) {
      strip.feed(1 - i / ticks)
      strip.tick()
    }
  }
  const loose = ribbon(2, curl(2, 0, true, strip.size), { s: .66, u: .2 }, strip.sample)
  loose.detach()
  for (const paper of [strip, loose]) {
    let length = 0
    for (let i = 1; i <= 96; i++) {
      const edge = paper.sample(i / 48, 0)
      const width = edge.distanceTo(paper.sample(i / 48, 1))
      assert.ok(Math.abs(width - stock.pageWidth * 25.4 / 300) < .001, stock.id)
      length += edge.distanceTo(paper.sample((i - 1) / 48, 0))
    }
    assert.ok(Math.abs(length / (2 * stock.pageHeight * 25.4 / 300) - 1) < .005, stock.id)
  }
  assert.throws(() => extend(3, strip, paperSize(stock.id === '30252' ? '30256' : '30252')), /Detach/)
}
console.log('All six stocks retain width and pitch through feed and tear.')
