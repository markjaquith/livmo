# Livmo website

This static SvelteKit site builds to `website/dist/`. `/` runs the virtual
printer only. `/print` uses the same `src/lib/LabelEditor.svelte` and layout
code as the installed app. It supplies `website/src/browser-engine.ts` in
place of `src/lib/server-engine.ts`. USB access requires HTTPS or localhost
and a WebUSB browser. Desktop Chrome on macOS has been tested with a Twin Turbo.
Windows drivers and Linux device permissions can prevent claiming a printer.

The browser stores labels, templates and print history in IndexedDB for
this origin and browser profile. Reprints use the saved raster. No label
server, account or sync is involved. Use the installed app for PDF archives,
the REST API, CLI and Tailscale. The USB interface is released between jobs.

In `/print`, press **⌘K** or **Ctrl+K** or tap the search icon to open the
command palette. Search by name, preview text or action. **Tab** and
**Shift+Tab** cycle through All, Actions, Labels, Templates and History.
All shows top matches per group. History searches the latest 200 prints
in this browser profile.

Use **↓** or **Ctrl+N** for the next result and **↑** or **Ctrl+P** for the
previous one. Navigation wraps. Press **Enter** to select or **Esc** to close.
Selecting a print opens its frozen snapshot. The palette has no print or
delete command.

With the palette closed, **⌘P** on Mac or **Ctrl+P** on Windows and Linux
runs **Print** directly, using the selected printer, roll and quantity.

Choose **Try a virtual printer** in `/print` to run the same 450-series
simulation as the home page, even with a USB printer connected. **Print**
feeds the rendered label onto the selected virtual roll. Pull the paper
or click **Tear it off**, then **Clear pile** at the bottom. Virtual prints
and reprints skip USB and print history. **Exit virtual printer** removes
the simulation and restores the USB controls and roll. Both modes share
one quantity setting, which resets to one after printing.

Choose a size below the preview to load a virtual roll. Switching stock
tears off the hanging strip on that roll, leaving any other strip in place.
All six sizes can coexist in the pile. The browser remembers virtual stock
separately from USB stock. The 450 and 450 Turbo share the Twin's right
outlet when switching models; the left outlet is parked until the Twin returns.

### Google Fonts in `/print`

Select text and open **Google Fonts…** in the formatting popup. Filter by category or
choose **Popular** or **Trending** for the top 100 families in each ranking
at the last catalog refresh. Search or scroll within the group. **AA**, **B**
and **I** change only the sample rows. Select a row or use the arrow keys
to preview your label, then **Apply**. **Favorite** toggles the family under **Google Fonts**
in this browser’s font menu without changing saved labels or closing the
picker. Browsing requests font subsets for visible and adjacent rows using
only catalog names and a fixed sample alphabet. Browsing, previewing and
opening or editing a label that uses Google Fonts can contact
`fonts.googleapis.com` and `fonts.gstatic.com`. Google sees the requested
family, style and font subsets. Livmo matches Unicode ranges in the browser
and sends neither label text nor the list of installed fonts. Local fonts still
use the separate permission prompt.

`../src/lib/google-fonts.json` contains all family names and available variants from
[Google Fonts metadata](https://fonts.google.com/metadata/fonts). From
`website/`, run `bun scripts/google-fonts.ts` to refresh it. Review the diff
before committing, especially removed families referenced by existing labels.
Saved labels store a family identifier, so designs can change with CDN updates.
The browser chooses the closest available weight and slant and may synthesize
missing styles or substitute unsupported glyphs. Each job supports up to 32
Google font subsets. New jobs require the fonts to load; history reprints
use frozen pixels even offline.

Against a local preview, run `bun tests/google-fonts.mjs http://localhost:4321`
from `website/` for mocked Google responses or prefix with `LIVE_FONTS=1`
to check real CDN files. Both modes mock USB and use a virtual printer.

### Development

The website uses the root SvelteKit 3 toolchain and imports the editor from
`../src/lib`. Run the root sync first so the shared files have Kit's generated
`$app/tsconfig`. From the repository root, use Bun 1.4.2 and Node.js 24 to
match GitHub Actions:

```sh
bun install --frozen-lockfile
bun run svelte-kit sync
cd website
bun install --frozen-lockfile
bun run check
bun run build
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
move and rotate freely inside those walls. A shared Three.js canvas draws
the visible pile at up to 2× resolution. The printer perspective fades over
125 ms after separation, leaving an orthographic view of the collision rails.
Re-grabs raycast the same triangles. Browsers without WebGL use a shared
software depth buffer for drawing and picking.

With the dev or preview server running, exercise the simulated paper, both tear
paths, the pile at the bottom of the page, and the touch/software fallback in headless Chromium:

```sh
bun x playwright-core install chromium --only-shell
bun tests/hosted.mjs http://localhost:4321
bun tests/print-shortcut.mjs http://localhost:4321
bun tests/paper.mjs http://localhost:4321
bun tests/intro.mjs http://localhost:4321
bun tests/rotation.mjs http://localhost:4321
bun tests/model-switch.mjs http://localhost:4321
bun tests/model-morph.mjs
bun tests/side-shading.mjs http://localhost:4321
bun tests/twin-rolls.mjs http://localhost:4321
bun tests/stock.mjs
bun tests/print-lock.mjs http://localhost:4321
bun tests/label-layer.mjs http://localhost:4321
bun tests/scroll.mjs http://localhost:4321
bun tests/handoff.mjs http://localhost:4321
bun tests/pile-gpu.mjs http://localhost:4321
bun tests/shake.mjs http://localhost:4321
bun tests/long-strip.mjs http://localhost:4321
bun tests/drag-bounds.mjs http://localhost:4321
bun tests/resting-bounds.mjs http://localhost:4321
```

The hosted test replaces WebUSB with a fake device before loading the page.
Set `CHROMIUM_PATH` to use an existing Chromium executable instead.
Run `bun tests/recovery.mjs` without a browser to measure free-end curl and
recoil after 200 ms and check that starting another feed preserves the old
strip's shape. Each print adds one connected pitch. Older turns use lower-resolution ink
and fewer mesh rows. The visible pile retains the last twelve torn strips.
The long-strip test prints 31 jobs sequentially and checks the rendered
length, order, and joins at 7, 15, and 32 pitches, including the initial greeting.
The drag-bounds test checks screenshot pixels below the former crop on `/print`
while pulling eleven labels and after tearing them off.
The resting-bounds test rotates the 450 during a batch and checks rendered
paper below that crop during feeding, at rest and after a gentle pull.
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
3. Push changes to `website/**`, shared `src/lib/**`, the root dependency files or `.github/workflows/website.yml` on `main`,
   or select **Actions → Deploy website → Run workflow** on `main`. Pull
   requests and manual runs on other refs do not deploy.

The workflow installs from both Bun lockfiles, checks and builds SvelteKit, then
deploys `dist/` using the locked Wrangler binary. To validate locally after
building without publishing, run from `website/`:

```sh
./node_modules/.bin/wrangler deploy --dry-run
```
