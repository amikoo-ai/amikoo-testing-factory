#!/usr/bin/env node
// Amikoo browser driver. Run from the root of the project under test.
//
//   node browser.mjs snapshot <url> [--out dir] [--headed] [--browser chromium|firefox|webkit]
//   node browser.mjs run <steps.json> [--out dir] [--headed] [--browser ...]
//
// Writes step-N.yaml (accessibility snapshot) and step-N.png per step plus summary.json
// to .amikoo/explore/<timestamp>/ and prints the summary to stdout. Not .amikoo/runs/: that holds
// test runs, and the triage capture script reads the newest one.
// Playwright is resolved from the user's project (see amikoo-setup).

import { createRequire } from 'node:module';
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

const argv = process.argv.slice(2);
const [command, target] = argv;
const has = (f) => argv.includes(f);
const opt = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

function fail(message, code = 2) {
  writeStdout(JSON.stringify({ ok: false, error: message }, null, 2) + '\n');
  process.exit(code);
}

if (!['snapshot', 'run'].includes(command) || !target) {
  fail('Usage: browser.mjs snapshot <url> | run <steps.json> [--out dir] [--headed] [--browser name]');
}

// Resolve Playwright from the project, not from the plugin folder.
const req = createRequire(path.join(process.cwd(), 'package.json'));
let pw = null;
for (const mod of ['@playwright/test', 'playwright']) {
  try {
    pw = req(mod);
    break;
  } catch {
    /* try next */
  }
}
if (!pw) fail('Playwright not found in this project. Run the amikoo-setup skill first.');

const browserName = opt('--browser', 'chromium');
if (!pw[browserName]) fail(`Unknown browser "${browserName}". Use chromium, firefox or webkit.`);

// Load the plan
let plan;
if (command === 'snapshot') {
  plan = { url: target, steps: [] };
} else {
  try {
    plan = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (err) {
    fail(`Could not read steps file: ${err.message}`);
  }
  if (!plan.url) fail('Steps file needs a "url".');
  plan.steps ??= [];
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(opt('--out', path.join('.amikoo', 'explore', stamp)));
fs.mkdirSync(outDir, { recursive: true });

// Secrets: "$ENV:NAME" -> process.env.NAME, never echoed back.
// Every resolved secret is also masked in snapshot files, since accessibility
// snapshots include input values.
const secrets = new Set();
function resolveValue(v) {
  if (typeof v === 'string' && v.startsWith('$ENV:')) {
    const name = v.slice(5);
    if (process.env[name] === undefined) throw new Error(`Environment variable ${name} is not set`);
    const value = process.env[name];
    if (value.length >= 3) secrets.add(value);
    return value;
  }
  return v;
}
function mask(text) {
  let out = text;
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) out = out.split(s).join('***');
  return out;
}
function redact(step) {
  const copy = { ...step };
  if (typeof copy.value === 'string' && !copy.value.startsWith('$ENV:')) copy.value = '***';
  return copy;
}

function locate(page, s) {
  const exact = s.exact === true ? { exact: true } : {};
  let loc = null;
  if (s.role) loc = page.getByRole(s.role, s.name ? { name: s.name, ...exact } : {});
  else if (s.label) loc = page.getByLabel(s.label, exact);
  else if (s.placeholder) loc = page.getByPlaceholder(s.placeholder, exact);
  else if (s.text) loc = page.getByText(s.text, exact);
  else if (s.testId) loc = page.getByTestId(s.testId);
  else if (s.selector) loc = page.locator(s.selector);
  if (!loc) return null;
  return typeof s.nth === 'number' ? loc.nth(s.nth) : loc.first();
}

async function doStep(page, s, baseUrl) {
  const timeout = s.timeout ?? 10000;
  const need = () => {
    const l = locate(page, s);
    if (!l) throw new Error(`Action "${s.action}" needs a locator (role, label, placeholder, text, testId or selector)`);
    return l;
  };
  switch (s.action) {
    case 'goto':
      await page.goto(new URL(s.url, baseUrl).toString(), { timeout });
      break;
    case 'click':
      await need().click({ timeout });
      break;
    case 'fill':
      await need().fill(String(resolveValue(s.value ?? '')), { timeout });
      break;
    case 'select':
      await need().selectOption(String(resolveValue(s.value)), { timeout });
      break;
    case 'check':
      await need().check({ timeout });
      break;
    case 'uncheck':
      await need().uncheck({ timeout });
      break;
    case 'hover':
      await need().hover({ timeout });
      break;
    case 'press': {
      const l = locate(page, s);
      if (l) await l.press(s.key, { timeout });
      else await page.keyboard.press(s.key);
      break;
    }
    case 'waitFor':
      await need().waitFor({ state: 'visible', timeout });
      break;
    case 'expectUrl':
      await page.waitForURL((u) => u.toString().includes(s.contains), { timeout });
      break;
    case 'snapshot':
      break;
    default:
      throw new Error(`Unknown action "${s.action}"`);
  }
  await page.waitForLoadState('domcontentloaded', { timeout }).catch(() => {});
}

async function capture(page, i) {
  const yamlPath = path.join(outDir, `step-${i}.yaml`);
  const pngPath = path.join(outDir, `step-${i}.png`);
  let snapshot = '';
  try {
    snapshot = await page.locator('body').ariaSnapshot({ timeout: 5000 });
  } catch (err) {
    snapshot = `# snapshot failed: ${err.message.split('\n')[0]}`;
  }
  fs.writeFileSync(yamlPath, mask(snapshot) + '\n');
  await page.screenshot({ path: pngPath, fullPage: true }).catch(() => {});
  return { snapshot: yamlPath.split(path.sep).join('/'), screenshot: pngPath.split(path.sep).join('/'), url: mask(page.url()), title: mask(await page.title().catch(() => '')) };
}

const summary = { ok: true, browser: browserName, outDir: outDir.split(path.sep).join('/'), steps: [], consoleErrors: [], failedRequests: [] };
let browser;
try {
  browser = await pw[browserName].launch({ headless: !has('--headed') });
} catch (err) {
  fail(`Could not launch ${browserName}: ${String(err.message || err).split('\n')[0]}. Check browser installation with amikoo-setup.`);
}
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && summary.consoleErrors.length < 50) summary.consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('requestfailed', (r) => {
    if (summary.failedRequests.length < 50) summary.failedRequests.push(`${r.method()} ${r.url()} — ${r.failure()?.errorText ?? ''}`);
  });

  // Step 0: open the start URL
  try {
    await page.goto(plan.url, { timeout: 30000 });
    summary.steps.push({ i: 0, action: 'open', ok: true, ...(await capture(page, 0)) });
  } catch (err) {
    summary.ok = false;
    summary.steps.push({ i: 0, action: 'open', ok: false, error: err.message.split('\n')[0], ...(await capture(page, 0)) });
  }

  for (let i = 0; summary.ok && i < plan.steps.length; i++) {
    const s = plan.steps[i];
    const n = i + 1;
    try {
      await doStep(page, s, plan.url);
      summary.steps.push({ i: n, ...redact(s), ok: true, ...(await capture(page, n)) });
    } catch (err) {
      summary.ok = false;
      summary.steps.push({ i: n, ...redact(s), ok: false, error: err.message.split('\n')[0], ...(await capture(page, n)) });
    }
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
writeStdout(JSON.stringify(summary, null, 2) + '\n');
process.exit(summary.ok ? 0 : 1);
