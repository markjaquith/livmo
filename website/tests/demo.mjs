// Restore the single-roll fixture after the opening demonstration drops its label.
export async function prepare450(page, loaded = true) {
  await page.waitForSelector('.demo:not([inert])')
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
