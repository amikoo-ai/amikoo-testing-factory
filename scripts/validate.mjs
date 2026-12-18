#!/usr/bin/env node
// Validates the plugin layout so every host can load it.
// Usage: node scripts/validate.mjs   (exit 1 on any error)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

function frontmatter(file) {
  const text = fs.readFileSync(file, 'utf8');
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return null;
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kv) data[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return { data, body: m[2] };
}

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Manifests: present, valid JSON, same name + version
const manifests = ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', '.codex-plugin/plugin.json'];
const seen = {};
for (const rel of manifests) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) {
    err(`${rel}: missing`);
    continue;
  }
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!j.name || !NAME_RE.test(j.name)) err(`${rel}: "name" must be kebab-case`);
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(j.version ?? '')) err(`${rel}: "version" must be semver`);
    seen[rel] = j;
  } catch (e) {
    err(`${rel}: invalid JSON (${e.message})`);
  }
}
const versions = new Set(Object.values(seen).map((j) => j.version));
const names = new Set(Object.values(seen).map((j) => j.name));
if (versions.size > 1) err(`manifest versions differ: ${[...versions].join(', ')}`);
if (names.size > 1) err(`manifest names differ: ${[...names].join(', ')}`);

const mp = path.join(root, '.claude-plugin/marketplace.json');
if (fs.existsSync(mp)) {
  try {
    const j = JSON.parse(fs.readFileSync(mp, 'utf8'));
    for (const p of j.plugins ?? []) {
      if (p.version && !versions.has(p.version)) err(`marketplace.json: ${p.name} version ${p.version} does not match plugin.json`);
    }
  } catch (e) {
    err(`marketplace.json: invalid JSON (${e.message})`);
  }
}

// Skills: Agent Skills spec basics
const skillsDir = path.join(root, 'skills');
const skillNames = new Set();
const skillBodies = [];
for (const dir of fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir) : []) {
  const full = path.join(skillsDir, dir);
  if (!fs.statSync(full).isDirectory()) continue;
  const file = path.join(full, 'SKILL.md');
  const where = `skills/${dir}`;
  if (!fs.existsSync(file)) {
    err(`${where}: missing SKILL.md`);
    continue;
  }
  const fm = frontmatter(file);
  if (!fm) {
    err(`${where}/SKILL.md: missing YAML front matter`);
    continue;
  }
  const { name, description } = fm.data;
  if (!name) err(`${where}: front matter needs "name"`);
  else {
    if (name !== dir) err(`${where}: name "${name}" must match folder name`);
    if (!NAME_RE.test(name) || name.length > 64) err(`${where}: name must be kebab-case, max 64 chars`);
  }
  if (!description) err(`${where}: front matter needs "description"`);
  else if (description.length > 1024) err(`${where}: description over 1024 chars`);
  const lines = fm.body.split('\n').length;
  if (lines > 500) warn(`${where}: SKILL.md body is ${lines} lines; move detail into references/`);
  // Referenced relative files exist
  for (const ref of fm.body.matchAll(/`((?:references|scripts)\/[^`\s]+)`/g)) {
    if (!fs.existsSync(path.join(full, ref[1]))) err(`${where}: references missing file ${ref[1]}`);
  }
  skillNames.add(dir);
  skillBodies.push([where, fm.body]);
}
if (skillNames.size === 0) err('skills/: no skills found');
for (const [where, body] of skillBodies) {
  for (const ref of body.matchAll(/`(amikoo-[a-z0-9-]+)`/g)) {
    if (!skillNames.has(ref[1])) err(`${where}: points to unknown skill ${ref[1]}`);
  }
}

// Agents: front matter + skills they point to exist
const agentsDir = path.join(root, 'agents');
for (const f of fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir) : []) {
  if (!f.endsWith('.md')) continue;
  const where = `agents/${f}`;
  const fm = frontmatter(path.join(agentsDir, f));
  if (!fm) {
    err(`${where}: missing YAML front matter`);
    continue;
  }
  if (fm.data.name !== f.replace(/\.md$/, '')) err(`${where}: name must match file name`);
  if (!fm.data.description) err(`${where}: needs "description"`);
  for (const ref of fm.body.matchAll(/`(amikoo-[a-z0-9-]+)`/g)) {
    if (!skillNames.has(ref[1])) err(`${where}: points to unknown skill ${ref[1]}`);
  }
  // Subagents only get plugin skills that are preloaded or loaded with the Skill tool.
  const head = fs.readFileSync(path.join(agentsDir, f), 'utf8').split(/\r?\n---\r?\n/)[0];
  const block = head.match(/^skills:[ \t]*\r?\n((?:[ \t]+-[ \t]*.+\r?\n?)+)/m);
  const preload = block ? [...block[1].matchAll(/-[ \t]*["']?([^"'\s]+)/g)].map((m) => m[1]) : [];
  if (!preload.length) err(`${where}: list the skill(s) it follows under "skills:" so they are preloaded`);
  for (const s of preload) if (!skillNames.has(s)) err(`${where}: preloads unknown skill ${s}`);
  if (!/\bSkill\b/.test(fm.data.tools ?? '')) warn(`${where}: "tools" lacks Skill, so it cannot load other skills`);
}

for (const w of warnings) console.log(`warn  ${w}`);
for (const e of errors) console.log(`error ${e}`);
console.log(errors.length ? `\n${errors.length} error(s)` : `ok — ${skillNames.size} skill(s), manifests at ${[...versions][0]}`);
process.exit(errors.length ? 1 : 0);
