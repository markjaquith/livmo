# Running Livmo on macOS

For source commands, use the [README's `livmo` shell function](../README.md#cli-and-configuration) from the checkout. Always run the CLI as the service account with the same config and data paths. `livmo config show` reports what this invocation will use; it does not inspect a running server.

## Start, stop and upgrade

1. Choose one way to run Livmo: a foreground process or a managed service. Jobs are serialized within one process only. Even on different ports, two instances can contend for USB. Check `brew services list`, `lsof -nP -iTCP:9595 -sTCP:LISTEN` and any existing launchd configuration before switching.
2. Let jobs finish, pause new writes and take a [live backup](#backup-and-restore). Stop a foreground server with Ctrl-C or SIGTERM and wait for exit. For a managed service, stop it through its manager so it stays stopped. For a custom login agent, identify its exact plist and run `launchctl bootout "gui/$(id -u)" "$plist"` with `plist` set to that file's absolute path. Move the unloaded plist outside `~/Library/LaunchAgents` for rollback. Have an administrator retire any corresponding system daemon. Check the listener again. Avoid manually unloading Homebrew jobs.
3. Verify the snapshot before replacing a build or changing versions. For source upgrades, update the checkout to the desired revision, run `bun install --frozen-lockfile`, then `bun run build` (or `bun run build:package` with Tailscale). Keep the previous revision and snapshot together.
4. Run `bun run start` or start the chosen service. Load the home page, check saved labels and history, then run `livmo status` and `livmo doctor`. `GET /api/health` checks HTTP responsiveness only. If a transfer was interrupted, inspect physical output before retrying.

SQLite migrates when the app opens the database. For an existing nonempty schema requiring migration, it first saves a snapshot beside the database in `labels.sqlite.backup-v*/backup.sqlite`. Leave space for that copy. A newer unsupported schema is rejected. To roll back, stop Livmo, restore the matching pre-upgrade snapshot and run the previous build. Preserve any newer data separately; restoring loses subsequent changes from the active database.

## Move from an old checkout

Do this **before updating or building in the old checkout**. Keep the original checkout and its database intact until verification.

1. Identify the old process's working directory, account and `LABEL_DB_PATH` from its environment, `.env` or service definition. The old default is `./data/labels.sqlite` relative to its working directory. Check for a custom path or symlink. Stop all writers and retire old launch agents as above.
2. From the old working directory, run the following in a private shell. Adjust `old` to the verified path. Use a new backup directory each time. Stop on any error, missing `labels` table, unexpected count or integrity result other than `ok`.

   ```sh
   umask 077
   old="$PWD/data/labels.sqlite"
   sqlite3 -readonly "$old" 'PRAGMA integrity_check; SELECT count(*) FROM labels;'
   snapshot_dir=$(mktemp -d "$HOME/livmo-migration.XXXXXXXX")
   snapshot="$snapshot_dir/labels.sqlite"
   sqlite3 -readonly "$old" ".backup '$snapshot'"
   sqlite3 -readonly "$snapshot" 'PRAGMA integrity_check; SELECT count(*) FROM labels;'
   ```

   Compare counts. SQLite's `.backup` includes committed WAL data. Copying the main file alone can miss recent writes. Never delete `-wal` or `-shm` to force a database open.

3. In the new installation, check `livmo config show` before starting it. The launcher ignores legacy host, port and database variables. Recreate desired settings in TOML and use [Tailscale](#tailscale) for remote access. Avoid starting the legacy `build/index.js` directly; it still supports explicit adapter bindings. Do not copy the old `.env` into a service.
4. Follow the restore steps below using `snapshot` from step 2. If the destination already has data, inspect and back it up separately first. Restore replaces the database; it cannot merge two collections. Verify the count again after migration and check representative labels, templates and archived previews in the UI. A legacy database without history starts with empty history.

## Backup and restore

With Livmo running after first page load, run `livmo backup` for a timestamped snapshot in `dataDir/backups/`, or specify a new file:

```sh
umask 077
snapshot="$HOME/livmo-$(date +%Y%m%d-%H%M%S).sqlite"
livmo backup "$snapshot"
sqlite3 -readonly "$snapshot" 'PRAGMA integrity_check; SELECT count(*) FROM labels;'
```

The CLI reads the configured database directly. `VACUUM INTO` includes committed WAL pages and the CLI refuses to overwrite a destination. A live snapshot is supported; quiesce writes for a final cutover. Protect backups like the original labels, including frozen PDFs and history. Keep verified encrypted copies off the Mac. Save TOML and any custom fonts separately. The snapshot excludes Tailscale credentials.

If `livmo backup` fails to open a stopped WAL database, use the `sqlite3` backup procedure under [Move from an old checkout](#move-from-an-old-checkout) as a fallback. Set `old` to the actual `dbPath` and verify the snapshot before proceeding.

**Restore with all instances stopped.** Set `snapshot` to the absolute path of a verified backup and `data` to the destination `dataDir` from `livmo config show`. The example uses the source default without XDG overrides. Confirm `dbPath` matches. Run as the destination account. If replacing an existing database, first make a separate verified backup, then move the old database and all its sidecars together into a private recovery directory. Leave the config, backups and Tailscale state in place.

```sh
data="$HOME/.local/share/livmo"
sqlite3 -readonly "$snapshot" 'PRAGMA integrity_check; SELECT count(*) FROM labels;'
```

Proceed only after checking `ok` and the expected count. This stages a fresh SQLite copy and refuses to replace an existing database or reuse stale sidecars:

```sh
(
  set -eu
  umask 077
  mkdir -p "$data"
  db="$data/labels.sqlite"
  for file in "$db" "$db-wal" "$db-shm" "$db-journal"; do
    if [ -e "$file" ] || [ -L "$file" ]; then
      echo "Destination occupied: $file" >&2
      exit 1
    fi
  done
  stage=$(mktemp -d "$data/.restore.XXXXXXXX")
  sqlite3 -readonly "$snapshot" ".backup '$stage/labels.sqlite'"
  test -s "$stage/labels.sqlite"
  # Allow SQLite to close and clean up its own WAL on the staged copy.
  test "$(sqlite3 "$stage/labels.sqlite" 'PRAGMA integrity_check;')" = ok
  ln "$stage/labels.sqlite" "$db"
  unlink "$stage/labels.sqlite"
  rmdir "$stage"
)
```

Stop on errors. Start one instance and verify as for an upgrade. If the app opens an empty collection unexpectedly, stop and compare the active account, environment and database path before making any edits.

## Tailscale

Livmo runs a separate embedded Tailscale node (`tsnet`). It needs no host Tailscale daemon or Funnel. Local HTTP remains on `127.0.0.1`. Only the embedded HTTPS endpoint enforces Tailscale identity.

1. Enable MagicDNS and HTTPS certificates in the tailnet. Restrict TCP 443 to the intended clients in tailnet policy. Choose a non-sensitive machine name: certificate transparency logs publish its DNS name.
2. For source builds, install Go (`brew install go`); the helper requires Go 1.27.4+ or automatic toolchain downloads. With the server stopped run `bun run build:package`. This builds the web app and USB helper first, then adds `build/livmo-tailnet`. Repeat after every web rebuild, which can clear the helper. Local-only builds need no Go.
3. Use `livmo config edit` to set the following section once. The hostname must be a lowercase DNS label.

   ```toml
   [tailscale]
   enabled = true
   hostname = "livmo"
   ```

4. Start with `bun run start` or restart the managed service. The launcher supervises the helper; unexpected helper exit stops the server. In another private terminal, run `livmo tailscale status`, then `livmo tailscale login` if prompted. Open the private link yourself. Never save, share or log the output, including JSON. Retry if the link is still pending.
5. Enroll as the **same untagged Tailscale user** who owns the client devices. `NeedsMachineAuth` requires administrator approval; `NeedsOwner` requires an untagged user identity. Other users, tagged devices and unverifiable identities are denied even if tailnet policy permits the connection.
6. Run `livmo tailscale status` again. When `Running`, open the actual HTTPS URL shown on an authorized tailnet device; its name may have a numeric suffix. The first connection may need time to obtain a certificate. Status alone does not test TLS or the app.

Keep `dataDir/tailscale/` private (service owner, mode `0700`). It contains node credentials. Preserve it across upgrades; back it up only while stopped, encrypted and separately from routine SQLite exports. Never run two copies of a node identity. For a fresh identity, revoke the old machine in Tailscale and enroll anew. To turn off remote access, set `enabled = false` and restart. Revoke retired or compromised nodes in the admin console.

## Homebrew

The macOS formula builds the latest stable release (starting with v0.1.0) with both helpers. Homebrew installs Bun from core, `librsvg` and `libusb`, plus Go and `pkgconf` at build time.

Run as the Homebrew owner in a shell without the source `livmo` function:

```sh
brew install markjaquith/tap/livmo
```

Check paths with `livmo config show` and finish any [migration](#move-from-an-old-checkout) before starting. To start Livmo now and at login:

```sh
brew services start livmo
```

### Files and settings

Paths relative to `$(brew --prefix)`:

| Path | Contents |
| --- | --- |
| `etc/livmo/config.toml` | Created if missing. Defaults to `127.0.0.1:9595` with Tailscale disabled. |
| `var/livmo/` | Service working directory and data: `labels.sqlite`, `backups/` and private `tailscale/` state. |
| `var/log/livmo/stdout.log` | Service output |
| `var/log/livmo/stderr.log` | Service errors |

The formula sets private directory permissions (`0700`) and config permissions (`0600`). The wrapper skips `.env` and supplies `LIVMO_CONFIG` and `LIVMO_DATA_DIR` unless already set. This gives the data directory precedence over TOML `dataDir`. Shell exports do not configure the managed service. Check paths before migrating. Edit with `livmo config edit`, then restart in the same mode.

### Choose one service mode

**Always run Livmo as the Homebrew owner, never as root.** Stop any previous service before switching modes or uninstalling. The managed service restarts automatically, so use its stop command before running `livmo serve` in the foreground.

Login mode uses the Homebrew owner's login agent. Boot mode registers a system daemon that starts before login. Run these commands from the Homebrew owner's regular shell. For boot mode, `sudo` manages the system service; `--sudo-service-user` keeps Livmo under that owner's account.

| Action | At login | At boot |
| --- | --- | --- |
| Start | `brew services start livmo` | `sudo brew services start livmo --sudo-service-user="$(id -un)"` |
| Check | `brew services list` | `sudo brew services list` |
| Restart | `brew services restart livmo` | `sudo brew services restart livmo --sudo-service-user="$(id -un)"` |
| Stop | `brew services stop livmo` | `sudo brew services stop livmo --sudo-service-user="$(id -un)"` |

For a manual session, run `livmo serve` until Ctrl-C. Once started, run `livmo open`, load the page and check `livmo doctor`.

### Upgrade or uninstall

Before upgrading or switching from `--HEAD`, let jobs finish, pause writes, run `livmo backup` and verify the snapshot outside the Homebrew prefix. Stop the service in its [original mode](#choose-one-service-mode). Run `brew update` as the Homebrew owner.

**Stable updates:** Run `brew upgrade livmo`.

**Switch from `--HEAD` to stable:** Homebrew preserves installation options on reinstall. After the backup and shutdown above, explicitly remove the development build and install stable. Keep the config and data directories in place.

```sh
brew uninstall livmo
brew install markjaquith/tap/livmo
brew list --versions livmo
```

Confirm the installed version is a release number such as `0.1.0`. Check `livmo config show`, start the service in its original mode and verify the app and `livmo doctor` after either procedure. Rolling back the formula does not restore the database.

**Development only:** To track `main` on a fresh install, use `brew install --HEAD markjaquith/tap/livmo`. For subsequent development updates, follow the same backup, stop and start steps with `brew upgrade --fetch-HEAD livmo`.

To uninstall, save and verify backups outside the prefix, stop the service in its original mode, revoke any retired tailnet node and run `brew uninstall livmo`. Check the config, data and log locations for retained files. Keep them for reinstall or remove them only after confirming the backups and deciding to discard the credentials. Do not delete shared Homebrew directories.

## Publish a stable release

1. Bump `version` in the root `package.json` to `X.Y.Z` and commit the change. For example, `0.1.0` corresponds to `v0.1.0`.
2. Tag that commit with the matching stable tag (`git tag vX.Y.Z`) and push the tag (`git push origin vX.Y.Z`). GitHub Actions runs `release.yml` to publish the GitHub release.
3. Verify that `update-homebrew.yml` updated the Livmo formula in `markjaquith/homebrew-tap`. The workflow needs the `HOMEBREW_TAP_DEPLOY_KEY` Actions secret with write access to the tap. To retry, manually dispatch `update-homebrew.yml` from Actions with the published tag.
