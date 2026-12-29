import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
  await page.goto(process.argv[2] ?? 'http://127.0.0.1:4321')
  await prepare450(page, false)
  const result = await page.evaluate(async () => {
    const stage = document.querySelector('#printer')
    const canvas = stage.querySelector('canvas')
    const ctx = canvas.getContext('2d')
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    const results = []
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      for (let i = 0; i < 32; i++) canvas.dispatchEvent(new KeyboardEvent('keydown', { key }))
      await frame()
      const sample = () => ctx.getImageData(canvas.width*.4, canvas.height*.4, canvas.width*.2, canvas.height*.2).data
      for (const model of ['turbo', '450']) {
        const before = sample()
        document.querySelector(`#tab-${model}`).click()
        const start = sample()
        let end = start
        while (stage.hasAttribute('data-morphing')) {
          end = sample()
          await frame()
        }
        const delta = (a,b) => a.reduce((sum,v,i) => sum + Math.abs(v-b[i]),0) / a.length
        results.push({ key, model, start: delta(before,start), end: delta(end,sample()) })
      }
    }
    return results
  })
  console.table(result)
  for (const r of result) assert.ok(r.start < 1 && r.end < 1, `${r.key} to ${r.model}`)
} finally {
  await browser.close()
}
