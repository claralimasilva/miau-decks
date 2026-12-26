'use strict';
// SPDX-License-Identifier: GPL-3.0-only
let opening = Promise.resolve();

async function openDecks() {
  const url = chrome.runtime.getURL('app.html');
  const [existing] = await chrome.runtime.getContexts({
    contextTypes: ['TAB'],
    documentUrls: [url],
  });
  if (existing) {
    try {
      await chrome.tabs.update(existing.tabId, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
      return;
    } catch {
      // The tab may have closed since getContexts returned it.
    }
  }
  await chrome.tabs.create({ url });
}

chrome.action.onClicked.addListener(() => {
  opening = opening.then(openDecks).catch(error => console.error('Miau Decks', error));
});
