// Measure the actual transformed clip path: it follows the ink, including
// the free edges, unlike the padded rectangular bounds of the canvas.
import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  for (const mode of ['desktop', 'touch', 'reduced']) {
    const mobile = mode !== 'desktop'
    const reduced = mode === 'reduced'
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 940 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: reduced ? 'reduce' : 'no-preference',
    })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(process.argv[2])
    await prepare450(page)
    await page.addStyleTag({ content: 'astro-dev-toolbar {display:none!important}' })
    const stage = page.locator('#printer canvas')
    const label = page.locator('.torn-label')
    await stage.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await stage.evaluate(c => c.scrollIntoView({ block: 'center' }))
    const box = await stage.boundingBox()
    const cdp = await page.context().newCDPSession(page)
    const input = async (type, x, y) => {
      if (mobile) return cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: x === undefined ? [] : [{ x, y }],
      })
      if (x !== undefined) await page.mouse.move(x, y)
      if (type === 'touchStart') await page.mouse.down()
      if (type === 'touchEnd') await page.mouse.up()
    }
    const x = box.x + .56 * box.width
    await input('touchStart', x, box.y + .32 * box.height)
    await input('touchMove', x, box.y + .88 * box.height)
    await label.waitFor({ timeout: 4000 })
    const cx = mobile ? 185 : 550, cy = 330
    await input('touchMove', cx, cy)
    await page.waitForTimeout(160)
    if (!reduced) assert.notEqual(await label.evaluate(c => new DOMMatrix(getComputedStyle(c).transform).b), 0)

    for (const path of ['torn', 're-grab']) {
      if (path === 're-grab') {
        // The phone sits above the pile. Move it away from the landing
        // area before picking the fixed-position strip up again.
        if (mobile) await page.evaluate(() => window.scrollBy({ top: 400, behavior: 'instant' }))
        const pick = await label.evaluate(c => {
          const r = c.getBoundingClientRect()
          for (let y = r.top; y < r.bottom; y += 4) for (let x = r.left; x < r.right; x += 4) {
            if ([[0,0],[5,0],[-5,0],[0,5],[0,-5]].every(([dx,dy]) =>
              document.elementFromPoint(x+dx, y+dy) === c)) return { x, y }
          }
        })
        assert.ok(pick)
        await input('touchStart', pick.x, pick.y)
        await input('touchMove', cx, cy)
      }
      await page.waitForTimeout(2100)
      assert.ok(await label.evaluate(c => c.classList.contains('held')))
      const dir = await label.evaluate((c, { cx, cy }) => {
        let grip
        const read = () => {
          const matrix = new DOMMatrix(getComputedStyle(c).transform)
          const hw = c.clientWidth/2, hh = c.clientHeight/2
          matrix.preMultiplySelf(new DOMMatrix().translate(hw, hh)).translateSelf(-hw, -hh)
          const angle = Math.atan2(matrix.b, matrix.a)
          const points = c.style.clipPath.match(/-?[\d.]+/g).map(Number)
          const local = [], world = []
          for (let i = 0; i < points.length; i += 8) {
            const p = new DOMPoint(points[i], points[i+1])
            world.push(p.matrixTransform(matrix))
            local.push({ x: p.x - c.clientWidth/2, y: p.y - c.clientHeight/2 })
          }
          // Identify a material point at the hand on the resting strip.
          // Keep the same interpolation weights throughout the shake.
          if (!grip) {
            let best = Infinity
            for (let j = 0; j < world.length; j++) {
              const i = j * 8
              const a = world[j]
              const p = k => new DOMPoint(points[i+k], points[i+k+1]).matrixTransform(matrix)
              const b = p(2), d = p(6)
              const x = b.x-a.x, y = b.y-a.y, u = d.x-a.x, v = d.y-a.y
              const s = ((cx-a.x)*v - (cy-a.y)*u) / (x*v-y*u)
              const t = ((cy-a.y)*x - (cx-a.x)*y) / (x*v-y*u)
              if (!(s >= 0 && s <= 1 && t >= 0 && t <= 1)) continue
              const error = Math.hypot(cx-a.x, cy-a.y)
              if (error < best) {
                best = error
                grip = { i, s, t, wide: Math.hypot(x,y) > Math.hypot(u,v) }
              }
            }
          }
          const { i, s, t, wide } = grip
          const flip = wide !== (Math.hypot(points[i+2]-points[i], points[i+3]-points[i+1]) >
            Math.hypot(points[i+6]-points[i], points[i+7]-points[i+1]))
          const at = k => points[k] + s*(points[k+(flip ? 6 : 2)]-points[k]) + t*(points[k+(flip ? 2 : 6)]-points[k])
          const held = new DOMPoint(at(i), at(i+1)).matrixTransform(matrix)
          return { angle, local, world, held }
        }
        const base = read()
        const m = new DOMMatrix(getComputedStyle(c).transform)
        const arm = { x: cx - m.e - c.clientWidth/2, y: cy - m.f - c.clientHeight/2 }
        const size = Math.hypot(arm.x, arm.y) || 1
        const dir = { x: -arm.y / size, y: arm.x / size }
        window.positions = []
        const start = performance.now()
        function sample() {
          const { angle, local, world, held } = read()
          const dx = local.map((p, i) => p.x - base.local[i].x)
          const dy = local.map((p, i) => p.y - base.local[i].y)
          const flex = Math.hypot(Math.max(...dx)-Math.min(...dx), Math.max(...dy)-Math.min(...dy))
          const travel = world.map((p, i) =>
            (p.x - base.world[i].x) * dir.x + (p.y - base.world[i].y) * dir.y)
          const error = Math.min(...[-50, 0, 65].map(n => Math.hypot(held.x-cx-dir.x*n, held.y-cy-dir.y*n)))
          const rotation = angle - base.angle
          const time = performance.now() - start
          window.positions.push({ angle: Math.atan2(Math.sin(rotation), Math.cos(rotation)), flex, travel, error, time })
          if (time < 1750) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
        return dir
      }, { cx, cy })
      const move = n => input('touchMove', cx + dir.x*n, cy + dir.y*n)
      await move(-50)
      await page.waitForTimeout(85)
      await move(65)
      await page.waitForTimeout(1850)
      const result = await page.evaluate(() => {
        const f = window.positions
        const angles = f.map(s => s.angle)
        return {
          range: [Math.min(...angles), Math.max(...angles)],
          flex: Math.max(...f.map(s => s.flex)),
          lag: Math.max(...f.filter(s => s.time > 160 && s.angle > .03).map(s => 65 - Math.min(...s.travel)), 0),
          error: Math.max(...f.map(s => s.error)),
          overshoot: Math.min(...f.filter(s => s.time > 235).map(s => s.angle)),
          end: f.at(-1).angle, endFlex: f.at(-1).flex,
          travel: f.at(-1).travel[0],
        }
      })
      console.log(mode, path, result)
      assert.ok(result.error < 1, 'the held material point follows the pointer')
      assert.ok(Math.abs(result.travel - 65) < 1)
      assert.ok(Math.abs(result.end) < .005 && result.endFlex < .2)
      if (reduced) assert.ok(result.flex === 0 && result.range.every(v => !v))
      else {
        assert.ok(result.range[0] < -.03 && result.range[1] > .03 && result.overshoot < -.02)
        assert.ok(result.flex > 3 && result.lag > 5)
      }
      const idle = await label.evaluate(async c => {
        let updates = 0
        const observer = new MutationObserver(() => updates++)
        observer.observe(c, { attributes: true })
        await new Promise(resolve => setTimeout(resolve, 180))
        observer.disconnect()
        return updates
      })
      assert.equal(idle, 0, 'held paper sleeps')
      await input('touchMove', cx - 80, cy)
      await page.waitForTimeout(30)
      await input('touchMove', cx + 20, cy)
      await input('touchEnd')
      const release = await label.boundingBox()
      const dx = await label.evaluate(async (c, start) => {
        const samples = []
        for (let i = 0; i < 10; i++) {
          await new Promise(resolve => requestAnimationFrame(resolve))
          const r = c.getBoundingClientRect()
          samples.push(Math.round(r.x + r.width/2 - start))
        }
        return samples
      }, release.x + release.width/2)
      console.log('release dx', dx)
      if (!reduced) assert.ok(Math.max(...dx) > 12, 'release momentum')
      await page.waitForTimeout(3000)
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
}
