'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { bundledSource } = require('../scripts/source.cjs');
const root = path.resolve(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'miau-build-test-'));
const entries = [['main.js', 'plugin.js'], ['styles.css', 'plugin-style.css']];
const names = entries.map(([output]) => output);
const sourceBytes = (dir, output, sourceName) => {
  const read = name => fs.readFileSync(path.join(dir, 'src', name));
  return output === 'main.js' ? Buffer.from(bundledSource(read, true)) : read(sourceName);
};

// Simulate a conservative clean verifier that strips generated basenames
// recursively, not just outputs at the repository root. Only touch the
// ephemeral test copy; never remove anything from the real checkout.
function cleanGenerated(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) cleanGenerated(file);
    else if (entry.isFile() && names.includes(entry.name)) fs.unlinkSync(file);
  }
}
try {
  fs.mkdirSync(path.join(work, 'src'));
  fs.mkdirSync(path.join(work, 'scripts'));
  fs.copyFileSync(path.join(root, 'scripts', 'build.cjs'), path.join(work, 'scripts', 'build.cjs'));
  fs.copyFileSync(path.join(root, 'scripts', 'source.cjs'), path.join(work, 'scripts', 'source.cjs'));
  for (const [output, sourceName] of entries) {
    fs.copyFileSync(path.join(root, 'src', sourceName), path.join(work, 'src', sourceName));
    fs.copyFileSync(path.join(root, output), path.join(work, output));
  }
  for (const name of ['deck-sync.js', 'deck-sync-v2.js', 'deck-editor-sync.js', 'miau-account.js']) {
    fs.copyFileSync(path.join(root, 'src', name), path.join(work, 'src', name));
  }
  cleanGenerated(work);
  for (const [output, sourceName] of entries) {
    assert.equal(fs.existsSync(path.join(work, output)), false);
    assert.equal(fs.existsSync(path.join(work, 'src', sourceName)), true,
      'canonical source must survive recursive generated-file cleanup');
  }
  const build = (...args) => spawnSync(process.execPath, [path.join(work, 'scripts', 'build.cjs'), ...args], { cwd: os.tmpdir(), encoding: 'utf8' });
  assert.notEqual(build('--check').status, 0, 'missing artifacts must fail the check');
  assert.equal(build().status, 0);
  for (const [name] of entries) assert.deepEqual(fs.readFileSync(path.join(work, name)), fs.readFileSync(path.join(root, name)));
  const original = fs.readFileSync(path.join(work, 'main.js'));
  fs.appendFileSync(path.join(work, 'main.js'), '\n// stale artifact\n');
  assert.notEqual(build('--check').status, 0, 'stale output must fail');
  assert.equal(build().status, 0);assert.deepEqual(fs.readFileSync(path.join(work, 'main.js')), original);
  fs.appendFileSync(path.join(work, 'src', 'plugin.js'), '\n// synthetic source change\n');
  assert.notEqual(build('--check').status, 0, 'source edit must affect generated artifact');
  assert.equal(build().status, 0);
  assert.notDeepEqual(fs.readFileSync(path.join(work, 'main.js')), original);
  assert.deepEqual(fs.readFileSync(path.join(work, 'main.js')), sourceBytes(work, 'main.js', 'plugin.js'));
  // CSS source changes must also be detected and rebuilt, without depending
  // on stale output at either location.
  const css = fs.readFileSync(path.join(work, 'styles.css'));
  fs.appendFileSync(path.join(work, 'src', 'plugin-style.css'), '\n/* synthetic source change */\n');
  assert.notEqual(build('--check').status, 0);
  assert.equal(build().status, 0);
  assert.notDeepEqual(fs.readFileSync(path.join(work, 'styles.css')), css);
  assert.deepEqual(fs.readFileSync(path.join(work, 'styles.css')), fs.readFileSync(path.join(work, 'src', 'plugin-style.css')));
  assert.equal(build('--check').status, 0);
  for (const [name, sourceName] of entries) assert.deepEqual(fs.readFileSync(path.join(root, name)), sourceBytes(root, name, sourceName));
  console.log('PASS: recursive clean build generates both files; exact bytes, idempotent rebuild, stale/missing detection and real source dependency.');
} finally { fs.rmSync(work, { recursive: true, force: true }); }
