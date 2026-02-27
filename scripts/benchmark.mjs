#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const ROOT = process.cwd();
const [task, appDirArg] = process.argv.slice(2);

if (!task || !appDirArg) {
  console.error('Usage: node scripts/benchmark.mjs <cold|incremental|size> <app-dir>');
  process.exit(1);
}

const appDir = path.resolve(ROOT, appDirArg);
const appName = path.basename(appDir);

const resultBase = {
  timestamp: new Date().toISOString(),
  task,
  app: appName,
  appDir,
  machine: 'Apple M1 Pro (user-reported)',
};

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function detectBuildCommand(cwd) {
  const rsbuildBin = path.join(cwd, 'node_modules', '.bin', 'rsbuild');
  const viteBin = path.join(cwd, 'node_modules', '.bin', 'vite');

  if (await pathExists(rsbuildBin)) {
    return { cmd: rsbuildBin, args: ['build'], flavor: 'rsbuild' };
  }

  if (await pathExists(viteBin)) {
    return { cmd: viteBin, args: ['build'], flavor: 'vite' };
  }

  throw new Error(`Could not detect rsbuild or vite binary in ${cwd}. Did you install dependencies?`);
}

async function runBundlerBuild(cwd) {
  const build = await detectBuildCommand(cwd);

  return new Promise((resolve, reject) => {
    const child = spawn(build.cmd, build.args, {
      cwd,
      stdio: 'inherit',
      shell: false,
      env: process.env,
    });

    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve(build.flavor);
        return;
      }
      reject(new Error(`${build.flavor} build failed with exit code ${code}`));
    });
  });
}

async function removeIfExists(target) {
  if (await pathExists(target)) {
    await fs.rm(target, { recursive: true, force: true });
  }
}

async function cleanBuildArtifacts(cwd) {
  const targets = [
    'dist',
    '.rsbuild',
    '.rspack-cache',
    '.vite',
    'node_modules/.vite',
    'node_modules/.cache',
  ];

  await Promise.all(targets.map((t) => removeIfExists(path.join(cwd, t))));
}

async function findEditTarget(cwd) {
  const candidates = ['src/index.tsx', 'src/main.tsx', 'src/App.tsx'];
  for (const rel of candidates) {
    const abs = path.join(cwd, rel);
    if (await pathExists(abs)) {
      return abs;
    }
  }
  throw new Error(`Could not find editable file in ${cwd}. Tried: ${candidates.join(', ')}`);
}

async function collectFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectFiles(abs);
      out.push(...nested);
    } else if (entry.isFile()) {
      out.push(abs);
    }
  }

  return out;
}

function classifyExt(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return 'js';
  if (ext === '.css') return 'css';
  if (['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.avif', '.ico'].includes(ext)) return 'images';
  if (['.woff', '.woff2', '.ttf', '.otf', '.eot'].includes(ext)) return 'fonts';
  if (ext === '.map') return 'sourcemaps';
  return 'other';
}

function formatMs(ms) {
  return Number(ms.toFixed(2));
}

function formatKB(bytes) {
  return Number((bytes / 1024).toFixed(2));
}

function printResult(result) {
  console.log('\n=== BENCH RESULT ===');
  console.log(JSON.stringify(result, null, 2));
}

async function appendResult(result) {
  const resultsDir = path.join(ROOT, 'results');
  await fs.mkdir(resultsDir, { recursive: true });
  const file = path.join(resultsDir, `${result.app}-${result.task}.jsonl`);
  await fs.appendFile(file, `${JSON.stringify(result)}\n`, 'utf8');
}

async function runColdBuild() {
  await cleanBuildArtifacts(appDir);

  const t0 = performance.now();
  const tool = await runBundlerBuild(appDir);
  const t1 = performance.now();

  const result = {
    ...resultBase,
    tool,
    coldBuildMs: formatMs(t1 - t0),
  };

  printResult(result);
  await appendResult(result);
}

async function runIncrementalBuild() {
  const target = await findEditTarget(appDir);
  const original = await fs.readFile(target, 'utf8');

  const tBase0 = performance.now();
  const tool = await runBundlerBuild(appDir);
  const tBase1 = performance.now();

  const marker = `\n// bench-touch ${new Date().toISOString()}\n`;
  await fs.writeFile(target, `${original.trimEnd()}${marker}`, 'utf8');

  try {
    const tInc0 = performance.now();
    await runBundlerBuild(appDir);
    const tInc1 = performance.now();

    const result = {
      ...resultBase,
      tool,
      editTarget: path.relative(appDir, target),
      baselineBuildMs: formatMs(tBase1 - tBase0),
      incrementalBuildMs: formatMs(tInc1 - tInc0),
      deltaMs: formatMs((tInc1 - tInc0) - (tBase1 - tBase0)),
    };

    printResult(result);
    await appendResult(result);
  } finally {
    await fs.writeFile(target, original, 'utf8');
  }
}

async function runSizeReport() {
  const tool = (await detectBuildCommand(appDir)).flavor;
  const distDir = path.join(appDir, 'dist');
  if (!(await pathExists(distDir))) {
    throw new Error(`No dist directory found for ${appName}. Run a cold build first.`);
  }

  const files = await collectFiles(distDir);
  const buckets = {
    js: 0,
    css: 0,
    images: 0,
    fonts: 0,
    sourcemaps: 0,
    other: 0,
    total: 0,
  };

  const sizedFiles = [];

  for (const file of files) {
    const stat = await fs.stat(file);
    const bytes = stat.size;
    const kind = classifyExt(file);

    buckets[kind] += bytes;
    buckets.total += bytes;
    sizedFiles.push({ file: path.relative(appDir, file), bytes });
  }

  sizedFiles.sort((a, b) => b.bytes - a.bytes);

  const result = {
    ...resultBase,
    tool,
    distFiles: files.length,
    sizeKB: {
      total: formatKB(buckets.total),
      js: formatKB(buckets.js),
      css: formatKB(buckets.css),
      images: formatKB(buckets.images),
      fonts: formatKB(buckets.fonts),
      sourcemaps: formatKB(buckets.sourcemaps),
      other: formatKB(buckets.other),
    },
    largestFiles: sizedFiles.slice(0, 10).map((x) => ({
      file: x.file,
      kb: formatKB(x.bytes),
    })),
  };

  printResult(result);
  await appendResult(result);
}

async function main() {
  if (task === 'cold') return runColdBuild();
  if (task === 'incremental') return runIncrementalBuild();
  if (task === 'size') return runSizeReport();

  throw new Error(`Unsupported task: ${task}. Use cold, incremental, or size.`);
}

main().catch((error) => {
  console.error(`\nBenchmark failed: ${error.message}`);
  process.exit(1);
});
