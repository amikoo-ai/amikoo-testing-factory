// Builds the test projects the matrix runs, each a "user repo" with its own Playwright, from
// template/ (tests, page object, fixtures) and app/ (the demo app they test):
//
//   node e2e/setup.mjs                      esm and cjs projects with @playwright/test 1.58.2
//   node e2e/setup.mjs --pw 1.60.0 --suffix -pw160
//   node e2e/setup.mjs --only esm|cjs
//   node e2e/setup.mjs --edge               the `edge` project only: edge/tests, checked by edge.mjs
//
// esm: "type": "module"; cjs: CommonJS.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : def;
};
const pw = arg('--pw', '1.58.2');
const only = arg('--only', null);
const suffix = arg('--suffix', '');
const edge = process.argv.includes('--edge');

const variants = edge
  ? [{ name: `edge${suffix}`, flavor: 'esm', edge: true }]
  : ['esm', 'cjs'].map((flavor) => ({ name: `${flavor}${suffix}`, flavor })).filter((v) => !only || v.flavor === only);

for (const v of variants) {
  const dir = path.join(here, 'projects', v.name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(path.join(here, 'template'), dir, { recursive: true });
  const devDependencies = { '@playwright/test': pw };
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: `capture-e2e-${v.name}`, private: true, type: v.flavor === 'esm' ? 'module' : 'commonjs', devDependencies }, null, 2),
  );
  if (v.edge) wireEdge(dir);
  console.log(`\n${dir}: @playwright/test@${pw}`);
  execSync('npm install --no-audit --no-fund', { cwd: dir, stdio: 'inherit' });
  execSync('npx playwright install chromium', { cwd: dir, stdio: 'inherit' });
}

// The edge suite replaces the template's tests, and runs each test in two Playwright projects.
function wireEdge(dir) {
  fs.rmSync(path.join(dir, 'tests'), { recursive: true, force: true });
  fs.rmSync(path.join(dir, 'pages'), { recursive: true, force: true });
  fs.cpSync(path.join(here, 'edge', 'tests'), path.join(dir, 'tests'), { recursive: true });
  const config = path.join(dir, 'playwright.config.ts');
  const before = fs.readFileSync(config, 'utf8');
  const after = before.replace(
    "projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],",
    "projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }, { name: 'chromium-2', use: { ...devices['Desktop Chrome'] } }],",
  );
  if (after === before) throw new Error('could not add the second project to the edge config');
  fs.writeFileSync(config, after);
}

