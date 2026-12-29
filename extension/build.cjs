'use strict';
// SPDX-License-Identifier: GPL-3.0-only
const fs = require('node:fs');
const path = require('node:path');
const { bundledSource } = require('../scripts/source.cjs');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const output = path.join(__dirname, 'dist');
const manifest = JSON.parse(read('manifest.json'));
const pluginManifest = JSON.parse(read('../manifest.json'));
if (manifest.version !== pluginManifest.version || manifest.name !== pluginManifest.name ||
    manifest.description !== pluginManifest.description) {
  throw new Error('Extension metadata must match the stable plugin manifest');
}

// The distribution is an allowlist, not an accumulation from earlier builds.
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
for (const name of ['app.html', 'browser.css', 'background.js', 'manifest.json', 'privacy.html']) {
  fs.copyFileSync(path.join(__dirname, name), path.join(output, name));
}
fs.mkdirSync(path.join(output, 'icons'));
for (const size of [16, 32, 48, 128]) {
  const name = 'icons/icon' + size + '.png';
  fs.copyFileSync(path.join(__dirname, name), path.join(output, name));
}
fs.copyFileSync(path.join(__dirname, '../src/plugin-style.css'), path.join(output, 'styles.css'));
fs.copyFileSync(path.join(__dirname, '../LICENSE'), path.join(output, 'LICENSE'));
const shared = bundledSource(name => read('../src/' + name), false);
fs.writeFileSync(path.join(output, 'app.js'), [
  '"use strict";\n// SPDX-License-Identifier: GPL-3.0-only',
  '// Código compartilhado do Miau Decks. Copyright Clara Cavalcante.',
  '(() => {',
  read('browser-host.js'),
  'const obsidian_1 = browserHost;',
  shared,
  read('app.js'),
  '})();\n',
].join('\n'));
