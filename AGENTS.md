# AGENTS.md

Repository guidance and local verification commands for contributors and coding agents.

## Repository Layout

- Extension runtime (zero runtime dependencies): `background.js`, `content/`, `icons/`, `launcher/`, `popup/`, `shared/`, `manifest.json`, `manifest.firefox.json`.
- Build & release scripts: `scripts/build.mjs` (packages `dist/quicklaunch-dock-chrome-edge.zip` and `dist/quicklaunch-dock-firefox.zip` from an explicit allowlist of runtime entries), `scripts/extract-changelog.mjs` (extracts tag release notes from `CHANGELOG.md`).
- Automated tests: `tests/extension.test.mjs` (Node.js unit & packaging tests), `tests/e2e-browser.mjs` (optional local browser E2E script).
- Dev tooling config (never packaged into extension ZIPs): `package.json`, `package-lock.json`, `biome.json`.
- `.github/workflows/build.yml`: Read-only CI workflow (`push` / `pull_request` on `main`/`master` and `workflow_dispatch`) running strict Biome checks, Node tests, ZIP packaging, and archive integrity verification.
- `.github/workflows/release.yml`: Tag-triggered (`v*`) release workflow with an isolated read-only `build` job and a least-privilege `publish` job generating `SHA256SUMS.txt`, SLSA build provenance attestations, and the GitHub Release.

## Local Verification Commands

Run these commands locally to match every check in `.github/workflows/build.yml`:

```bash
# Install dev dependencies from the lockfile (simple-git-hooks auto-skips when CI is set)
npm ci

# Strict Biome lint & format check (fails on errors and warnings)
npm run check

# Run automated unit and packaging tests
node --test tests/*.test.mjs

# Build Chrome/Edge and Firefox ZIP archives
node scripts/build.mjs

# Verify ZIP archive integrity
unzip -t dist/quicklaunch-dock-chrome-edge.zip
unzip -t dist/quicklaunch-dock-firefox.zip
```

Additional helper scripts:

```bash
# Auto-format tracked files with Biome
npm run format

# Equivalent npm script aliases for test and build
npm test
npm run build
```

## Release Preflight

Before pushing a `vX.Y.Z` tag:

1. Ensure `manifest.json`, `manifest.firefox.json`, `package.json`, and `CHANGELOG.md` reflect version `X.Y.Z`.
2. Run `npm ci`, `npm run check`, `node --test tests/*.test.mjs`, `node scripts/build.mjs`, and `unzip -t` on both ZIP archives.
3. Verify changelog extraction locally with `GITHUB_REF_NAME=vX.Y.Z node scripts/extract-changelog.mjs`.

## Conventions

- **Zero Runtime Dependencies**: Keep `dependencies` absent in `package.json`. Never add dev configs or `node_modules/` to `EXTENSION_ENTRIES` in `scripts/build.mjs`.
- **Formatting & Linting**: Biome runs with the `recommended` preset and `--error-on-warnings`. Run `npm run format` to auto-format and fix underlying diagnostics instead of disabling recommended rules.
- **Pre-commit Hook**: Installing dependencies locally (`npm install` / `npm ci` without `CI=true`) registers `simple-git-hooks`, which runs `lint-staged` on `git commit` to check staged `.js`/`.mjs` files and format staged `.json`/`.html` files.
