// Restore the single-roll fixture after the opening demonstration drops its label.
export async function prepare450(page, loaded = true) {
  await page.waitForSelector('.demo:not([data-intro])')
  await page.evaluate(() => {
    document.querySelector('#clear-pile').click()
    document.querySelector('#tab-450').click()
  })
  await page.waitForSelector('#printer:not([data-morphing])')
  if (loaded) {
    await page.evaluate(() => document.querySelector('[data-livmo-phone]').requestSubmit())
    await page.waitForSelector('#tear:enabled')
  }
}

export async function findPile(page) {
  await page.waitForFunction(() => {
    const labels = [...document.querySelectorAll('.torn-label')]
    return labels.length && labels.every(el =>
      el.getBoundingClientRect().bottom + scrollY > document.documentElement.scrollHeight - 180)
  }, null, { timeout: 12000 })
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
}
