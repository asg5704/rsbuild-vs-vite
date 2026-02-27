# Rsbuild vs Vite Benchmark Commands

This repository contains two comparable apps:

- `app-rsbuild`
- `app-vite`

The root benchmark harness lives in:

- `scripts/benchmark.mjs`

Results are appended as JSON Lines files in:

- `results/`

## Parity setup notes

- Both apps use Sass (`globals.scss`) for style parity.
- Rsbuild app uses `@rsbuild/plugin-sass`.
- Rsbuild app entry file is `src/index.tsx`; Vite app entry file is `src/main.tsx`.
- Benchmark script selects and touches the appropriate entry file automatically for incremental runs.

## Benchmarks

### Cold build time

- `npm run bench:cold:rsbuild`
- `npm run bench:cold:vite`
- `npm run bench:cold:both`

What it does:

- Clears dist/cache artifacts
- Runs bundler build directly (`rsbuild build` or `vite build`)
- Reports `coldBuildMs`

### Incremental rebuild after small edit

- `npm run bench:incremental:rsbuild`
- `npm run bench:incremental:vite`
- `npm run bench:incremental:both`

What it does:

- Runs baseline build
- Appends one benchmark comment to a source file (`src/index.tsx`, `src/main.tsx`, or `src/App.tsx`)
- Runs build again and reports `incrementalBuildMs`
- Restores the source file to its original content

Note:

- This is a repeat-build-after-small-edit benchmark (build-cache sensitivity), not a dev-server HMR timing benchmark.

### Output bundle sizes

- `npm run bench:size:rsbuild`
- `npm run bench:size:vite`
- `npm run bench:size:both`

What it does:

- Reads `dist/` recursively
- Reports total size and category breakdown (`js`, `css`, `images`, `fonts`, etc.)
- Reports top 10 largest files

## Recommended run protocol

1. Run each benchmark 3-5 times per tool.
2. Use median for reporting.
3. Record machine details: Mac M1 Pro, Node version, npm version.
4. Keep apps unchanged between runs.
5. Run `bench:size:*` only after successful builds.
