'use strict';

// Platform-only sections are interleaved with the shared view and stores so
// the Obsidian build can still reproduce its existing distribution bytes.
function deckSource(source, obsidian) {
  return source.replace(
    /^\/\/ @obsidian begin\n([\s\S]*?)^\/\/ @obsidian end\n/gm,
    (_, section) => obsidian ? section : '',
  );
}

module.exports = { deckSource };
