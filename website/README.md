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

In a browser, drag the printer, type a new label, and press Enter or Print.
Check the mobile layout and verify that Copy commands copies the source
installation instructions. Keep those commands in sync with the [app README](../README.md).

## Cloudflare Workers Static Assets

`wrangler.jsonc` serves only the generated static files on the custom domain
`livmo.markjaquith.com`. No Worker script, server, or bindings are needed.
After building, validate the configuration without deploying:

```sh
bun x wrangler deploy --dry-run
```
