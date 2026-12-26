'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const REPO = 'claralimasilva/miau-decks';
const FILES = ['main.js', 'manifest.json', 'styles.css'];

function context(env, manifest) {
  if (env.GITHUB_REPOSITORY !== REPO || env.GITHUB_REF !== 'refs/heads/main' ||
      !['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) ||
      !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '') ||
      manifest.id !== 'miau-decks' || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    throw new Error('Release context rejected');
  }
  return { repo: REPO, sha: env.GITHUB_SHA, version: manifest.version };
}

function parseApi(result) {
  const output = String(result.stdout || '');
  const separator = output.match(/\r?\n\r?\n/);
  const status = /^HTTP\/\S+\s+(\d{3})(?:\s|$)/.exec(output)?.[1];
  if (status === '404' && result.status !== 0) return null;
  if (!['200', '201'].includes(status) || result.status !== 0 || !separator) {
    throw new Error('Could not establish GitHub API state');
  }
  return JSON.parse(output.slice(separator.index + separator[0].length));
}

function ghApi(method, endpoint, args = []) {
  return parseApi(spawnSync('gh', ['api', '--include', '--method', method, endpoint, ...args],
    { cwd: root, encoding: 'utf8', timeout: 30000 }));
}
function assertTag(tag, ctx) {
  if (!tag || tag.ref !== 'refs/tags/' + ctx.version ||
      tag.object?.type !== 'commit' || tag.object.sha !== ctx.sha) {
    throw new Error('Existing tag does not identify this validated commit');
  }
}
function inspect(ctx, api) {
  const prefix = 'repos/' + ctx.repo;
  // Existing releases are immutable; never attest again, modify, or overwrite.
  const released = api('GET', prefix + '/releases/tags/' + ctx.version);
  if (released !== null) {
    if (released.tag_name !== ctx.version) throw new Error('Unexpected release identity');
    return { create: false };
  }
  const tag = api('GET', prefix + '/git/ref/tags/' + ctx.version);
  if (tag !== null) assertTag(tag, ctx);
  return { create: true, tag };
}

function verifyChecksums(text, readFile) {
  const lines = text.trimEnd().split(/\r?\n/);
  if (lines.length !== FILES.length) throw new Error('Unexpected artifact list');
  const seen = new Set();
  for (const line of lines) {
    const m = /^([a-f0-9]{64}) [ *](main\.js|manifest\.json|styles\.css)$/.exec(line);
    if (!m || seen.has(m[2])) throw new Error('Unexpected artifact checksum');
    seen.add(m[2]);
    const actual = crypto.createHash('sha256').update(readFile(m[2])).digest('hex');
    if (actual !== m[1]) throw new Error(m[2] + ' changed after the attestation input was computed');
  }
}

function publish(ctx, api, runRelease, verify) {
  const state = inspect(ctx, api);
  if (!state.create) return false;
  verify();
  const prefix = 'repos/' + ctx.repo;
  if (state.tag === null) {
    // Create the version ref once, after attestation; a race/422 fails closed.
    assertTag(api('POST', prefix + '/git/refs', ['-f', 'ref=refs/tags/' + ctx.version, '-f', 'sha=' + ctx.sha]), ctx);
  }
  assertTag(api('GET', prefix + '/git/ref/tags/' + ctx.version), ctx);
  // Check again immediately before publishing; never edit an existing release.
  const released = api('GET', prefix + '/releases/tags/' + ctx.version);
  if (released !== null) {
    if (released.tag_name !== ctx.version) throw new Error('Unexpected release identity');
    return false;
  }
  verify();
  runRelease(['release', 'create', ctx.version, ...FILES, '--repo', ctx.repo, '--verify-tag',
    '--title', 'Miau Decks ' + ctx.version, '--notes',
    'Versão ' + ctx.version + ' do Miau Decks. Procedência dos três arquivos de distribuição disponível em GitHub Attestations.']);
  return true;
}

function run() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const ctx = context(process.env, manifest);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (head.status !== 0 || head.stdout.trim() !== ctx.sha) throw new Error('Checkout is not the validated commit');
  const mode = process.argv[2];
  if (mode === 'preflight') {
    const state = inspect(ctx, ghApi);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'create=' + state.create + '\nversion=' + ctx.version + '\n');
    console.log(state.create ? 'New version eligible for build and attestation' : 'Release already exists; no changes');
  } else if (mode === 'publish') {
    if (process.env.MIAU_RELEASE_VERSION !== ctx.version) throw new Error('Version changed after preflight');
    const verify = () => verifyChecksums(fs.readFileSync(process.env.MIAU_RELEASE_CHECKSUMS, 'utf8'), file => fs.readFileSync(path.join(root, file)));
    const runRelease = args => {
      const result = spawnSync('gh', args, { cwd: root, stdio: 'inherit', timeout: 120000 });
      if (result.status !== 0) throw new Error('Release creation failed; no overwrite attempted');
    };
    console.log(publish(ctx, ghApi, runRelease, verify) ? 'Release created' : 'Release already exists; no changes');
  } else throw new Error('Usage: node scripts/release.cjs preflight|publish');
}
if (require.main === module) run();
module.exports = { context, parseApi, inspect, verifyChecksums, publish };
