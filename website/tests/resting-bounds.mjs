import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { cycle, startup } from '../src/sound.ts'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1070, height: 1350 } })
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      return get.call(this, type, type === 'webgl2' ? { ...options, preserveDrawingBuffer: true } : options)
    }
  })
  await page.goto(new URL('/print', process.argv[2] ?? 'http://127.0.0.1:4321').href)
  await page.click('.tryPrinter')
  const printer = page.locator('#printer canvas[tabindex]')
  await printer.waitFor()
  await page.click('#mute')
  for (let i = 1; i < 11; i++) await page.click('[aria-label="Increase print quantity"]')
  const stage = await printer.boundingBox()
  const paper = page.locator('.attached-label')
  const oldBottom = stage.y + 2 * stage.height
  const layout = () => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])
  const before = await layout()
  async function measure() {
    return paper.evaluate((canvas, cutoff) => {
      const gl = canvas.getContext('webgl2')
      const { width, height } = canvas
      const box = canvas.getBoundingClientRect()
      const pixels = new Uint8Array(width * height * 4)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      let below = 0, edge = 0, grip
      for (let y = 0; y < height; y++) {
        const screenY = box.bottom - (y + .5) * box.height / height
        if (screenY <= cutoff + 2 && y > 0) break
        let run = 0
        for (let x = 0; x < width; x++) {
          if (pixels[(y * width + x) * 4 + 3] < 128) { run = 0; continue }
          if (!y) edge++
          if (screenY > cutoff + 2) below++
          if (++run === 30 && !grip) grip = [box.left + (x - 15) * box.width / width, screenY]
        }
      }
      return { below, edge, grip, bottom: box.bottom }
    }, oldBottom)
  }
  // Feed each pitch at the same simulation time on fast and slow GPUs.
  const now = new Date()
  await page.clock.install({ time: now })
  await page.clock.pauseAt(new Date(+now + 1000))
  await page.locator('.printButton').evaluate(button => button.click())
  await page.getByText('Stop after this label').waitFor()
  let time = 0
  async function feed(pitches) {
    const next = Math.round(1000 * (startup + pitches * cycle))
    await page.clock.fastForward(next - time)
    time = next
  }
  // Start on the housing, then swing between +1.5 and -0.9 radians
  // shortly after each new label starts feeding. Never grab the paper.
  const x = stage.x + stage.width * .3, y = stage.y + stage.height * .2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let n = 2; n <= 11; n++) {
    await feed(n - 1 + .085)
    const yaw = n % 2 ? -.9 : 1.5
    await page.mouse.move(x + stage.width * (-.48 - yaw) / 4, y)
  }
  await page.mouse.up()
  await feed(10.98)
  assert.ok(await page.isDisabled('#tear'))
  const printing = await measure()
  await feed(11.01)
  await page.clock.runFor(2500)
  assert.ok(await page.isEnabled('#tear'))
  const resting = await measure()
  console.log({ oldBottom, printing, resting })
  for (const state of [printing, resting]) {
    assert.equal(state.edge, 0)
    assert.ok(state.below > 100)
    assert.ok(state.bottom < before[1], 'hanging paper should only need part of the viewport')
  }
  assert.deepEqual(await layout(), before)
  // The new area must also be pickable. Release without tearing and
  // check again once the temporary full-viewport buffer is gone.
  await page.mouse.move(...resting.grip)
  await page.mouse.down()
  assert.ok(await page.isDisabled('#tear'))
  await page.mouse.move(resting.grip[0], resting.grip[1] + 8)
  await page.clock.runFor(100)
  assert.equal(await page.locator('.attached-label.expanded').count(), 1)
  await page.mouse.up()
  await page.clock.runFor(2500)
  assert.ok(await page.isEnabled('#tear'))
  assert.equal(await page.locator('.attached-label.expanded').count(), 0)
  assert.equal(await page.locator('.torn-label').count(), 0)
  const released = await measure()
  console.log({ released })
  assert.equal(released.edge, 0)
  assert.ok(released.below > 100)
  assert.deepEqual(await layout(), before)
} finally {
  await browser.close()
}
