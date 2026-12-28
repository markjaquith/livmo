# Livmo website

This standalone Astro site builds to `website/dist/`. The printer is a browser
demo. It never contacts the Livmo server or sends a physical print job.

From `website/`, use a current Bun and Node.js 24 (for Astro and Wrangler):

```sh
bun install --frozen-lockfile
bun run dev
```

Check the production build locally:

```sh
bun run check
bun run build
bun run preview
```

In a browser, drag the printer, type a label on the demo phone and tap Print.
Check that the printed label stays visible on mobile when the keyboard closes.
Verify that Copy commands copies the three Homebrew commands.

## Cloudflare Workers Static Assets

`wrangler.jsonc` serves only the generated static files on the custom domain
`livmo.markjaquith.com`. No Worker script, server, or bindings are needed.
After building, validate the configuration without deploying:

```sh
bun x wrangler deploy --dry-run
```
