import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  await Promise.all(['desktop', 'mobile', 'reduced', 'fallback'].map(async mode => {
    const page = await browser.newPage({
      viewport: mode === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 940 },
      reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference',
    })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    if (mode === 'fallback') await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : get.call(this, type, ...args)
      }
    })
    await page.addInitScript(() => {
      window.trace = []
      window.addEventListener('load', () => {
        const start = performance.now()
        const input = document.querySelector('[data-livmo-phone] input[type=text]')
        const cursor = document.querySelector('.demo-pointer')
        const record = name => {
          if (window.trace.at(-1)?.name !== name) window.trace.push({ name, ms: performance.now() - start })
        }
        window.addEventListener('livmo:print', () => record('press'))
        window.addEventListener('livmo:printed', () => record('done'))
        document.querySelector('#tab-twin').addEventListener('click', () => record('switch'), true)
        window.addEventListener('livmo:tear', () => record('drop'))
        window.grips = []
        function watch() {
          if (!cursor.isConnected) return
          if (getComputedStyle(cursor.querySelector('.grabbing')).opacity === '1') {
            record('grab')
            window.grips.push({
              y: cursor.getBoundingClientRect().top,
              locked: !!document.querySelector('.demo [inert]'),
              hand: getComputedStyle(cursor.querySelector('.hand')).opacity,
            })
          }
          requestAnimationFrame(watch)
        }
        watch()
        function sample() {
          if (!input.value) record('empty')
          else if (input.value !== 'Hello, world!') record('typing')
          if (Number(getComputedStyle(cursor).opacity) > .1) {
            record(getComputedStyle(cursor.querySelector('.hand')).opacity === '1' ? 'hand' : 'arrow')
          }
          if (document.querySelector('#printer canvas')?.ariaLabel.includes('showing')) record('feed')
          else requestAnimationFrame(sample)
        }
        sample()
      })
    })
    await page.goto(process.argv[2] ?? 'http://127.0.0.1:4321')
    const input = page.locator('[data-livmo-phone] input[type=text]')
    assert.equal(await input.inputValue(), '')
    assert.ok(await page.isDisabled('#tear'))
    await page.waitForSelector('.handset[inert]')
    await input.evaluate(el => el.focus())
    await page.keyboard.type('Rejected')
    await page.waitForSelector('.demo:not([data-intro])', { timeout: 15000 })
    assert.equal(await page.locator('.demo-pointer, #printer[data-morphing]').count(), 0)
    assert.equal(await page.locator('.torn-label').count(), 7)
    assert.equal(await page.getAttribute('#printer canvas', 'aria-label'),
      'DYMO LabelWriter 450 Twin Turbo, empty')
    assert.equal(await input.inputValue(), 'Hello, world!')
    const { trace, grips } = await page.evaluate(() => ({ trace: window.trace, grips: window.grips }))
    const steps = [...new Set(trace.map(t => t.name))]
    assert.deepEqual(steps, mode === 'reduced' ? ['empty', 'press', 'feed', 'done', 'switch', 'drop']
      : ['empty', 'typing', 'arrow', 'hand', 'press', 'feed', 'done', 'switch', 'grab', 'drop'])
    if (mode !== 'reduced') {
      assert.ok(grips.every(g => !g.locked && g.hand === '0'))
      assert.ok(grips.at(-1).y > grips[0].y + 20)
    }
    assert.ok(trace[1].ms >= 390 && trace[1].ms < 900, `intro started at ${trace[1].ms}ms`)
    assert.equal(trace.filter(t => t.name === 'press').length, 1)
    assert.ok(await page.evaluate(() => document.activeElement === document.body))
    await input.fill('My label')
    assert.equal(await input.inputValue(), 'My label')
    if (mode === 'mobile' || mode === 'reduced') {
      const positions = await page.locator('.rolls').evaluate(async picker => {
        const x = () => new DOMMatrix(getComputedStyle(picker, '::before').transform).e
        const samples = [x()]
        picker.querySelector('[value=left]').click()
        do {
          await new Promise(requestAnimationFrame)
          samples.push(x())
        } while (picker.getAnimations({ subtree: true }).length)
        return samples
      })
      assert.ok(positions[0] > 0 && positions.at(-1) === 0)
      assert.equal(positions.some(x => x > 0 && x < positions[0]), mode !== 'reduced')
    }
    if (mode === 'mobile') {
      for (const [width,height] of [[320,568], [375,667], [390,844], [430,932], [667,375], [844,390]]) {
        await page.setViewportSize({ width, height })
        const fits = await page.evaluate(() => {
          scrollTo(0, 0)
          return ['.model-tabs', '#printer', '.phone .frame', '.phone button'].every(selector => {
            const box = document.querySelector(selector).getBoundingClientRect()
            return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth
          })
        })
        assert.ok(fits, `demo fits ${width} × ${height}`)
      }
    }
    assert.deepEqual(errors, [])
    console.log(mode, 'passed')
    await page.close()
  }))
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(process.argv[2] ?? 'http://127.0.0.1:4321')
  // The SvelteKit page mounts the simulation after hydration.
  await page.locator('#printer canvas').first().waitFor()
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  const labels = page.locator('.torn-label')
  assert.equal(await labels.count(), 6)
  const grip = await labels.nth(3).boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  assert.equal(await page.locator('.torn-label.held').count(), 1)
  assert.ok(await page.locator('.handset').evaluate(el => el.inert))
  await page.mouse.move(680, 500, { steps: 5 })
  await page.mouse.up()
  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForSelector('[data-livmo-phone] button:disabled')
  await page.click('#tab-turbo')
  await page.waitForSelector('#tear:enabled')
  assert.equal(await page.locator('.demo [inert]').count(), 0)
  await page.fill('.handset input[type=text]', 'My label')
  await page.waitForSelector('.demo:not([data-intro])', { timeout: 8000 })
  assert.equal(await page.inputValue('.handset input[type=text]'), 'My label')
  assert.equal(await page.getAttribute('#printer canvas', 'aria-label'), 'DYMO LabelWriter 450 Turbo, empty')
  assert.equal(await labels.count(), 7)
  await page.reload()
  await page.waitForSelector('#tab-twin[aria-selected=true]')
  await page.click('#tab-450')
  await page.waitForSelector('.demo:not([data-intro])', { timeout: 8000 })
  assert.equal(await page.getAttribute('#printer canvas', 'aria-label'), 'DYMO LabelWriter 450, empty')
  assert.equal(await labels.count(), 7)
  assert.deepEqual(errors, [])
  console.log('Early pile drag, live model switches and phone editing passed')
} finally {
  await browser.close()
}
