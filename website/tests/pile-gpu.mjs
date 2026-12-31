import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { prepare450, findPile } from './demo.mjs'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 940 }, deviceScaleFactor: 2, reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.addInitScript(() => {
    const contexts = new Set()
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, options) {
      if (kind !== 'webgl2') return get.call(this, kind, options)
      const gl = get.call(this, kind, { ...options, preserveDrawingBuffer: true })
      if (gl) contexts.add(gl)
      return gl
    }
    const stats = window.stats = { draws: 0, reads: 0, writes: 0, updates: 0, deletes: 0 }
    window.contexts = () => contexts.size
    function count(proto, name, field) {
      const original = proto[name]
      proto[name] = function (...args) {
        if (proto === CanvasRenderingContext2D.prototype || this.canvas.matches('.pile-surface')) stats[field]++
        return original.apply(this, args)
      }
    }
    count(CanvasRenderingContext2D.prototype, 'putImageData', 'writes')
    count(CanvasRenderingContext2D.prototype, 'getImageData', 'reads')
    for (const [name, field] of Object.entries({
      drawElements: 'draws', readPixels: 'reads', bufferSubData: 'updates', deleteTexture: 'deletes',
    })) count(WebGL2RenderingContext.prototype, name, field)
    window.dragFrames = new Map()
    const draw = WebGL2RenderingContext.prototype.drawElements
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      const held = document.querySelector('.torn-label.held')
      if (held && this.canvas.matches('.pile-surface')) {
        const c = this.canvas
        window.dragFrames.set(held.style.transform, [c.width / parseFloat(c.style.width), c.height / parseFloat(c.style.height)])
      }
      return draw.apply(this, args)
    }
  })
  await page.goto(process.argv[2] ?? 'http://127.0.0.1:4321')
  await prepare450(page, false)
  await page.evaluate(() => { for (const key in window.stats) window.stats[key] = 0 })
  // Identical footprints at staggered depths. The third drop is closest,
  // even though the fourth owns the DOM target at every shared pixel.
  for (let i = 0; i < 4; i++) {
    await page.fill('[data-livmo-phone] input[type=text]', `Sample ${i}`)
    await page.click('[data-livmo-phone] button')
    await page.waitForSelector('#tear:enabled')
    await page.click('#tear')
  }
  await findPile(page)
  const surface = page.locator('.pile-surface')
  await surface.waitFor()
  const labels = page.locator('.torn-label')
  assert.equal(await labels.count(), 4)
  const grip = await labels.last().evaluate(el => {
    const b = el.getBoundingClientRect()
    for (let y = b.top + 8; y < b.bottom - 8; y += 4) for (let x = b.left + 8; x < b.right - 8; x += 4) {
      if (document.elementFromPoint(x, y) === el &&
          document.elementsFromPoint(x, y).filter(e => e.matches('.torn-label')).length === 4) return { x, y }
    }
  })
  assert.ok(grip)
  await page.mouse.move(grip.x, grip.y)
  await page.mouse.down()
  await labels.nth(2).and(page.locator('.held')).waitFor({ timeout: 2000 })
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(grip.x + (380 - grip.x) * i / 8, grip.y + (330 - grip.y) * i / 8)
    await page.evaluate(() => new Promise(requestAnimationFrame))
  }
  const sample = await surface.evaluate(async canvas => {
    await new Promise(requestAnimationFrame)
    const gl = canvas.getContext('webgl2')
    const rect = canvas.getBoundingClientRect()
    const stats = { ...window.stats }
    const pixels = new Uint8Array(600 * 600 * 4)
    gl.readPixels(Math.round((380 - rect.left) * 2) - 300, Math.round((rect.bottom - 330) * 2) - 300,
      600, 600, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    let paper = 0, ink = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i+3] < 240) continue
      if (pixels[i] > 180) paper++
      if (pixels[i] < 90) ink++
    }
    return { ...stats, paper, ink, contexts: window.contexts(), motion: [...window.dragFrames.values()],
      dpr: [canvas.width / rect.width, canvas.height / rect.height], height: rect.height }
  })
  console.log(sample)
  assert.equal(sample.contexts, 2)
  assert.ok(sample.motion.length >= 7 && sample.motion.flat().every(v => v === 2))
  assert.deepEqual(sample.dpr, [2, 2])
  assert.ok(sample.height <= 940 + 192)
  assert.ok(sample.draws > 8 && sample.paper > 1000 && sample.ink > 100)
  assert.equal(sample.reads + sample.writes, 0)
  assert.ok(sample.updates < sample.draws / 2, 'stationary geometry stays uploaded')
  await page.mouse.up()
  await page.click('#clear-pile')
  assert.equal(await labels.count(), 0)
  assert.equal(await surface.evaluate(c => c.width * c.height), 1)
  assert.ok(await page.evaluate(() => window.stats.deletes >= 4))
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
