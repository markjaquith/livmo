import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  await page.goto(process.argv[2] ?? 'http://localhost:4321')
  await page.locator('livmo-clock').waitFor()
  await page.waitForSelector('.demo:not([data-intro])')
  const phone = page.locator('.phone')
  const frame = phone.locator('.frame')
  const box = await phone.boundingBox()
  const move = (x, y) => page.mouse.move(box.x + box.width * x, box.y + box.height * y)
  const transform = () => frame.evaluate(el => getComputedStyle(el).transform)
  const rest = await transform()

  // Sample the rendered transform through the transition, including its final frame.
  async function motion() {
    const samples = await frame.evaluate(async el => {
      const values = new Set()
      do {
        await new Promise(requestAnimationFrame)
        values.add(getComputedStyle(el).transform)
      } while (el.getAnimations().length)
      return [...values]
    })
    assert.ok(samples.length > 1, 'expected intermediate rotations')
    return samples.at(-1)
  }

  for (const fraction of [.25, .75]) {
    await move(fraction, fraction)
    await motion()
    // The transformed face normal gives the X and Y angles independent of the Z roll.
    const [x, y] = await frame.evaluate(el => {
      const m = new DOMMatrix(getComputedStyle(el).transform)
      return [Math.asin(-m.m32), Math.atan2(m.m31, m.m33)].map(a => a * 180 / Math.PI)
    })
    assert.ok(Math.abs(x - (8 - 8 * fraction)) < .1, `X: ${x}`)
    assert.ok(Math.abs(y - (-16 + 8 * fraction)) < .1, `Y: ${y}`)
    console.log('phone rotation', { x, y })
  }
  await page.mouse.move(0, 0)
  assert.equal(await motion(), rest)
  for (const event of ['pointercancel', 'blur']) {
    await move(.25, .25)
    assert.notEqual(await motion(), rest)
    if (event === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    else await phone.dispatchEvent(event, { pointerType: 'mouse' })
    assert.equal(await motion(), rest)
    await page.mouse.move(0, 0)
  }
  await phone.dispatchEvent('pointermove', { pointerType: 'touch' })
  assert.equal(await frame.evaluate(el => el.getAnimations().length), 0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await move(.75, .75)
  assert.equal(await transform(), rest)
} finally {
  await browser.close()
}
