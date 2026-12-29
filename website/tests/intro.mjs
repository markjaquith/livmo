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
        document.querySelector('#printer-model').addEventListener('change', () => record('switch'))
        window.addEventListener('livmo:tear', () => record('drop'))
        window.grips = []
        function watch() {
          if (!cursor.isConnected) return
          if (getComputedStyle(cursor.querySelector('.grabbing')).opacity === '1') {
            record('grab')
            window.grips.push({
              y: cursor.getBoundingClientRect().top,
              locked: document.querySelector('.demo').inert,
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
    await page.waitForSelector('.demo[inert]')
    await input.evaluate(el => el.focus())
    await page.keyboard.type('Rejected')
    if (mode === 'desktop') {
      await page.waitForSelector('#tear:enabled', { timeout: 8000 })
      for (const selector of ['#tab-turbo', '#tear', '#printer canvas']) {
        const box = await page.locator(selector).boundingBox()
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      }
      assert.equal(await page.inputValue('#printer-model'), '450')
    }
    await page.waitForSelector('.demo:not([inert])', { timeout: 15000 })
    assert.equal(await page.locator('.demo-pointer, #printer[data-morphing]').count(), 0)
    assert.equal(await page.locator('.torn-label').count(), 1)
    assert.equal(await page.getAttribute('#printer canvas', 'aria-label'),
      'DYMO LabelWriter 450 Twin Turbo, empty')
    assert.equal(await input.inputValue(), 'Hello, world!')
    const { trace, grips } = await page.evaluate(() => ({ trace: window.trace, grips: window.grips }))
    const steps = [...new Set(trace.map(t => t.name))]
    assert.deepEqual(steps, mode === 'reduced' ? ['empty', 'press', 'feed', 'done', 'switch', 'drop']
      : ['empty', 'typing', 'arrow', 'hand', 'press', 'feed', 'done', 'switch', 'grab', 'drop'])
    if (mode !== 'reduced') {
      assert.ok(grips.every(g => g.locked && g.hand === '0'))
      assert.ok(grips.at(-1).y > grips[0].y + 20)
    }
    assert.ok(trace[1].ms >= 390 && trace[1].ms < 900, `intro started at ${trace[1].ms}ms`)
    assert.equal(trace.filter(t => t.name === 'press').length, 1)
    assert.ok(await page.evaluate(() => document.activeElement === document.body))
    await input.fill('My label')
    assert.equal(await input.inputValue(), 'My label')
    assert.deepEqual(errors, [])
    console.log(mode, 'passed')
    await page.close()
  }))
} finally {
  await browser.close()
}
