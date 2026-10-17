/* ElementCopy Lite — only inject into the tab after an explicit user gesture. */
const ACTION_TITLE = 'ElementCopy Lite · 点击开始或退出拾取';

async function toggleTab(tabId) {
  if (typeof tabId !== 'number') return;
  try {
    // Re-inject intentionally: the content script owns the toggle logic.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await chrome.action.setTitle({ tabId, title: ACTION_TITLE });
  } catch (error) {
    console.warn('[ElementCopy Lite] Cannot inject on this page:', error);
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#B45309' }).catch(() => {});
    await chrome.action.setBadgeText({ tabId, text: '!' }).catch(() => {});
    await chrome.action.setTitle({
      tabId,
      title: 'ElementCopy Lite：当前页面不可注入（例如 chrome:// 页面或浏览器扩展商店）'
    }).catch(() => {});
  }
}

chrome.action.onClicked.addListener((tab) => toggleTab(tab.id));
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-picker' && command !== 'copy-selection') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (typeof tab?.id !== 'number') return;
  if (command === 'toggle-picker') {
    await toggleTab(tab.id);
    return;
  }
  // A keyboard command is a user gesture, so activeTab also grants temporary
  // permission to inject the picker when copy is pressed before starting it.
  try {
    const reply = await chrome.tabs.sendMessage(tab.id, { type: 'ELEMENTCOPY_LITE_COPY' });
    if (reply?.handled) return;
  } catch (_) { /* no live picker in this tab */ }
  await toggleTab(tab.id);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'ELEMENTCOPY_LITE_CAPTURE') {
    // Only the injected top-frame script in the explicitly activated tab may
    // request an image. captureVisibleTab uses the existing activeTab grant.
    const tab = sender.tab;
    if (typeof tab?.id !== 'number' || sender.frameId !== 0 || !tab.active) {
      sendResponse({ ok: false, error: '非活动页面或不受支持的 frame' });
      return false;
    }
    chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (message?.type === 'ELEMENTCOPY_LITE_SHORTCUTS') {
    chrome.commands.getAll()
      .then((commands) => sendResponse({ commands: commands.map(({ name, shortcut }) => ({ name, shortcut })) }))
      .catch(() => sendResponse({ commands: [] }));
    return true;
  }
  if (message?.type === 'ELEMENTCOPY_LITE_OPEN_SHORTCUTS') {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type !== 'ELEMENTCOPY_LITE_STATE') return;
  const tabId = sender.tab?.id;
  if (typeof tabId !== 'number') return;
  const active = message.active === true;
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563EB' }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: active ? 'ON' : '' }).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  }
});
