/**
 * AutoType Pro - Background Service Worker
 * Handles message routing between popup and content scripts,
 * manages extension state, and coordinates typing operations.
 */

// ============================================
// Extension Install/Update Handler
// ============================================
chrome.runtime.onInstalled.addListener(async (details) => {
  // Set default configuration on first install
  if (details.reason === 'install') {
    await chrome.storage.local.set({
      snippetText: '',
      enabled: false,
      typingSpeed: 40,
      startDelay: 500,
      loopMode: false,
      humanize: true,
      codeMode: true,
      indentStyle: 'spaces',
      indentSize: 4
    });
    console.log('[AutoType Pro] Extension installed with default config.');
  }

  // Inject content script into all existing tabs on install or update
  // (content_scripts in manifest only apply to NEW page loads)
  injectIntoExistingTabs();
});

// Also inject when the service worker starts up (e.g., after Chrome restart)
chrome.runtime.onStartup.addListener(() => {
  injectIntoExistingTabs();
});

/**
 * Injects the content script into all existing http/https tabs.
 * This is necessary because manifest content_scripts only auto-inject
 * into pages loaded AFTER the extension is installed/enabled.
 */
async function injectIntoExistingTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      // Only inject into http/https pages (skip chrome://, edge://, etc.)
      if (tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: ['content.js']
          });
          console.log(`[AutoType Pro] Injected into tab ${tab.id}: ${tab.url}`);
        } catch (err) {
          // Some tabs may block injection (e.g., Chrome Web Store) — that's fine
          console.warn(`[AutoType Pro] Could not inject into tab ${tab.id}:`, err.message);
        }
      }
    }
  } catch (err) {
    console.error('[AutoType Pro] Tab injection failed:', err);
  }
}

// ============================================
// Message Listener - Route messages between popup and content scripts
// ============================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {

    // When config is updated from popup, relay to all content scripts
    case 'CONFIG_UPDATED':
      broadcastToContentScripts({ type: 'CONFIG_UPDATED', config: message.config });
      sendResponse({ success: true });
      break;

    // When extension is toggled on/off from popup
    case 'TOGGLE_ENABLED':
      broadcastToContentScripts({ type: 'TOGGLE_ENABLED', enabled: message.enabled });
      sendResponse({ success: true });
      break;

    // When content script requests the current config
    case 'GET_CONFIG':
      chrome.storage.local.get(null).then(config => {
        sendResponse({ success: true, config });
      }).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      // Return true to indicate async response
      return true;

    // When content script reports typing status changes
    case 'TYPING_STATUS':
      updateBadge(message.isTyping);
      sendResponse({ success: true });
      break;

    default:
      sendResponse({ success: false, error: 'Unknown message type' });
  }
});

// ============================================
// Broadcast Helper - Send message to all content scripts
// ============================================
async function broadcastToContentScripts(message) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      // Only message http/https tabs
      if (tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
        try {
          await chrome.tabs.sendMessage(tab.id, message);
        } catch (err) {
          // Tab might not have content script loaded yet - that's OK
        }
      }
    }
  } catch (err) {
    console.error('[AutoType Pro] Broadcast failed:', err);
  }
}

// ============================================
// Badge Update - Show typing status on extension icon
// ============================================
function updateBadge(isTyping) {
  if (isTyping) {
    chrome.action.setBadgeText({ text: 'ON' });
    chrome.action.setBadgeBackgroundColor({ color: '#00c896' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}
