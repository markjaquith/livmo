# Data privacy

`livmo serve` creates a missing data directory with mode `0700`. At startup it follows symlinks and warns if the directory, `labels.sqlite` or existing `-wal`, `-shm` or `-journal` files grant permissions to group or others. It leaves ownership and permissions unchanged.

For a private installation, stop Livmo and verify the paths with `livmo config show`. Keep the service account as owner. Use `0700` for the dedicated directory, `0600` for database files and `umask 077` for new files. Review intentional sharing, ACLs and backups separately.

Dynamic pages, page data and API responses use `Cache-Control: private, no-store`. Static assets retain their caching policy. Previously cached copies and downloads may remain.
