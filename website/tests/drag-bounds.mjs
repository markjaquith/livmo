import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const viewport = { width: 1070, height: 1350 }
  const page = await browser.newPage({ viewport, colorScheme: 'dark' })
  await page.goto(new URL('/print', process.argv[2] ?? 'http://127.0.0.1:4321').href)
  await page.click('.tryPrinter')
  await page.waitForSelector('#printer canvas[tabindex]')
  await page.click('#mute')
  for (let i = 1; i < 11; i++) await page.click('[aria-label="Increase print quantity"]')
  await page.click('.printButton')
  await page.waitForSelector('#tear:enabled')
  await page.waitForTimeout(1800)

  const layout = () => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])
  const before = await layout()
  const stage = await page.locator('#printer').boundingBox()
  const paper = page.locator('.attached-label')
  const oldBottom = stage.y + stage.height * 2
  // Count light paper pixels on an otherwise empty dark part of the page.
  // A larger canvas alone wouldn't catch an incorrect projection or CSS clip.
  async function coverage(x, y) {
    const png = await page.screenshot({ clip: { x: x - 50, y: y - 50, width: 100, height: 100 } })
    return page.evaluate(async image => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      const pixels = ctx.getImageData(0, 0, 100, 100).data
      let count = 0
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 90) count++
      return count
    }, png.toString('base64'))
  }
  const attached = [210, 800], detached = [420, 1240]
  for (const point of [attached, detached]) {
    assert.ok(point[1] - 50 > oldBottom)
    assert.equal(await coverage(...point), 0)
  }
  // Grab an inner winding, leaving enough slack to cross the old crop.
  await page.mouse.move(stage.x + stage.width, stage.y + stage.height * 1.02)
  await page.mouse.down()
  assert.ok(await page.isDisabled('#tear'))
  await page.mouse.move(...attached, { steps: 12 })
  await page.waitForTimeout(900)
  assert.equal(await page.locator('.torn-label').count(), 0)
  const ink = await coverage(...attached)
  assert.ok(ink > 100, `attached paper: ${ink} pixels below y=${oldBottom}`)
  assert.deepEqual(await layout(), before)
  const bounds = await paper.boundingBox()
  assert.ok(bounds.y <= .1 && bounds.y + bounds.height >= viewport.height - .1)

  // Pull past the strip's full length, then bring the same grip back on screen.
  await page.mouse.move(-2200, 1200)
  await page.waitForSelector('.torn-label.held')
  await page.mouse.move(...detached)
  await page.waitForTimeout(700)
  const loose = await coverage(...detached)
  assert.ok(loose > 100, `torn paper: ${loose} pixels near the bottom`)
  assert.deepEqual(await layout(), before)
  assert.equal(await paper.evaluate(c => c.height), await page.locator('#printer canvas').evaluate(c => c.height))
  await page.mouse.up()
  console.log({ oldBottom, attached: ink, detached: loose, layout: before })
} finally {
  await browser.close()
}
