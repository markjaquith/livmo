# Livmo website

This standalone Astro site builds to `website/dist/`. The printer is a browser
demo. It never contacts the Livmo server or sends a physical print job.

From `website/`, use Bun 1.4.2 and Node.js 24 to match GitHub Actions:

```sh
bun install --frozen-lockfile
bun run dev
```

To refresh the Open Graph and Twitter images, start the dev server on port
4321 and run `bun scripts/social-images.mjs` from `website/` in another
terminal. Use `CHROMIUM_PATH` for an existing Chrome installation. Review and
commit both `public/livmo-*.png` files.

Check the production build locally:

```sh
bun run check
bun run build
bun run preview
```

In a browser, switch between the 450 Twin Turbo, 450 and 450 Turbo. Drag each
printer, type a label on the demo phone and tap Print. Check that the strip
feeds from the selected printer's outlet and can be torn off. Switch again
with a strip attached and verify that the viewing angle and loose labels stay put.
Check that the printed label stays visible on mobile when the keyboard closes.
Activate **Copy install commands** by click or keyboard. Paste into a text
editor and verify these two lines with one newline between them and no prompts:

```sh
brew install markjaquith/tap/livmo
brew services start livmo
```

The copy icon should animate to a checkmark and return two seconds after the
last successful copy. With reduced motion the icons should switch instantly.
Deny clipboard access and verify both lines are selected for manual copying
with ⌘C. Check that wrapped commands stay clear of the button on narrow screens.

Run `bun tests/bending.mjs` without a server to check tight pulls, off-axis
grips, local stretch, and resting curl. In development, **Debug → Print 6 labels**
adds six copies of the phone text to the selected virtual roll immediately.
**Debug → Physics** adjusts paper weight, lengthwise curl memory and
crosswise stiffness. The feed advances the clamped edge of the same strip
that responds to pulling and printer rotation.

Run `bun tests/strip-world.mjs` to check depth separation, contact at equal
depth, nesting inside an open curl, and picking across overlapping surfaces.
Loose paper uses a Cannon rigid body with thin, oriented panels along the
two rails. Recoil and hand flex reshape the panels; after recovery the curl
is rigid. The front and back walls are normally 5.6 projected stock widths
apart, expanding for large rolls. Drops start at staggered depths and can
move and rotate freely inside those walls. A shared software depth buffer
resolves visible ink and re-grabs, including in browsers without WebGL.

With the dev or preview server running, exercise the simulated paper, both tear
paths, the pile at the bottom of the page, and the touch/software fallback in headless Chromium:

```sh
bun x playwright-core install chromium --only-shell
bun tests/paper.mjs http://localhost:4321
bun tests/intro.mjs http://localhost:4321
bun tests/rotation.mjs http://localhost:4321
bun tests/model-switch.mjs http://localhost:4321
bun tests/model-morph.mjs
bun tests/side-shading.mjs http://localhost:4321
bun tests/twin-rolls.mjs http://localhost:4321
bun tests/print-lock.mjs http://localhost:4321
bun tests/label-layer.mjs http://localhost:4321
bun tests/scroll.mjs http://localhost:4321
bun tests/handoff.mjs http://localhost:4321
bun tests/shake.mjs http://localhost:4321
bun tests/long-strip.mjs http://localhost:4321
```

Set `CHROMIUM_PATH` to use an existing Chromium executable instead.
Run `bun tests/recovery.mjs` without a browser to measure free-end curl and
recoil after 200 ms and check that starting another feed preserves the old
strip's shape. Each print adds one connected pitch. Older turns use lower-resolution ink
and fewer mesh rows. The visible pile retains the last twelve torn strips.
The long-strip test prints 31 jobs sequentially and checks the rendered
length, order, and joins at 7, 15, and 32 pitches, including the initial greeting.
The handoff test compares canvas alpha bounds on either side of a tear (GPU
readback affects timing). The shake test tracks the grip, swing, relative
motion of the paper edges, settling and release after a pull and a re-grab.

## Cloudflare Workers Static Assets

`wrangler.jsonc` serves only the generated static files on the custom domain
`livmo.markjaquith.com`. No Worker script, server, or bindings are needed.
GitHub Actions is the sole deployer. Leave Cloudflare Git integration
disconnected. If Workers Builds is already connected to `livmo-website`,
disconnect it under **Settings → Builds** before enabling this workflow.

1. In Cloudflare, create a dedicated API token with **Account → Workers
   Scripts → Edit** for the target account and **Zone → Workers Routes →
   Edit** and **Zone → Zone → Read** for `markjaquith.com` only. The zone
   permissions let Wrangler resolve the zone and manage the custom domain.
2. In GitHub **Settings → Secrets and variables → Actions**, add the token
   as a repository secret named `CLOUDFLARE_API_TOKEN` and the Cloudflare
   account ID as a repository variable named `CLOUDFLARE_ACCOUNT_ID`.
   Only the deploy step receives these values.
3. Push changes to `website/**` or `.github/workflows/website.yml` on `main`,
   or select **Actions → Deploy website → Run workflow** on `main`. Pull
   requests and manual runs on other refs do not deploy.

The workflow installs from `website/bun.lock`, checks and builds Astro, then
deploys `dist/` using the locked Wrangler binary. To validate locally after
building without publishing, run from `website/`:

```sh
./node_modules/.bin/wrangler deploy --dry-run
```
