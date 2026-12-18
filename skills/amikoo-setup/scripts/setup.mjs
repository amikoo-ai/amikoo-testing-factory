#!/usr/bin/env node
// Amikoo environment check. Run from the root of the project under test.
// Usage: node setup.mjs [--install-browsers] [--browsers chromium,firefox,webkit]
// Prints one JSON object to stdout. Never installs npm packages.

import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Write all of stdout synchronously before process.exit: a pipe write is asynchronous on macOS,
// so exiting right after process.stdout.write can cut the JSON off.
function writeStdout(text) {
  const buf = Buffer.from(text);
  for (let off = 0; off < buf.length; ) {
    try {
      off += fs.writeSync(1, buf, off);
    } catch (e) {
      if (e.code !== 'EAGAIN') throw e;
    }
  }
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const cwd = process.cwd();
const result = { cwd, node: {}, playwright: {}, browsers: {}, project: {}, outputDir: {}, next: [] };

// Node
const major = Number(process.versions.node.split('.')[0]);
result.node = { version: process.versions.node, ok: major >= 20 };
if (!result.node.ok) result.next.push('Upgrade Node to version 20 or newer.');

// Playwright, resolved from the user's project, not from the plugin
const req = createRequire(path.join(cwd, 'package.json'));
let pw = null;
let pwCli = null; // the project's own Playwright CLI, for --install-browsers
for (const mod of ['@playwright/test', 'playwright']) {
  try {
    const pkgPath = req.resolve(`${mod}/package.json`);
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pw = { module: mod, version: pkg.version };
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.playwright;
    if (bin) pwCli = path.join(path.dirname(pkgPath), bin);
    break;
  } catch {
    /* try next */
  }
}
result.playwright = pw ? { found: true, ...pw } : { found: false };
if (!pw) {
  result.next.push('Ask the user to add @playwright/test as a dev dependency, then rerun setup.');
} else {
  const [maj, min] = pw.version.split('.').map(Number);
  if (maj === 1 && min < 49) {
    result.next.push(`Playwright ${pw.version} is too old for accessibility snapshots; ask the user to upgrade to 1.49+.`);
  }
}

// Browsers: try launching Chromium headless
async function canLaunch() {
  if (!pw) return { ok: false, reason: 'playwright not installed' };
  try {
    const lib = req(pw.module);
    const browser = await lib.chromium.launch({ headless: true });
    await browser.close();
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: String(err.message || err).split('\n')[0] };
  }
}

if (flag('--install-browsers') && pw) {
  const browsers = opt('--browsers', 'chromium').split(',').map((b) => b.trim()).filter(Boolean);
  if (!pwCli) {
    result.browsers.install = { browsers, error: `${pw.module} has no playwright CLI` };
  } else {
    // The project's own Playwright CLI, run with this Node: no package launcher (npx) that could
    // fetch another version, and the browser builds match the project's Playwright.
    const r = spawnSync(process.execPath, [pwCli, 'install', ...browsers], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
    result.browsers.install = {
      browsers,
      exitCode: r.status,
      stderr: (r.stderr || '').slice(-500),
      ...(r.error ? { error: r.error.message } : {}),
    };
  }
}

result.browsers.chromium = await canLaunch();
if (pw && !result.browsers.chromium.ok) {
  result.next.push('Install browsers: rerun setup with --install-browsers.');
}

// Project layout: package manager, test scripts, runners, Playwright configs.
// Best effort and read-only; skills use it instead of hard-coding commands.
function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.amikoo', 'dist', 'build', 'out', 'coverage', '.next', 'playwright-report', 'test-results']);
function findFiles(dir, re, depth, found = []) {
  if (depth < 0) return found;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && !SKIP_DIRS.has(e.name)) findFiles(full, re, depth - 1, found);
    else if (e.isFile() && re.test(e.name)) found.push(full);
  }
  return found;
}

function detectProject() {
  const pkg = readJson(path.join(cwd, 'package.json'));
  const lockfiles = [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lockb', 'bun'],
    ['bun.lock', 'bun'],
    ['package-lock.json', 'npm'],
  ];
  const packageManager = lockfiles.find(([f]) => fs.existsSync(path.join(cwd, f)))?.[1] ?? 'npm';
  const workspaces = Array.isArray(pkg?.workspaces) ? pkg.workspaces : pkg?.workspaces?.packages ?? [];

  const scripts = {};
  for (const [k, v] of Object.entries(pkg?.scripts ?? {})) {
    if (/test|e2e|spec|playwright|vitest|jest|cypress|dev|start|serve/i.test(k)) scripts[k] = v;
  }

  // Runners declared in the root or any workspace package.json
  const pkgFiles = [path.join(cwd, 'package.json'), ...findFiles(cwd, /^package\.json$/, 2).filter((p) => p !== path.join(cwd, 'package.json'))];
  const runners = new Set();
  for (const p of pkgFiles) {
    const j = readJson(p);
    const deps = { ...j?.dependencies, ...j?.devDependencies };
    for (const r of ['@playwright/test', 'playwright', 'vitest', 'jest', 'mocha', 'cypress', 'supertest']) {
      if (deps[r]) runners.add(r);
    }
  }

  const playwrightConfigs = findFiles(cwd, /^playwright\.config\.(ts|js|mjs|cjs|mts|cts)$/, 3).map((file) => {
    const text = fs.readFileSync(file, 'utf8');
    const str = (key) => text.match(new RegExp(`${key}\\s*:\\s*["'\`]([^"'\`]+)["'\`]`))?.[1] ?? null;
    return {
      path: path.relative(cwd, file).split(path.sep).join('/'),
      testDir: str('testDir'),
      baseURL: str('baseURL'),
      webServer: /webServer\s*:/.test(text),
    };
  });

  return { packageManager, workspaces, scripts, runners: [...runners], playwrightConfigs, specs: detectSpecs() };
}

// Where the expected behavior is written down: spec and requirement documents, Gherkin features,
// API contracts, and Amikoo test plans. Triage and planning read these before deciding who is right.
function detectSpecs() {
  const SPEC_DIR = /^(specs?|requirements?|stories|user-stories|features|prd|acceptance|acceptance-criteria)$/i;
  const DOC = /\.(md|mdx|txt|feature|adoc|rst)$/i;
  const docs = new Set();
  const walk = (dir, depth, inSpecDir) => {
    if (depth < 0) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(full, depth - 1, inSpecDir || SPEC_DIR.test(e.name));
      } else if (e.isFile() && ((inSpecDir && DOC.test(e.name)) || /\.feature$/i.test(e.name))) docs.add(full);
    }
  };
  walk(cwd, 4, false);
  for (const f of findFiles(path.join(cwd, 'qa', 'plans'), /\.md$/i, 1)) docs.add(f);
  const contracts = findFiles(cwd, /^(openapi|swagger)[\w.-]*\.(ya?ml|json)$|\.(graphql|gql|proto)$/i, 4);
  const posixRel = (f) => path.relative(cwd, f).split(path.sep).join('/');
  const files = [...docs].map(posixRel).sort();
  const dirs = [...new Set(files.map((f) => path.posix.dirname(f)))].sort();
  return { dirs, files: files.slice(0, 50), total: files.length, contracts: contracts.map(posixRel).sort().slice(0, 20) };
}
result.project = detectProject();

// Output folder
const outDir = path.join(cwd, '.amikoo');
fs.mkdirSync(path.join(outDir, 'runs'), { recursive: true });
let gitignored = false;
const giPath = path.join(cwd, '.gitignore');
// Inside any git work tree, not only at its root: a package in a monorepo gets its own entries
// (`.git` is a folder in a clone, a file in a worktree or submodule).
const inGitRepo = (dir) => fs.existsSync(path.join(dir, '.git')) || (path.dirname(dir) !== dir && inGitRepo(path.dirname(dir)));
if (inGitRepo(cwd)) {
  const gi = fs.existsSync(giPath) ? fs.readFileSync(giPath, 'utf8') : '';
  const missing = [];
  if (!/^\/?\.amikoo\/?$/m.test(gi)) missing.push('.amikoo/');
  if (!gi.split(/\r?\n/).includes('.amikoo-run-*.config.ts')) missing.push('.amikoo-run-*.config.ts');
  if (missing.length) fs.appendFileSync(giPath, `${gi && !gi.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  gitignored = true;
}
result.outputDir = { path: outDir.split(path.sep).join('/'), gitignored };

writeStdout(JSON.stringify(result, null, 2) + '\n');
process.exit(result.next.length ? 1 : 0);
