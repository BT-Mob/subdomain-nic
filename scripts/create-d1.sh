#!/usr/bin/env bash
# Create the remote D1 database once. Copy the printed database_id into
# wrangler.toml (database_id = "...") or into the CF_D1_DATABASE_ID repo secret.
set -euo pipefail
npx wrangler d1 create subdomain-nic-db
