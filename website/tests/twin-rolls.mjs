import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  for (const mode of ['desktop', 'mobile', 'fallback']) {
    const mobile = mode === 'mobile'
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 940 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: mobile ? 'reduce' : 'no-preference',
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    if (mode === 'fallback') await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : get.call(this, type, ...args)
      }
    })
    await page.goto(process.argv[2] ?? 'http://127.0.0.1:4321')
    await prepare450(page)
    const canvas = page.locator('#printer canvas')
    await canvas.waitFor()
    const choose = value => mobile ? page.selectOption('#printer-model', value) : page.click(`#tab-${value}`)
    const picker = page.locator('.rolls')
    const torn = page.locator('.torn-label')
    const print = page.locator('[data-livmo-phone] button')
    const paper = () => canvas.getAttribute('aria-label')
    async function feed(roll, text) {
      await page.fill('[data-livmo-phone] input[type=text]', text)
      await picker.locator(`[value=${roll}]`).check()
      await print.click()
      assert.equal(await picker.locator('input:disabled').count(), 2)
      await page.waitForSelector('[data-livmo-phone] button:enabled')
      assert.equal(await picker.locator('input:enabled').count(), 2)
    }
    async function tear(count) {
      await page.click('#tear')
      await page.waitForFunction(n => document.querySelectorAll('.torn-label').length === n, count, { timeout: 5000 })
      assert.ok(await page.isDisabled('#tear'))
      assert.match(await paper(), /, empty$/)
    }
    assert.ok(await picker.isHidden())
    await choose('twin')
    assert.ok(await picker.isVisible())
    await tear(1)
    await feed('left', 'Left only')
    await choose('turbo')
    assert.ok(await picker.isHidden())
    assert.ok(await page.isDisabled('#tear'))
    await choose('twin')
    assert.match(await paper(), /Left only/)
    await feed('right', 'Right only')
    assert.match(await paper(), /left: “Left only”, right: “Right only”/)
    // Pull at each actual outlet and verify only the hit strip detaches.
    for (const side of ['left', 'right']) {
      const box = await canvas.boundingBox()
      const x = box.x + box.width * (mode === 'fallback'
        ? (side === 'left' ? .18 : .59) : (side === 'left' ? .37 : .71))
      const y = box.y + box.height * .36
      const count = await torn.count()
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y + box.height * .8, { steps: 4 })
      await page.mouse.up()
      assert.equal(await torn.count(), count + 1, `${mode} ${side} outlet`)
      assert.match(await paper(), side === 'left' ? /showing “Right only”$/ : /showing “Left again”$/)
      assert.ok(await page.isEnabled('#tear'))
      await feed(side, side === 'left' ? 'Left again' : 'Right again')
    }
    await feed('left', 'Second left')
    assert.match(await paper(), /left: “Second left”, right: “Right again”/)
    await tear(5)
    assert.deepEqual(errors, [])
    console.log(mode, 'passed')
    await page.close()
  }
} finally {
  await browser.close()
}
