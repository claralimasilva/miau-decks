'use strict';
// Source files are plain JS/CSS. Select the Obsidian sections of shared JS
// and copy CSS; no compiler, dependency resolution, timestamps or network.
const fs = require('node:fs');
const path = require('node:path');
const { deckSource } = require('./source.cjs');
const root = path.resolve(__dirname, '..');
// Canonical basenames must differ from generated ones: some clean-build
// verifiers remove every main.js and styles.css before running this script.
const outputs = [['main.js', 'plugin.js'], ['styles.css', 'plugin-style.css']];
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
  throw new Error('Usage: node scripts/build.cjs [--check]');
}
for (const [name, sourceName] of outputs) {
  const input = fs.readFileSync(path.join(root, 'src', sourceName));
  const source = name === 'main.js' ? Buffer.from(deckSource(input.toString('utf8'), true)) : input;
  const target = path.join(root, name);
  if (args[0] === '--check') {
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(source)) {
      throw new Error(name + ' differs from its canonical source; run npm run build');
    }
  } else {
    fs.writeFileSync(target, source);
  }
}
console.log(args[0] === '--check' ? 'Generated JS/CSS match canonical sources' : 'Built main.js and styles.css from src/');
