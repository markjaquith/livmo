// Real-time sequential feeds and geometry check. No mocked timers or shortened feeds.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
const errors = []
page.on('pageerror', error => errors.push(error.message))
try {
  await page.addInitScript(() => {
    // Read the settled paper pass after the final frame has been presented.
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      return get.call(this, type, type === 'webgl2' ? { ...options, preserveDrawingBuffer: true } : options)
    }
    // Recognize the three panel resolutions and left guide, then measure
    // the actual strip uploaded to WebGL, including hidden inner turns.
    window.panels = new Map()
    for (const key of ['bufferData', 'bufferSubData']) {
      const original = WebGL2RenderingContext.prototype[key]
      WebGL2RenderingContext.prototype[key] = function (...args) {
        const data = args[key === 'bufferData' ? 1 : 2]
        if ([73, 33, 17].includes(data?.length / 6) && Math.abs(data[0] - 1.136) < .001) {
          window.panels.set(this.getParameter(this.ARRAY_BUFFER_BINDING), data.slice())
        }
        return original.apply(this, args)
      }
    }
  })
  await page.goto(process.argv[2] ?? 'http://localhost:4321')
  const stage = page.locator('#printer canvas[tabindex]')
  await stage.waitFor()
  await page.click('#mute')
  await page.evaluate(() => {
    window.printed = []
    const canvas = document.querySelector('#printer canvas')
    new MutationObserver(() => window.printed.push(canvas.getAttribute('aria-label')))
      .observe(canvas, { attributes: true, attributeFilter: ['aria-label'] })
  })
  let count = 1
  for (const target of [7, 15, 32]) {
    for (let i = count; i < target; i++) {
      await page.evaluate(i => {
        const form = document.querySelector('[data-livmo-phone]')
        form.querySelector('input').value = `Batch ${i}`
        form.requestSubmit()
      }, i)
      await page.waitForSelector('[data-livmo-phone] button:enabled', { timeout: 5000 })
    }
    await page.waitForTimeout(1300)
    const { labels, panels } = await page.evaluate(() => ({
      labels: window.printed,
      panels: [...window.panels.values()].map(data => {
        let length = 0
        for (let j = 6; j < data.length; j += 6) {
          length += 10 * Math.hypot(data[j+1] - data[j-5], data[j+2] - data[j-4])
        }
        return { length, tip: [data[1], data[2]], base: [data.at(-5), data.at(-4)] }
      }),
    }))
    console.log(target, 'labels:', labels.length, 'jobs,', panels.length, 'panels,',
      panels.reduce((sum, p) => sum + p.length, 0).toFixed(1), 'mm')
    assert.equal(labels.length, target - 1)
    assert.equal(panels.length, target)
    labels.forEach((text, i) => assert.ok(text.includes(`“Batch ${i + 1}”`)))
    const remaining = panels.slice()
    let end = [6.86844, 6.26031]
    while (remaining.length) {
      const i = remaining.findIndex(p => Math.hypot(p.base[0] - end[0], p.base[1] - end[1]) < .0001)
      assert.ok(i >= 0, 'panel endpoints must join')
      const panel = remaining.splice(i, 1)[0]
      assert.ok(panel.length > 88 && panel.length < 89)
      end = panel.tip
    }
    if (process.env.CAPTURE_DIR) await stage.screenshot({ path: `${process.env.CAPTURE_DIR}/strip-${target}.png` })
    count = target
  }
  const box = await stage.boundingBox()
  // Choose the widest visible span below the outlet, avoiding thin slivers
  // where a winding passes behind the housing.
  const grip = await page.locator('.attached-label').evaluate(canvas => {
    const gl = canvas.getContext('webgl2')
    const { width, height } = canvas
    const pixels = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    const visible = (x, y) => pixels[(y * width + x) * 4 + 3] > 128
    for (let x = 0; x < width; x++) {
      if (visible(x, 0) || visible(x, height - 1)) throw Error('Paper reaches vertical crop boundary')
    }
    for (let y = 0; y < height; y++) {
      if (visible(0, y) || visible(width - 1, y)) throw Error('Paper reaches horizontal crop boundary')
    }
    const y = Math.floor(height / 2)
    let start = 0, widest = 0, center = 0
    for (let x = 0; x < width; x++) {
      if (!visible(x, y)) start = x + 1
      else if (x + 1 - start > widest) {
        widest = x + 1 - start
        center = start + widest / 2
      }
    }
    if (widest < 6) throw Error('No grabbable paper below the slot')
    return center / width
  })
  await page.mouse.move(box.x + grip * box.width, box.y + .5 * box.height)
  await page.mouse.down()
  assert.ok(await page.isDisabled('#tear'), 'grab the visible backing below the slot')
  await page.mouse.move(box.x + .53 * box.width, box.y + 1.03 * box.height, { steps: 12 })
  await page.locator('.torn-label').waitFor()
  await page.mouse.move(495, 390, { steps: 5 })
  await page.waitForTimeout(250)
  const held = await page.locator('.torn-label').boundingBox()
  assert.ok(held.x < 495 && held.x + held.width > 495)
  await page.mouse.up()
  await page.waitForTimeout(3200)
  const landed = await page.locator('.torn-label').boundingBox()
  console.log('long strip landing', landed)
  assert.ok(landed.y < 940 && landed.y + landed.height > 900)
  await page.click('#clear-pile')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
