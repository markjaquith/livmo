// Check composited pixels as well as hit targets: captured paper deliberately
// ignores pointer events, so elementFromPoint alone cannot prove it's visible.
import { prepare450, findPile } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  for (const mobile of [true, false]) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 940 }
    const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(process.argv[2] ?? 'http://localhost:4321')
    // Exercise overlap with the controls from the Twin's right outlet.
    await prepare450(page)
    await page.click('#tab-twin')
    await page.waitForSelector('#printer:not([data-morphing])')
    const stage = page.locator('#printer canvas[tabindex]')
    const loose = page.locator('.torn-label')
    await stage.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.click('#mute')
    await page.click('[data-livmo-phone] button')
    await page.waitForSelector('#tear:enabled')
    await stage.evaluate(c => c.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await page.waitForTimeout(950)
    const box = await stage.boundingBox()
    const at = (x, y) => ({ x: box.x + x * box.width, y: box.y + y * box.height })
    const center = async selector => {
      const b = await page.locator(selector).boundingBox()
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    }
    const session = await page.context().newCDPSession(page)
    const touch = (type, point) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: point ? [point] : [],
    })
    async function down(point) {
      if (mobile) return touch('touchStart', point)
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
    }
    async function move(point) {
      if (mobile) await touch('touchMove', point)
      else await page.mouse.move(point.x, point.y, { steps: 5 })
      await page.waitForTimeout(160)
    }
    const up = () => mobile ? touch('touchEnd') : page.mouse.up()
    // Turn the real buttons into solid markers without changing their stacking.
    await page.addStyleTag({ content: `
      astro-dev-toolbar { display: none !important; }
      #tear, #mute, #clear-pile, #physics-panel, .handset button, .handset input {
        background: magenta !important; color: transparent !important;
        opacity: 1 !important; border: 0 !important;
      }
      #tear svg, #mute svg, #physics-panel summary { visibility: hidden !important; }
      #tear { box-shadow: 0 0 0 7px magenta; }
    ` })
    async function visible(point, expected, label) {
      const png = await page.screenshot()
      if (process.env.CAPTURE_DIR) await Bun.write(`${process.env.CAPTURE_DIR}/overlap-${mobile}.png`, png)
      const coverage = await page.evaluate(async ({ point, image }) => {
        const png = await fetch(`data:image/png;base64,${image}`).then(r => r.blob())
        const bitmap = await createImageBitmap(png)
        const c = document.createElement('canvas').getContext('2d')
        c.drawImage(bitmap, Math.round(point.x) - 4, Math.round(point.y) - 4, 9, 9, 0, 0, 9, 9)
        const pixels = c.getImageData(0, 0, 9, 9).data
        let paper = 0
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] < 240 || pixels[i+1] > 25 || pixels[i+2] < 240) paper++
        }
        return paper
      }, { point, image: png.toString('base64') })
      assert.ok(expected ? coverage > 45 : coverage < 5, `${label}: ${coverage}/81 non-marker pixels`)
    }
    // Sample the strip over the mobile tear marker or the desktop mute button.
    const control = mobile ? { x: at(.59, 0).x, y: box.y + box.height + 22 } : await center('#mute')
    // On phones the controls now sit beside the handset, outside the pull path.
    if (mobile) await page.locator('#tear').evaluate((el, point) => {
      Object.assign(el.style, { position: 'fixed', left: `${point.x - 40}px`, top: `${point.y - 22}px`, zIndex: 4 })
    }, control)
    const grip = at(.644, .31)
    // Put each phone control directly over the same grabbable bit of stock.
    const handset = page.locator('.handset')
    async function align(selector, point) {
      await handset.evaluate((el, { selector, point }) => {
        el.style.translate = ''
        const b = el.querySelector(selector).getBoundingClientRect()
        el.style.translate = `${point.x - b.x - b.width / 2}px ${point.y - b.y - b.height / 2}px`
      }, { selector, point })
    }
    const tap = p => mobile ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y)
    await align('input[type=text]', grip)
    await visible(grip, false, 'input above attached paper')
    await tap(grip)
    assert.ok(await handset.locator('input[type=text]').evaluate(el => el === document.activeElement), 'input focused')
    await page.keyboard.type('Overlap')
    await align('button', grip)
    await visible(grip, false, 'Print above attached paper')
    // Observe submission without adding a second label to the pull fixture.
    await page.evaluate(() => window.addEventListener('submit', e => {
      e.preventDefault()
      e.stopImmediatePropagation()
      window.submitted = e.target.querySelector('input').value
    }, { capture: true, once: true }))
    await tap(grip)
    assert.equal(await page.evaluate(() => window.submitted), 'Overlap')
    // The mobile frame normally covers the test button below the stage.
    await handset.evaluate((el, mobile) => el.style.translate = mobile ? '100% 0' : '', mobile)
    await visible(control, false, 'uncovered button')
    // The dev panel is above the rest of the site. Put it over the coil
    // and check that the paper can still be picked through this overlap.
    const panel = page.locator('#physics-panel')
    if (await panel.count()) {
      await panel.evaluate((p, g) => {
        Object.assign(p.style, { left: `${g.x - 40}px`, top: `${g.y - 20}px`, right: 'auto', bottom: 'auto' })
      }, grip)
      await visible(grip, true, 'attached above dev panel')
    }
    const beforePull = await stage.boundingBox()
    assert.ok(await page.isEnabled('#tear'), 'ready for pull')
    await down(grip)
    assert.ok(await page.isDisabled('#tear'))
    if (await panel.count()) await panel.evaluate(p => p.removeAttribute('style'))
    for (let i = 1; i <= 5; i++) await move(at(.644 - .084 * i / 5, .31 + .77 * i / 5))
    assert.ok(await page.isDisabled('#tear'), 'pull stays captured')
    const afterPull = await stage.boundingBox()
    assert.ok(Math.abs(afterPull.y - beforePull.y) < 1, `pull moved stage from ${beforePull.y} to ${afterPull.y}`)
    assert.equal(await loose.count(), 0)
    assert.ok(control.y > box.y + box.height)
    await visible(control, true, 'attached beyond stage')
    if (mobile) await page.locator('#tear').evaluate(el => el.removeAttribute('style'))
    await move(at(.45, 1.64))
    await loose.waitFor({ timeout: 3000 })
    await page.waitForTimeout(1550)
    await handset.evaluate(el => el.style.translate = '')
    await page.locator('#clear-pile').evaluate(el => el.style.position = 'fixed')
    for (const selector of ['#tear', '#clear-pile']) {
      const point = await center(selector)
      if (point.y > viewport.height) continue
      await move(point)
      // The grip is on the trailing edge. Sample just inside it,
      // still within the button and away from the edge of the paper.
      const sample = { ...point, y: point.y - 8 }
      await visible(sample, selector === '#tear', `held paper overlapping ${selector}`)
    }
    await page.locator('#clear-pile').evaluate(el => el.removeAttribute('style'))
    const held = { x: viewport.width / 2, y: viewport.height * .42 }
    await move(held)
    await page.waitForTimeout(400)
    await align('button', held)
    await visible(held, false, 'Print above held paper')
    // Keep the landing zone clear until we know where the strip settled.
    await handset.evaluate(el => {
      el.style.translate = ''
      el.style.visibility = 'hidden'
    })
    // Cover the page below the paper and handset.
    const mute = page.locator('#mute')
    const originalStyle = await mute.evaluate(el => el.style.cssText)
    const coverPage = () => mute.evaluate(el => {
      Object.assign(el.style, {
        position: 'fixed', zIndex: '4', inset: '0', width: '100vw', height: '100vh',
      })
    })
    await coverPage()
    await up()
    const exposed = () => page.evaluate(() => {
      const paper = document.querySelector('.torn-label')
      const box = paper.getBoundingClientRect()
      for (let y = box.top + 6; y < box.bottom; y += 6) {
        for (let x = box.left + 6; x < box.right; x += 6) {
          if ([[0,0], [4,0], [-4,0], [0,4], [0,-4]].every(([dx,dy]) =>
            document.elementFromPoint(x + dx, y + dy) === paper)) return { x, y }
        }
      }
    })
    await page.waitForTimeout(100)
    assert.ok(await exposed(), 'falling strip above the page')
    await findPile(page)
    await page.waitForTimeout(1800)
    // Keep Chrome's enlarged touch target away from the re-grab. Test
    // the button directly over the strip after releasing it again.
    await page.locator('#clear-pile').evaluate(el => el.style.visibility = 'hidden')
    const pick = await exposed()
    assert.ok(pick && pick.y > viewport.height * .65, 'settled strip above the page')
    await handset.evaluate(el => el.style.visibility = '')
    await align('button', pick)
    assert.ok(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.matches('.handset button'), pick),
      'Print above settled paper')
    await handset.evaluate(el => el.style.translate = '')
    await findPile(page)
    const bounds = await loose.boundingBox()
    // The footer controls can cover a corner of the settled canvas.
    const corners = [1, bounds.width - 1].flatMap(dx => [1, bounds.height - 1].map(dy =>
      ({ x: bounds.x + dx, y: bounds.y + dy })))
    assert.ok(await page.evaluate(points => points.some(p => {
      const el = document.elementFromPoint(p.x, p.y)
      return el && !document.elementsFromPoint(p.x, p.y).some(item => item.matches('.torn-label'))
    }), corners), 'transparent canvas corners pass hits to the page')
    // Chrome can retarget a touch to the fullscreen button behind the paper.
    // Let it return to its normal bounds before choosing the mobile grip.
    if (mobile) {
      await mute.evaluate((el, style) => { el.style.cssText = style }, originalStyle)
      await page.waitForFunction(() => document.querySelector('#mute').getBoundingClientRect().width < innerWidth)
    }
    const again = await exposed()
    assert.ok(again, 'paper exposed after restoring handset')
    if (!mobile) {
      await page.mouse.move(again.x, again.y)
      assert.equal(await loose.evaluate(el => getComputedStyle(el).cursor), 'grab')
    }
    await down(again)
    assert.ok(await loose.evaluate(el => el.classList.contains('held')), 're-grab')
    if (!mobile) assert.equal(await loose.evaluate(el => getComputedStyle(el).cursor), 'grabbing')
    await move({ x: viewport.width / 2, y: viewport.height / 2 })
    assert.ok((await loose.boundingBox()).y < viewport.height * .6)
    await up()
    if (mobile) await coverPage()
    await page.mouse.click(20, 120)
    assert.equal(await page.getAttribute('#mute', 'aria-pressed'), 'false')
    await page.waitForTimeout(2500)
    const overlap = await exposed()
    assert.ok(overlap)
    await page.locator('#clear-pile').evaluate((el, p) => {
      Object.assign(el.style, { visibility: 'visible', left: `${p.x}px`, top: `${p.y + scrollY - 22}px`, bottom: 'auto' })
    }, overlap)
    await visible(overlap, false, 'Clear pile above settled paper')
    await tap(overlap)
    assert.equal(await loose.count(), 0)
    assert.deepEqual(errors, [])
    console.log(mobile ? 'mobile' : 'desktop', 'attached overflow, held, falling, settled, re-grab, click-through passed')
    await page.close()
  }
} finally {
  await browser.close()
}
