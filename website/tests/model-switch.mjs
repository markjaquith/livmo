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
      isMobile: mobile, hasTouch: mobile,
    })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    if (mode === 'fallback') await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : get.call(this, type, ...args)
      }
    })
    await page.goto(process.argv[2])
    await prepare450(page)
    const stage = page.locator('#printer canvas')
    await stage.waitFor()
    await page.evaluate(() => document.fonts.ready)
    const select = page.locator('#printer-model')
    assert.equal(await select.inputValue(), '450')
    assert.equal(await page.locator('#tab-450').getAttribute('aria-selected'), 'true')
    assert.equal(await stage.getAttribute('aria-label'), 'DYMO LabelWriter 450 showing “Hello, world!”')
    await page.click('#mute')
    const canvas = await stage.elementHandle()
    async function choose(value, name, label) {
      if (mobile) await select.selectOption(value)
      else {
        await page.click(`#tab-${value}`)
        assert.equal(await page.locator('[role=tab][aria-selected=true]').getAttribute('value'), value)
      }
      assert.equal(await canvas.getAttribute('aria-label'), `DYMO LabelWriter ${name}${label ? ` showing “${label}”` : ', empty'}`)
      await page.waitForSelector('#printer:not([data-morphing])')
      assert.equal(await page.getAttribute('#mute', 'aria-pressed'), 'true')
      await stage.evaluate(c => c.scrollIntoView({ block: 'center' }))
    }
    const shot = async name => {
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${mode}-${name}.png` })
    }
    await choose('450', '450', 'Hello, world!')
    await shot('450')
    if (mode !== 'fallback') {
      for (const key of ['ArrowLeft', 'ArrowRight']) {
        await stage.evaluate((c, key) => {
          for (let i = 0; i < 30; i++) c.dispatchEvent(new KeyboardEvent('keydown', { key }))
        }, key)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
        await shot(key)
        assert.ok(await stage.evaluate(c => {
          const { width: w, height: h } = c
          const pixels = c.getContext('2d').getImageData(0, 0, w, h).data
          return pixels.every((v, i) => i % 4 !== 3 || v < 200 ||
            (i > w * 4 && i < w * (h - 1) * 4 && i % (w * 4) > 3 && i % (w * 4) < (w - 1) * 4))
        }), 'housing fits at rotation stop')
      }
      const silhouette = () => stage.evaluate(c => {
        const row = c.getContext('2d').getImageData(0, c.height / 2, c.width, 1).data
        const opaque = (v, i) => i % 4 === 3 && v > 200
        return [row.findIndex(opaque), row.findLastIndex(opaque)]
      })
      const side = await silhouette()
      await choose('turbo', '450 Turbo', 'Hello, world!')
      assert.notDeepEqual(await silhouette(), side)
      await choose('450', '450', 'Hello, world!')
      assert.deepEqual(await silhouette(), side, 'switch preserves rotation')
      await stage.press('Home')
    }
    const print = () => page.evaluate(() => new Promise(resolve => {
      window.addEventListener('livmo:printed', () => resolve(), { once: true })
      window.dispatchEvent(new CustomEvent('livmo:print', { detail: { text: 'Switch' } }))
    }))
    await print()
    await choose('turbo', '450 Turbo', 'Switch')
    await shot('turbo')
    const box = await stage.boundingBox()
    const x = box.x + box.width * (mode === 'fallback' ? .39 : .56)
    const y = box.y + box.height * .36
    if (mobile) {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + box.height * .8 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y + box.height * .8, { steps: 5 })
      await page.mouse.up()
    }
    await page.locator('.torn-label').first().waitFor({ timeout: 3000 })
    await choose('twin', '450 Twin Turbo', '')
    assert.equal(await page.locator('.torn-label').count(), 1)
    await shot('torn')
    await choose('turbo', '450 Turbo', '')
    await print()
    await choose('450', '450', 'Switch')
    await page.click('#tear')
    await page.waitForFunction(() => document.querySelector('#printer canvas').ariaLabel.endsWith(', empty'))
    assert.deepEqual(errors, [])
    console.log(mode, 'passed')
    await page.close()
  }
} finally {
  await browser.close()
}
