// Builds the failure capture into the skill that ships it:
//   ../skills/amikoo-run-tests/scripts/capture/{dist,hook,SOURCE.md}
//
//   node scripts/build.mjs           build and write the shipped files
//   node scripts/build.mjs --check   build to a temporary folder and fail if the shipped files
//                                    differ (CI runs this, so they always match this source)
//
// dist/capture.cjs   the Node side (fixture, capture, extractor): one CommonJS bundle, so the ESM
//                    and CJS wrappers the hook generates share a single instance.
// dist/reporter.cjs  the Playwright reporter that completes failure_info.json at test end.
// dist/buildDomTree.js  the in-page script, read as text and run with page.evaluate.
// hook/              copied as is: plain CommonJS, preloaded with NODE_OPTIONS=--require.
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shipped = path.resolve(root, '..', 'skills', 'amikoo-run-tests', 'scripts', 'capture');
const check = process.argv.includes('--check');
const out = check ? fs.mkdtempSync(path.join(os.tmpdir(), 'amikoo-capture-check-')) : shipped;

const SOURCE_MD = `# Failure capture runtime (generated: do not edit)

Built from \`capture/\` at the root of this repo. Change the source there, then run
\`npm run build\` in \`capture/\` (CI fails if these files don't match the source). See
\`capture/README.md\`.

- \`hook/register.cjs\`: preloaded by \`run.mjs\` through \`NODE_OPTIONS=--require\`. In Playwright's
  processes only, it resolves \`@playwright/test\` to the project's own Playwright with the capture
  fixture added. Nothing is installed in the project and none of its files change.
- \`dist/capture.cjs\`: the capture. On a failed test it writes \`dom_elements.json\`,
  \`failure_screenshot.png\` (elements numbered), \`failure_screenshot_plain.png\` and \`failure_info.json\`
  to \`<run folder>/capture/<test>-<test id>/\`.
- \`dist/reporter.cjs\`: Playwright reporter that completes \`failure_info.json\` with the failing step's
  locator, action and location once the test ends.
- \`dist/buildDomTree.js\`: the script that reads the page's elements, run inside the browser.

Local only: nothing here makes a network request.
`;

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'dist'), { recursive: true });

const node = {
  bundle: true, platform: 'node', format: 'cjs', target: 'node18', external: ['@playwright/test'],
  logLevel: 'warning', logOverride: { 'direct-eval': 'silent' }, // the eval runs in the browser
  absWorkingDir: root,
};
await build({ ...node, entryPoints: ['src/index.ts'], outfile: path.join(out, 'dist', 'capture.cjs') });
await build({ ...node, entryPoints: ['src/reporter.ts'], outfile: path.join(out, 'dist', 'reporter.cjs') });
await build({
  entryPoints: ['src/dom/buildDomTree.ts'], outfile: path.join(out, 'dist', 'buildDomTree.js'), bundle: false,
  format: 'esm', target: 'es2022', minify: false, logLevel: 'warning', absWorkingDir: root, // readable: it ships for review
});

const p = (f) => path.join(out, 'dist', f);
fs.writeFileSync(p('buildDomTree.js'), fs.readFileSync(p('buildDomTree.js'), 'utf8').replace(/export\s*\{\s*\};?\n?/g, ''));
// Playwright loads the reporter as CommonJS: module.exports must be the class itself.
fs.appendFileSync(p('reporter.cjs'), '\nmodule.exports = module.exports.default;\n');
for (const f of ['capture.cjs', 'reporter.cjs']) {
  if (/require\(["']@playwright\/test["']\)/.test(fs.readFileSync(p(f), 'utf8'))) {
    throw new Error(`${f} must not load @playwright/test at run time: the hook loads the project's own`);
  }
}
fs.cpSync(path.join(root, 'hook'), path.join(out, 'hook'), { recursive: true });
fs.writeFileSync(path.join(out, 'SOURCE.md'), SOURCE_MD);

if (!check) {
  console.log(`built ${path.relative(process.cwd(), shipped)}`);
  process.exit(0);
}

// --check: every file must exist on both sides with the same bytes.
const list = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? list(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]);
const built = list(out).sort();
const committed = fs.existsSync(shipped) ? list(shipped).sort() : [];
const diffs = [
  ...built.filter((f) => !committed.includes(f)).map((f) => `missing: ${f}`),
  ...committed.filter((f) => !built.includes(f)).map((f) => `not built from source: ${f}`),
  ...built.filter((f) => committed.includes(f) && !fs.readFileSync(path.join(out, f)).equals(fs.readFileSync(path.join(shipped, f)))).map((f) => `differs: ${f}`),
];
fs.rmSync(out, { recursive: true, force: true });
if (diffs.length) {
  console.error(`skills/amikoo-run-tests/scripts/capture/ is out of date with capture/:\n  ${diffs.join('\n  ')}\nRun \`npm run build\` in capture/ and commit the result.`);
  process.exit(1);
}
console.log(`ok — ${built.length} shipped capture files match the source`);
