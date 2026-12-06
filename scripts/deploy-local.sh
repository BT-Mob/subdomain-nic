#!/usr/bin/env bash
# Local one-click fallback: login, create/migrate D1, set secrets, deploy.
# The primary path for this project is the GitHub Actions workflow in
# .github/workflows/deploy.yml; use this script only if you deploy from a shell.
set -euo pipefail

echo "==> Install dependencies"
npm install

echo "==> Authenticate with Cloudflare (opens browser)"
npx wrangler login

echo "==> Create D1 database (skip if it already exists)"
npx wrangler d1 create subdomain-nic-db || true

echo "==> Apply remote D1 migrations"
npx wrangler d1 migrations apply subdomain-nic-db --remote

echo "==> Configure Worker secrets (each prompts for a value)"
for name in OIDC_CLIENT_ID OIDC_CLIENT_SECRET OIDC_REDIRECT_URI \
            ADMIN_PASSWORD COOKIE_SECRET CF_API_TOKEN CF_ZONE_ID; do
  npx wrangler secret put "$name"
done

echo "==> Deploy Worker"
npx wrangler deploy
