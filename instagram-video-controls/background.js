// Chrome only runs content scripts in pages that load *after* an extension is
// installed, updated or reloaded. Instagram tabs that were already open would
// show no controls until refreshed, so add the controls to them right away.

const INSTAGRAM_TABS = ['https://www.instagram.com/*', 'https://instagram.com/*'];

chrome.runtime.onInstalled.addListener(async () => {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: INSTAGRAM_TABS });
  } catch (_) {
    return;
  }
  for (const tab of tabs) {
    if (!tab.id || tab.discarded) continue; // discarded tabs reload (and get the script) when opened
    chrome.scripting
      .executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
      .catch(() => { /* tab not ready or not accessible; it will get the script on its next load */ });
  }
});
