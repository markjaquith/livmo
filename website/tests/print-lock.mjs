import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  for (const mode of ['muted', 'no audio + reduced motion']) {
    const page = await browser.newPage({ reducedMotion: mode === 'muted' ? 'no-preference' : 'reduce' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    if (mode !== 'muted') await page.addInitScript(() => { window.AudioContext = undefined })
    await page.goto(process.argv[2] ?? 'http://localhost:4321')
    await page.locator('#printer canvas').first().waitFor()
    if (mode === 'muted') await page.click('#mute')
    const button = page.locator('[data-livmo-phone] button')
    const picker = page.locator('#printer-model')
    const input = page.locator('[data-livmo-phone] input[type=text]')
    await page.evaluate(() => {
      window.feeds = []
      window.addEventListener('livmo:printed', () => window.feeds.push({
        text: document.querySelector('#printer canvas').getAttribute('aria-label'),
        enabled: !document.querySelector('[data-livmo-phone] button').disabled,
      }))
    })
    await input.fill('First')
    await button.click()
    assert.ok(await button.isDisabled())
    assert.ok(await picker.isDisabled())
    assert.equal(await page.locator('[role=tab]:disabled').count(), 3)
    assert.equal(await button.evaluate(b => getComputedStyle(b).cursor), 'wait')
    const box = await button.boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: 3 })
    await input.fill('Rejected')
    await input.press('Enter')
    await page.evaluate(() => {
      for (let i = 0; i < 10; i++) {
        document.querySelector('[data-livmo-phone]').requestSubmit()
        window.dispatchEvent(new CustomEvent('livmo:print', { detail: { text: 'Rejected' } }))
      }
    })
    assert.ok(await button.isDisabled())
    await page.waitForFunction(() => window.feeds.length === 1, null, { timeout: 3500 })
    assert.ok(await picker.isEnabled())
    assert.equal(await page.locator('[role=tab]:enabled').count(), 3)
    assert.match(await page.locator('#status').textContent(), /label 1 .*First/)
    await input.fill('Second')
    await input.press('Enter')
    assert.ok(await button.isDisabled())
    assert.ok(await picker.isDisabled())
    await page.waitForFunction(() => window.feeds.length === 2, null, { timeout: 3500 })
    assert.ok(await picker.isEnabled())
    const feeds = await page.evaluate(() => window.feeds)
    assert.deepEqual(feeds.map(f => f.enabled), [true, true])
    assert.match(feeds[0].text, /First/)
    assert.match(feeds[1].text, /Second/)
    assert.deepEqual(errors, [])
    console.log(mode, feeds)
    await page.close()
  }
} finally {
  await browser.close()
}
