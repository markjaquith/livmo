import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  await Promise.all(['desktop', 'mobile', 'reduced', 'interrupt'].map(async mode => {
    const page = await browser.newPage({
      viewport: mode === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 940 },
      reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference',
    })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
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
    if (mode === 'interrupt') {
      await input.fill('My label')
      await page.waitForTimeout(3000)
      assert.equal(await input.inputValue(), 'My label')
      assert.ok(await page.isDisabled('#tear'))
    } else {
      await page.waitForSelector('#tear:enabled', { timeout: 8000 })
      assert.equal(await input.inputValue(), 'Hello, world!')
      const trace = await page.evaluate(() => window.trace)
      const steps = [...new Set(trace.map(t => t.name))]
      assert.deepEqual(steps, mode === 'reduced' ? ['empty', 'press', 'feed', 'done']
        : ['empty', 'typing', 'arrow', 'hand', 'press', 'feed', 'done'])
      assert.ok(trace[1].ms >= 990)
      assert.equal(trace.filter(t => t.name === 'press').length, 1)
      assert.ok(await page.evaluate(() => document.activeElement === document.body))
    }
    assert.deepEqual(errors, [])
    console.log(mode, 'passed')
    await page.close()
  }))
} finally {
  await browser.close()
}
