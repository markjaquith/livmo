import { chromium } from 'playwright-core'

// Frame the real demo without its controls; no print requests are made.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  await page.clock.setFixedTime(new Date(2026, 0, 1, 9, 41))
  await page.goto('http://127.0.0.1:4321/')
  await page.waitForSelector('#printer canvas')
  await page.waitForSelector('.demo:not([data-intro])')
  await page.click('#tab-twin')
  await page.evaluate(() => {
    document.querySelector('#clear-pile').click()
    document.querySelector('[data-livmo-phone]').requestSubmit()
  })
  await page.locator('#tear:enabled').waitFor()
  await page.addStyleTag({ content: `
    html body { margin: 0; width: 100%; }
    nav, .intro p, .actions, .controls, .model-tabs,
    section:not(.hero), footer, #physics-panel { display: none !important; }
    body header { position: absolute; top: 100px; left: 58px; padding: 0; }
    header .brand { font-size: 60px; }
    main .hero { height: 630px; padding: 0 46px 0 58px; grid-template-columns: 470px 1fr; }
    .intro h1 { margin: 110px 0 0; font-size: 94px; line-height: .98; }
    .intro h1 span { display: block; font-size: 65px; word-spacing: .1em; white-space: nowrap; margin-top: 10px; }
    .demo .devices { grid-template-columns: 430px 226px; margin-left: -30px; }
  ` })
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map(img => img.decode()))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  for (const [name, height] of [['og', 630], ['twitter', 600]]) {
    await page.screenshot({
      path: `public/livmo-${name}.png`,
      clip: { x: 0, y: (630 - height) / 2, width: 1200, height },
    })
  }
} finally {
  await browser.close()
}
