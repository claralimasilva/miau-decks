'use strict';

// Platform-only sections are interleaved with the shared view and stores so
// the Obsidian build can still reproduce its existing distribution bytes.
function deckSource(source, obsidian) {
  return source.replace(
    /^\/\/ @(obsidian|chromium) begin\n([\s\S]*?)^\/\/ @\1 end\n/gm,
    (_, platform, section) => (platform === 'obsidian') === obsidian ? section : '',
  );
}

function bundledSource(read, obsidian) {
  return ['"use strict";', read('deck-sync.js'), read('deck-sync-v2.js'),
    read('deck-editor-sync.js'), deckSource(read('miau-account.js').toString(), obsidian),
    deckSource(read('plugin.js').toString(), obsidian)].join('\n');
}

module.exports = { bundledSource };
