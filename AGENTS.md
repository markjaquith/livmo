# Repository Instructions

## DYMO Label Printer

- The connected label printer is a DYMO LabelWriter 450 Twin Turbo.

Use `bun`, never `yarn` or `npm`.

Non-JS system dependencies are documented in `README.md`.

## Releases

1. Start on a clean, up-to-date `main`. Choose an unused stable version
   `X.Y.Z` and set `version` in the root `package.json` to it (without `v`).
2. On macOS, run `bun install --frozen-lockfile`, `bun run check`, `bun test`,
   and `bun run test:package`. Stop if any check fails. Use the offline
   packaging test; never send a physical print job as part of a release.
3. Commit the version bump. Confirm `bun cli/index.ts --version` prints
   `X.Y.Z`. With explicit approval to publish, tag the tested commit with
   `git tag vX.Y.Z` and run `git push --atomic origin main refs/tags/vX.Y.Z`.
   Replace `X.Y.Z` in both commands with the actual version.
4. Watch the **Release** run in GitHub Actions. `release.yml` checks the tag
   against `package.json`, publishes the GitHub release, then calls
   `update-homebrew.yml` to update the archive URL and SHA-256 in
   `markjaquith/homebrew-tap` using `HOMEBREW_TAP_DEPLOY_KEY`.
5. Verify the published release points to the tested commit and the tap's
   `Formula/livmo.rb` references the matching tag and archive checksum.
   If only the tap update failed, rerun **Update Homebrew formula** manually
   with the published tag. Never move a published tag.

See [Publish a stable release](docs/operations.md#publish-a-stable-release)
and [Upgrade or uninstall](docs/operations.md#upgrade-or-uninstall). Updating
the running Homebrew service is a separate operation requiring approval.
