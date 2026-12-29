// bun tests/paper.mjs http://localhost:4321
import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { Vector3 } from 'three'
import { curl, feedFlex, pitch, ribbon } from '../src/paper.ts'

const url = process.argv[2] ?? 'http://localhost:4321'
for (const length of [1, 2, 3, 4, 5, 6, 7, 15, 32, 150]) {
  const profile = curl(length)
  const samples = Array.from({ length: length * 72 + 1 }, (_, i) => profile(i / 72))
  const low = Math.min(...samples.map(p => p.y))
  console.log('pitches', length, 'lowest y (mm)', low.toFixed(1))
  if (length <= 2) assert.equal(low, 0)
  if (length >= 5) assert.ok(low < -40 && low > -65)
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i-1], b = samples[i]
    assert.ok(Math.abs(Math.hypot(a.y - b.y, a.z - b.z) - pitch / 72) < .001)
  }
}
assert.ok(feedFlex(.2, 1) < -.1 && feedFlex(1.2, 1) > 0 && Math.abs(feedFlex(2, 1)) < .001)

// Mid-strip: uncoil the loaded span, retain the tail, and measure both
// free ends relative to the same material point through recoil.
const strip = ribbon(2, curl(2), { s: 1.25, u: .5 })
const point = s => strip.sample(s, 0).lerp(strip.sample(s, 1), .5)
const spans = () => [0, 2].map(s => point(s).distanceTo(point(1.25)))
const rest = spans()
let torn = false
for (let i = 1; i < 300; i++) {
  torn = strip.move(new Vector3(0, -i, i / 3))
  strip.tick()
  if (torn) break
}
assert.ok(torn && strip.sample(0, 0).length() === 0 && spans()[0] > 1.25 * pitch * .95)
assert.ok(spans()[1] < .75 * pitch * .94)
const distances = [spans()]
strip.detach()
for (let i = 1; i <= 168; i++) {
  strip.tick()
  if ([12, 24, 48, 168].includes(i)) distances.push(spans())
}
console.log('grip to ends (mm)', distances.map(pair => pair.map(Math.round)))
for (const i of [0, 1]) {
  assert.ok(Math.abs(distances.at(-1)[i] - rest[i]) < 1)
  assert.ok(distances.some(pair => pair[i] < rest[i]) && distances.some(pair => pair[i] > rest[i]))
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
const errors = []
async function open(mobile = false) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 940 },
    hasTouch: mobile, isMobile: mobile, reducedMotion: mobile ? 'reduce' : 'no-preference',
  })
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(7000)
  await page.addInitScript(software => {
    if (software) {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : get.call(this, type, ...args)
      }
    }
    window.rips = 0
    // Observe the real GPU uploads. A screenshot can take longer than
    // the first oscillation on software WebGL.
    window.tips = []
    const upload = WebGL2RenderingContext.prototype.bufferSubData
    WebGL2RenderingContext.prototype.bufferSubData = function (target, offset, data, ...rest) {
      if (data.length === 73 * 2 * 3 && Math.abs(data[0] - 1.136) < .001) {
        window.tips.push({ y: data[1], z: data[2], busy: document.querySelector('#tear').disabled })
      }
      return upload.call(this, target, offset, data, ...rest)
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (Math.abs(args[1] - .103) < .001) window.rips++
      return start.apply(this, args)
    }
  }, mobile)
  await page.goto(url)
  // The grip coordinates below follow the Twin's right outlet.
  await prepare450(page)
  await page.selectOption('#printer-model', 'twin', { force: true })
  await page.waitForSelector('#printer:not([data-morphing])')
  await page.locator('#printer canvas').waitFor()
  await page.evaluate(() => document.fonts.ready)
  return page
}

try {
  const page = await open()
  const stage = page.locator('#printer canvas[tabindex]')
  const tear = page.locator('#tear')
  const pile = page.locator('.torn-label')
  const box = await stage.boundingBox()
  const move = (x, y, steps = 1) => page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps })
  const press = async (x, y) => {
    await move(x, y)
    await page.mouse.down()
    assert.ok(await tear.isDisabled(), `paper hit at ${x},${y}`)
  }
  const print = async () => {
    await page.locator('[data-livmo-phone] button').click()
    assert.ok(await tear.isDisabled())
    await page.waitForSelector('#tear:enabled')
  }
  const original = await stage.screenshot()
  await move(.32, .58)
  await page.mouse.down()
  await move(.47, .57, 4)
  await page.mouse.up()
  assert.ok(await tear.isEnabled())
  assert.ok(!original.equals(await stage.screenshot()))
  await stage.press('Home')
  await page.waitForTimeout(160)
  await press(.66, .20)
  await move(.67, .22, 3)
  await page.mouse.up()
  await page.waitForTimeout(920)
  assert.ok(await tear.isEnabled() && await pile.count() === 0)
  await press(.71, .32)
  await move(.70, .62, 7)
  assert.equal(await pile.count(), 0)
  await move(.69, .88, 6)
  await pile.waitFor()
  await page.mouse.move(455, 420)
  const held = await pile.boundingBox()
  await page.waitForTimeout(1600)
  const curled = await pile.boundingBox()
  for (const rect of [held, curled]) {
    assert.ok(rect.x < 455 && rect.x + rect.width > 455 && rect.y < 420 && rect.y + rect.height > 420)
  }
  console.log('held outside stage, after recoil', held, curled)
  await page.mouse.up()
  await page.waitForTimeout(2400)
  const landed = await pile.boundingBox()
  assert.ok(landed.y + landed.height > 930)
  assert.equal(await page.evaluate(() => window.rips), 1)
  await page.mouse.move(landed.x + landed.width / 2, landed.y + landed.height / 2)
  await page.mouse.down()
  await page.mouse.move(750, 450, { steps: 8 })
  await page.waitForTimeout(160)
  assert.ok((await pile.boundingBox()).y < 500)
  await page.mouse.up()
  await page.evaluate(() => window.tips.length = 0)
  await print()
  await page.waitForTimeout(1100)
  const tips = await page.evaluate(() => window.tips)
  const bounce = tips.filter(t => !t.busy)
  console.log('feed / settling frames', tips.length - bounce.length, bounce.length)
  assert.ok(tips.some(t => t.busy) && bounce.length > 1)
  assert.ok(bounce.some(t => Math.abs(t.z - bounce.at(-1).z) > .005))
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => window.tips.length), tips.length)
  await tear.click()
  assert.equal(await pile.count(), 1)
  await pile.nth(1).waitFor()
  await page.waitForTimeout(2700)
  assert.equal(await page.evaluate(() => window.rips), 2)
  const second = await pile.nth(1).boundingBox()
  console.log('button landing', second)
  assert.ok(second.y + second.height > 800)
  await print()
  await print()
  await page.waitForTimeout(950)
  await press(.72, .25)
  await move(.72, .3)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  assert.ok(await tear.isEnabled())
  await page.click('#mute')
  await tear.click()
  await pile.nth(2).waitFor()
  await page.waitForTimeout(600)
  assert.equal(await page.evaluate(() => window.rips), 2)
  await page.setViewportSize({ width: 980, height: 720 })
  await page.waitForTimeout(1650)
  for (const label of await pile.all()) assert.ok((await label.boundingBox()).y < 720)
  // Resizing can leave one or more strips over the button. Move each
  // obstruction as a user would, without bypassing the paper hit mask.
  const clear = page.locator('#clear-pile')
  const button = await clear.boundingBox()
  const x = button.x + button.width / 2, y = button.y + button.height / 2
  for (let i = 0; i < await pile.count(); i++) {
    if (!await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.matches('.torn-label'), [x, y])) break
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.locator('.torn-label.held').waitFor()
    await page.mouse.move(180 + i * 150, 400, { steps: 12 })
    await page.mouse.up()
    await page.locator('.torn-label.held').waitFor({ state: 'detached' })
  }
  await page.click('#clear-pile')
  assert.equal(await pile.count(), 0)
  await page.close()

  const mobile = await open(true)
  const canvas = mobile.locator('#printer canvas')
  await canvas.scrollIntoViewIfNeeded()
  const rect = await canvas.boundingBox()
  const cdp = await mobile.context().newCDPSession(mobile)
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: y === undefined ? [] : [{ x: rect.x + .59 * rect.width, y }],
  })
  await touch('touchStart', rect.y + .36 * rect.height)
  await touch('touchMove', rect.y + .86 * rect.height)
  await touch('touchEnd')
  await mobile.locator('.torn-label').waitFor()
  await mobile.click('#clear-pile')
  assert.deepEqual(errors, [])
  console.log('WebGL, rotation, pull, drop, re-grab, print, sound, mute, resize, touch fallback and clear passed')
} finally {
  await browser.close()
}
