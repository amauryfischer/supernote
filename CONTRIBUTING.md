# Contributing to Supernote

Thank you for your interest in contributing. This document covers everything you need to get started.

## Prerequisites

- Node.js >= 22
- pnpm >= 11 (`npm install -g pnpm`)
- Git

## Quick start

```bash
# Clone the repo
git clone https://github.com/your-org/supernote.git
cd supernote

# Install all dependencies and build internal packages
pnpm setup

# Start the web app in development mode
pnpm dev
```

`pnpm dev` starts the Vite dev server for the web app (an installable PWA — there is no desktop shell). Internal packages are consumed through their `dist/`: rebuild one after editing it (`pnpm --filter @supernote/<pkg> build`).

## Project structure

```
apps/
  web/        Vite SPA / PWA — the vault runs in a Web Worker (SQLite WASM)
packages/
  core/       Types and pure logic (zod schemas, markdown, ids, paths)
  ipc/        tRPC contracts shared between the worker and the client
  formulas/   Formula parser, evaluator and stdlib
  editor/     BlockNote wrapper and custom blocks
  canvas/     Excalidraw canvas and bridges
  ui/         Shared React components (HeroUI v3)
  …           ai, automations, crypto, db, notifications, search, sync, templates
tests/e2e/    Playwright end-to-end specs
docs/dev/     Developer documentation
```

For a deeper tour see [`docs/dev/architecture.md`](docs/dev/architecture.md).

## Running tests

```bash
# Type checking
pnpm typecheck

# Lint
pnpm lint

# End-to-end tests (Playwright, headless Chromium; starts its own dev server)
pnpm test:e2e
```

There are no unit tests by policy: verification is `pnpm typecheck` plus the Playwright suite.

## Commit style

This project follows [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short summary>

Types: feat | fix | docs | style | refactor | test | chore | ci | perf
```

Examples:

```
feat(db): add full-text search index on entities
fix(mail): keep the reply draft when the thread refreshes
docs(contributing): update quick-start instructions
```

Breaking changes must include `BREAKING CHANGE:` in the commit body.

## Workflow

1. Fork the repository and create a branch: `git checkout -b feat/my-feature`
2. Make your changes — **one feature = one focused PR**
3. Add or update the e2e spec covering the changed behaviour
4. Run `pnpm typecheck` and `pnpm test:e2e` locally
5. Push your branch and open a pull request against `main`
6. Fill in the PR template; the CI will run automatically
7. Address review feedback; the PR will be merged once CI is green and it has a maintainer approval

## Adding a new feature

- Prefer editing existing files over creating new ones
- Keep functions under 20 lines; split into helpers if needed
- Use typed interfaces for all public module APIs
- Validate inputs at system boundaries (IPC handlers, API routes)
- New user-facing behaviour must come with at least one e2e test, and must work on mobile (< 768px) in the same change

## Updating the database schema

See [`docs/dev/release.md`](docs/dev/release.md#migration-de-schéma-db) — all migrations must be additive.

## Releasing

Releases are managed by maintainers. See [`docs/dev/release.md`](docs/dev/release.md) for the full process. In short: bump versions, update `CHANGELOG.md`, tag `vX.Y.Z` on `main`, and push — GitHub Actions does the rest.

## Code of conduct

Be respectful and constructive. We follow the [Contributor Covenant](https://www.contributor-covenant.org/).
