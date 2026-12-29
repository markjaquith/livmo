import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { Vector3 } from 'three'
import { curl, ribbon } from '../src/paper.ts'

// Two pulls on identical stock must be free to settle differently. A
// subsequent grab should reconstruct the last pose, including its twist.
const tips = [0, 1].map(direction => {
  const pick = { s: 3.9, u: .4 }
  const strip = ribbon(6, curl(6), pick)
  for (let i = 0; i < 45; i++) {
    assert.equal(strip.move(new Vector3(-5, -i * 6 * direction, 12)), false)
    strip.tick()
  }
  strip.release()
  for (let i = 0; i < 600 && !strip.settled; i++) strip.tick()
  assert.ok(strip.settled)
  const next = ribbon(6, curl(6), pick, strip.sample)
  for (let i = 0; i <= 432; i++) for (const side of [0, 1]) {
    assert.ok(next.sample(i / 72, side).distanceTo(strip.sample(i / 72, side)) < 1e-6)
  }
  return strip.sample(6, 0)
})
assert.ok(tips[0].distanceTo(tips[1]) > 10)

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
  await page.goto(process.argv[2])
  await prepare450(page)
  const stage = page.locator('#printer canvas[tabindex]')
  await stage.waitFor()
  await page.evaluate(() => document.fonts.ready)
  await stage.evaluate(canvas => canvas.scrollIntoView({ block: 'center' }))
  const box = await stage.boundingBox()
  const cursor = () => stage.evaluate(canvas => getComputedStyle(canvas).cursor)
  const housing = [box.x + box.width * .3, box.y + box.height * .5]
  const stock = [box.x + box.width * .56, box.y + box.height * .32]
  await page.mouse.move(...housing)
  assert.equal(await cursor(), 'ew-resize')
  await page.mouse.down()
  assert.equal(await cursor(), 'ew-resize')
  await page.mouse.up()
  await page.mouse.move(...stock)
  assert.equal(await cursor(), 'grab')
  await page.mouse.down()
  assert.equal(await cursor(), 'grabbing')
  await page.mouse.up()
  assert.equal(await cursor(), 'grab')
  await page.mouse.move(...housing)
  assert.equal(await cursor(), 'ew-resize')
  await page.waitForSelector('.attached-label.expanded', { state: 'detached' })
  await page.locator('.attached-label').evaluate(canvas => {
    // ResizeObserver runs after animation callbacks but before presentation.
    // Read the first collapsed frame with the normal WebGL buffer policy.
    const gl = canvas.getContext('webgl2')
    window.releases = []
    let expanded = false
    new ResizeObserver(() => {
      const wasExpanded = expanded
      expanded = canvas.classList.contains('expanded')
      if (!wasExpanded || expanded) return
      const { width, height } = canvas
      const pixels = new Uint8Array(width * height * 4)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      let opaque = 0
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 128) opaque++
      window.releases.push(canvas.checkVisibility() ? opaque : 0)
    }).observe(canvas)
  })
  for (let i = 0; i < 3; i++) {
    const [x, y] = stock
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.waitForSelector('.attached-label.expanded')
    await page.mouse.move(x, y + box.height * (.08 + .03 * i), { steps: 4 })
    assert.equal(await cursor(), 'grabbing')
    await page.mouse.up()
    await page.waitForFunction(n => window.releases.length === n, i + 1, { timeout: 5000 })
    assert.equal(await page.locator('.torn-label').count(), 0)
  }
  const releases = await page.evaluate(() => window.releases)
  console.log('Opaque paper pixels on first resting frames:', releases)
  assert.ok(releases.every(count => count > 1000), 'paper must remain visible through release')
} finally {
  await browser.close()
}
