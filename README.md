# Livmo Labels

Design, save and print labels from a browser or CLI. Livmo runs on a Mac and automatically detects one USB DYMO LabelWriter 450, 450 Turbo or 450 Twin Turbo at a time. Remote browsers can connect through optional owner-only Tailscale HTTPS.

**Upgrading an existing checkout?** [Back up and migrate first](docs/operations.md#move-from-an-old-checkout). The production launcher uses a different database location from development.

## Print directly from Chrome

Open [Livmo Print](https://livmo.markjaquith.com/print) in desktop Chrome on a Mac connected to your DYMO. Choose **Connect Printer**, grant USB access, then choose the roll on a Twin Turbo and press **Print**. The [hosted editor](website/README.md) stores labels, templates and print snapshots in this browser profile. Clearing site data removes them. They are separate from the installed app’s library.

Use the installed app below for the REST API, CLI, original PDFs and phone printing through Tailscale.

## Install with Homebrew

```bash
brew install markjaquith/tap/livmo
brew services start livmo
```

Open <http://127.0.0.1:9595/> to make your first label. See the [Homebrew guide](docs/operations.md#homebrew) for config and data paths, service options and upgrades.

Homebrew installs the latest stable release (starting with v0.1.0). For stable updates, back up, stop the service, run `brew upgrade livmo` and start it again. If you installed with `--HEAD`, [switch to stable explicitly](docs/operations.md#upgrade-or-uninstall).

## Command palette

In the installed app or the hosted `/print` editor, press **⌘K** or **Ctrl+K** or tap the search icon. Search by name, preview text or action. **Tab** and **Shift+Tab** cycle through All, Actions, Labels, Templates and History. All shows top matches per group. History searches the latest 200 prints.

Use **↓** or **Ctrl+N** for the next result and **↑** or **Ctrl+P** for the previous one. Navigation wraps. Press **Enter** to select or **Esc** to close. Selecting a print opens its frozen snapshot. The palette has no print or delete command.

With the palette closed, **⌘P** on Mac or **Ctrl+P** on Windows and Linux runs **Print** directly.

## Run from source

Install [Bun](https://bun.sh/) (tested with 1.4.2), Xcode Command Line Tools (`xcode-select --install`) and the following dependencies. For SvelteKit 3 development and checks, use Node.js 22.17+ (CI uses 24). `pkgconf` provides `pkg-config`; the native helper needs libusb 1.0.27+ and macOS Core Graphics. `librsvg` provides `rsvg-convert` for rendering labels with installed fonts.

```bash
brew install librsvg libusb pkgconf
bun install --frozen-lockfile
bun run build
bun run start
```

Open <http://127.0.0.1:9595/> to initialize the database. `bun run start` serves the existing build in the foreground; `bun run serve` rebuilds the local app first. For Tailscale, use [the full build](docs/operations.md#tailscale) instead. Wait for jobs to finish, then press Ctrl-C to stop. Run only one server per printer.

## CLI and configuration

Homebrew installs the `livmo` CLI. If running from source, define this shell function in a second terminal in the checkout for the examples here and in the [operations guide](docs/operations.md). Use the same environment as the server.

```bash
livmo() { bun cli/index.ts "$@"; }
```

```bash
livmo help
livmo config path
livmo config show
livmo status --json
livmo printers
livmo doctor
livmo open
livmo print "Sample" --roll left --quantity 2 --dry-run
livmo print label "Return address" --dry-run
livmo print template "Visitor Badge" --set name=Guest --set date=Today --dry-run
```

The template example requires a saved template with `{{name}}` and `{{date}}`. Supply a name or numeric ID. **Removing `--dry-run` submits a physical job** (default: one copy on the left). `doctor` checks the build, renderer, data, server, printer and enabled Tailscale node; it exits nonzero on failure. `livmo serve` runs the built server in the foreground.

For Homebrew, see [Files and settings](docs/operations.md#files-and-settings). Source defaults work without a file. `livmo config edit` creates a sample if missing and opens it with `$VISUAL`, `$EDITOR` or the macOS text editor. Restart after edits.

```toml
# Optional top-level setting, relative to the config file or absolute:
# dataDir = "storage"

[server]
host = "127.0.0.1"
port = 9595

[tailscale]
enabled = false
hostname = "livmo"
```

- Config: `$XDG_CONFIG_HOME/livmo/config.toml` (default `~/.config/livmo/config.toml`). `LIVMO_CONFIG` selects an existing file.
- Data: `$XDG_DATA_HOME/livmo` (default `~/.local/share/livmo`). `LIVMO_DATA_DIR` overrides `dataDir`. Check `dbPath` in `config show` before [backup or restore](docs/operations.md#backup-and-restore).
- If startup warns about shared database permissions, see [Data privacy](docs/privacy.md) before changing them.
- Build: `build/` in the checkout. `LIVMO_BUILD_DIR` selects another build for the CLI and `bun run start`. Use absolute paths for environment overrides.
- The launcher requires IPv4 loopback and sets the database path to `labels.sqlite` inside the data directory. Legacy `HOST`, `PORT` and `LABEL_DB_PATH` do not configure it. Local processes can read labels and submit jobs without a password. Use a trusted Mac; avoid port forwarding or publishing the HTTP endpoint.

## Development

The sidebar, favicon and home screen icons come from `website/public/roll.svg`. After editing it, run `bun run icons` and commit the generated files in `static/`. Use `bun run icons --check` to compare them without writing.

`bun run dev` compiles the USB helper and starts Vite at <http://127.0.0.1:9595/> with a strict port. Stop any existing service first. Vite uses `LABEL_DB_PATH` or `./data/labels.sqlite` and can print real jobs. For disposable offline development use `LABEL_DB_PATH=:memory: LIVMO_USB_OFFLINE=1 bun run dev`.

TypeScript is kept on 6.0.x because the current Svelte checker requires a second compiler and opt-in flags to use TypeScript 7.

Run validation with `bun run check`, `bun test`, and `bun run build`. Unit tests do not access the label database or submit print jobs.

Run browser regressions with `bun run test:e2e`. These start an isolated in-memory database on port 9596 and use offline USB encoding (or intercept print requests), so they never submit physical print jobs. Tests use installed Google Chrome on macOS; set `CHROME_PATH` to use another Chrome/Chromium executable.

The build script supplies one `BUILD_ID` to both the server and client builds so their hydration globals match. You can supply a unique release ID explicitly with `BUILD_ID=... bun run build`.

`bun run test:server` covers the launcher. `bun run test:package` builds both helpers and runs an isolated offline smoke test; it requires Go like `bun run build:package`.

## Printing

Connect one of these DYMO printers over USB:

| Model | USB ID |
| --- | --- |
| LabelWriter 450 | `0922:0020` |
| LabelWriter 450 Turbo | `0922:0021` |
| LabelWriter 450 Twin Turbo | `0922:0022` |

Only the 450 Twin Turbo has been verified on physical hardware. If you own a 450 or 450 Turbo, please [open a GitHub issue](https://github.com/markjaquith/livmo/issues/new) with your model and whether Livmo detected it and printed a label successfully.

`Left` is the default on all models. On the single-roll 450 and 450 Turbo, `Left` refers to the only roll for compatibility, and Livmo rejects `Right`. On the Twin Turbo, choose `Left` or `Right`.

Livmo talks directly to the printer. It needs no macOS print queue, DYMO software, or Rosetta. Avoid printing from other apps at the same time. If the interface is busy, finish any other jobs and close other printer utilities.

Choose the loaded stock by clicking the size below the label. The printer cannot detect it. The Twin Turbo remembers each roll independently. The installed app shares these assignments across clients; the hosted editor remembers them in the current browser. Check them when changing printers. Saved designs refit on the active roll. Frozen reprints require matching stock.

The default is **30252 Address**. Additional sizes are **30321 Large address**, **30330 Return address**, **30336 Multipurpose**, **30323 Shipping** and **30256 Large shipping**. Their printable rectangles come from [DYMO's driver](https://download.dymo.com/Software/Linux/dymo-cups-drivers-1.4.0.tar.gz). These five sizes still need physical calibration. The virtual printer supports all six sizes and remembers its own roll assignments.

`livmo printers` lists assigned sizes. `livmo print text "Example" --roll right --stock 30256` verifies the size before printing. Supply `stockId` as a string to the print or template API for the same check. Omit it to use the assigned size. Dry runs can specify any supported size. Read `rolls` from `GET /api/printer/status`; update an assignment with `PUT /api/printer/rolls` and `{"slot":"Right","previous":"30252","stockId":"30256"}`.

Labels are rendered to SVG and converted to PDF with `rsvg-convert`. Core Graphics rasterizes the frozen pages at 300 dpi, preserving the selected printable area. The native helper sends monochrome rows directly over libusb. Local fonts must be installed and visible to `rsvg-convert` on the Mac running the app.

Select text and choose **Google Fonts…** to browse, preview and apply a family. Favorites are saved in the current browser. Browsing or opening a document that uses Google Fonts can contact `fonts.googleapis.com` and `fonts.gstatic.com`. Google receives the requested families, styles and font subsets. Livmo never sends label text to Google.

For new jobs (including dry runs and API template prints), the installed server also needs access to Google to fetch the selected fonts. It converts the glyphs to outlines for the archived SVG and PDF, without installing fonts on the Mac. An unavailable face or missing glyph stops submission. Frozen reprints work offline.

Auto fit and Shrink to fit measure the installed fonts with that same renderer before sizing the final label. This avoids approximate character-width estimates that can clip wide/bold text such as Avenir Next `CR1220` at the DYMO's nonprintable edge. The existing 0.2-inch layout insets and safety allowance remain; None preserves explicit font sizes. Archived reprints bypass fitting and retain their original frozen PDF.

Print quantities (1–99) use one PDF page per label. Each job checks the selected roll before each page and ejects at the end. Status reflects the currently selected roll. Jobs are serialized in the server process; there is no persistent spooler. After an interrupted transfer, inspect the output before retrying because some pages may already have printed.

After `make -C native`, query hardware status (normally `3` when ready) or encode a PDF offline:

```bash
native/livmo-usb status
native/livmo-usb encode Right label.pdf > label.bin
```

Send `"dryRun": true` to render only, without submission or history. Successful dry runs for prints and reprints return `pdfPath` and `svgPath` on the server. Copy these files within one hour to keep them. Livmo schedules cleanup after an hour and checks for expired previews on subsequent jobs, including after a restart.

For live prints, live reprints and failed dry runs, Livmo removes temporary files as soon as the job finishes. Paths in live job responses are diagnostic only. Cleanup is best effort and leaves SQLite history intact.

For isolated tests, set `LIVMO_USB_OFFLINE=1` on the server process to simulate ready status and encode without opening USB. Simulated submissions still write history, so use a separate test data directory. **`LABEL_DB_PATH=:memory:` does not disable USB in production.** The `serve` launcher replaces that variable with the configured database path, so jobs can reach the printer.

## REST API

Create a saved label:

```bash
curl -X POST http://127.0.0.1:9595/api/labels \
  -H 'content-type: application/json' \
  --data '{"name":"Example","text":"Hello","fontFamily":"Helvetica-Bold"}'
```

Dry-run a print:

```bash
curl -X POST http://127.0.0.1:9595/api/print \
  -H 'content-type: application/json' \
  --data '{"text":"Hello","fontFamily":"Helvetica-Bold","dryRun":true}'
```

Setting `dryRun` to `false` submits a physical job on the left roll by default.

### Preventing duplicate submissions

The installed editor generates a new key each time you choose **Print** or **Reprint** for a live job. Clicking again starts a separate job. If the connection drops, check history and printer output before clicking again. The hosted WebUSB editor sends jobs directly to the printer and has no server-side retry protection.

The installed server accepts an optional `Idempotency-Key` header on `POST /api/print`, `/api/templates/print`, `/api/templates/:id/print` and `/api/history/:id/print`. Generate a fresh random UUID for each intended action. Keys are case-sensitive and must contain 1–128 ASCII letters, digits, `.`, `_`, `:` or `-`. Without a key, each request runs independently.

If a response is lost, **never retry automatically**. Check history and physical output first: an interrupted transfer may have printed some or all copies. To recover a receipt, reuse the same key with the identical path, query string and body bytes, including JSON whitespace, within **48 hours of the first reservation**. All four routes share the same keys across restarts using the same SQLite database. After expiry, database replacement or backup restoration, a repeated request may print again. Expired reservations are removed on the next keyed request.

- A successful replay returns the original quantity, slot, stock ID, dry-run flag and any history ID or warning. It skips printing and stock checks, even after roll changes or deletion of a template or history entry. Deleted entries stay deleted. Dry runs replay the original preview paths without regenerating files.
- The reservation table stores hashes of the key and request plus a limited success receipt. It omits request content, template metadata, command output and physical job paths. Normal print history is described below.
- Invalid keys return `400`. Changed requests, in-progress jobs and uncertain outcomes return `409`. Even validation errors consume the reservation. Use a fresh key for a corrected request.
- A reservation failure returns `503` without starting a new job. If saving the receipt fails after submission, the original success stands and the reservation blocks another submission.

## Print history

Successful print submissions are archived from this version onward; existing saved labels are not backfilled as prints. Recents shows the last two submissions and All lists the latest 200. Each entry records the quantity printed, so a three-copy job is one history entry with quantity 3. Older archives are retained rather than deleted.

History stores the rendered document, fit mode, original template content/version and values, and frozen SVG/PDF bytes in the same SQLite database as saved labels. Editing/deleting the original template cannot change history. Original PDF downloads are byte-exact. Reprint submits the archived PDF (or repackages its frozen first page for a different quantity), never the current template. Use as new label creates an independent editable copy without overwriting the source.

- `GET /api/history?limit=2` — recent summaries (maximum 200).
- `GET /api/history/:id` — complete snapshot and provenance.
- `DELETE /api/history/:id` — remove one submitted print and its frozen artifacts. The trash icon in Recents or All does this immediately, leaving saved designs and other prints intact.
- `GET /api/history/:id/preview` / `pdf` — frozen image/PDF.
- `POST /api/history/:id/print` — reprint, accepting `quantity`, `slot`, and optional `dryRun`.

The archive is persisted before USB submission; storage failure prevents printing. Only accepted submissions appear in history (not dry runs or rejected jobs). This records **submission**, not sensor-confirmed physical output. If history confirmation fails after USB transfer, the API returns success with `historyWarning` to prevent a duplicate print. Its pending archive remains in SQLite for manual reconciliation; do not automatically retry. Keep database backups, including the history blobs; the release rollback does not roll back the database.

## Saved labels and templates

The editor and command palette offer one save action. With a placeholder like `{{name}}` or `{{date}}`, it reads **Save Template**. Without placeholders, it reads **Save Label**. Saving moves the same item to the appropriate sidebar section and keeps its ID. Temporary values are used for printing; the saved document retains the placeholders and their formatting.

The installed app derives `kind` from content, even if an older API client supplies a different `kind`. Both `livmo print label` and `livmo print template` accept either kind by name or numeric ID. The existing `/api/templates/print` and `/api/templates/:id/print` endpoints also accept both. Omit `values` for a fixed label. If multiple items share a name, use the ID; a name-only request returns HTTP 409.

List saved labels that contain template variables:

```bash
curl http://127.0.0.1:9595/api/templates
```

Dry-run print a template by name:

```bash
curl -X POST http://127.0.0.1:9595/api/templates/print \
  -H 'content-type: application/json' \
  --data '{"name":"Visitor Badge","values":{"name":"Guest","date":"Today"},"dryRun":true}'
```

To select a template by ID, replace `"name":"Visitor Badge"` with `"id":1` using the actual saved ID.
