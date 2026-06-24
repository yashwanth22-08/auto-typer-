/**
 * AutoType Pro - Popup Script
 * Handles UI interactions, settings management, and communication
 * with the background service worker.
 *
 * v1.1.0 - Added Code Mode, indent settings, line count
 */

// ============================================
// DOM Element References
// ============================================
const snippetText = document.getElementById('snippetText');
const charCount = document.getElementById('charCount');
const lineCount = document.getElementById('lineCount');
const btnSave = document.getElementById('btnSave');
const btnClear = document.getElementById('btnClear');
const btnToggle = document.getElementById('btnToggle');
const statusBadge = document.getElementById('statusBadge');
const statusText = statusBadge.querySelector('.status-text');
const toggleText = btnToggle.querySelector('.toggle-text');
const typingSpeed = document.getElementById('typingSpeed');
const typingSpeedValue = document.getElementById('typingSpeedValue');
const startDelay = document.getElementById('startDelay');
const startDelayValue = document.getElementById('startDelayValue');
const loopMode = document.getElementById('loopMode');
const humanize = document.getElementById('humanize');
const codeModeToggle = document.getElementById('codeModeToggle');
const indentStyle = document.getElementById('indentStyle');
const indentSize = document.getElementById('indentSize');
const indentInfo = document.getElementById('indentInfo');
const btnExport = document.getElementById('btnExport');
const btnImport = document.getElementById('btnImport');
const fileImport = document.getElementById('fileImport');
const toast = document.getElementById('toast');

// ============================================
// Default Configuration
// ============================================
const DEFAULT_CONFIG = {
  snippetText: '',
  enabled: false,
  typingSpeed: 40,
  startDelay: 500,
  loopMode: false,
  humanize: true,
  codeMode: true,
  indentStyle: 'spaces',
  indentSize: 4
};

// ============================================
// Initialization - Load saved state on popup open
// ============================================
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const data = await chrome.storage.local.get(null);
    const config = { ...DEFAULT_CONFIG, ...data };

    // Populate UI with saved values
    snippetText.value = config.snippetText || '';
    updateCounts();
    typingSpeed.value = config.typingSpeed;
    typingSpeedValue.textContent = config.typingSpeed + 'ms';
    startDelay.value = config.startDelay;
    startDelayValue.textContent = config.startDelay + 'ms';
    loopMode.checked = config.loopMode;
    humanize.checked = config.humanize;
    codeModeToggle.checked = config.codeMode !== false;
    indentStyle.value = config.indentStyle || 'spaces';
    indentSize.value = config.indentSize || 4;

    updateIndentInfo();
    updateToggleUI(config.enabled);
  } catch (err) {
    console.error('Failed to load config:', err);
    showToast('Failed to load settings', 'error');
  }
});

// ============================================
// Tab Navigation
// ============================================
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));

    tab.classList.add('active');
    const targetId = 'tab-' + tab.dataset.tab;
    document.getElementById(targetId).classList.add('active');
  });
});

// ============================================
// Character & Line Counter
// ============================================
function updateCounts() {
  const text = snippetText.value;
  charCount.textContent = text.length;
  lineCount.textContent = text ? text.split('\n').length : 0;
}

snippetText.addEventListener('input', updateCounts);

// ============================================
// Handle Tab key in textarea for code editing
// ============================================
snippetText.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const start = snippetText.selectionStart;
    const end = snippetText.selectionEnd;

    const indent = indentStyle.value === 'tabs' ? '\t' : ' '.repeat(parseInt(indentSize.value));

    // If text is selected, indent/dedent the selection
    if (start !== end) {
      const selectedText = snippetText.value.substring(start, end);
      const lines = selectedText.split('\n');

      if (e.shiftKey) {
        // Dedent: remove one level of indentation
        const dedented = lines.map(line => {
          if (indentStyle.value === 'tabs') {
            return line.startsWith('\t') ? line.substring(1) : line;
          } else {
            const spaces = parseInt(indentSize.value);
            const regex = new RegExp(`^ {1,${spaces}}`);
            return line.replace(regex, '');
          }
        }).join('\n');

        snippetText.value = snippetText.value.substring(0, start) + dedented + snippetText.value.substring(end);
        snippetText.selectionStart = start;
        snippetText.selectionEnd = start + dedented.length;
      } else {
        // Indent: add one level of indentation
        const indented = lines.map(line => indent + line).join('\n');
        snippetText.value = snippetText.value.substring(0, start) + indented + snippetText.value.substring(end);
        snippetText.selectionStart = start;
        snippetText.selectionEnd = start + indented.length;
      }
    } else {
      // No selection: insert indent at cursor
      snippetText.value = snippetText.value.substring(0, start) + indent + snippetText.value.substring(end);
      snippetText.selectionStart = snippetText.selectionEnd = start + indent.length;
    }

    updateCounts();
  }
});

// ============================================
// Save Button - Persist snippet and settings
// ============================================
btnSave.addEventListener('click', async () => {
  try {
    const config = {
      snippetText: snippetText.value,
      typingSpeed: parseInt(typingSpeed.value),
      startDelay: parseInt(startDelay.value),
      loopMode: loopMode.checked,
      humanize: humanize.checked,
      codeMode: codeModeToggle.checked,
      indentStyle: indentStyle.value,
      indentSize: parseInt(indentSize.value)
    };

    await chrome.storage.local.set(config);

    // Notify background and content scripts of the update
    chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED', config });

    showToast('Configuration saved!', 'success');
  } catch (err) {
    console.error('Save failed:', err);
    showToast('Failed to save', 'error');
  }
});

// ============================================
// Clear Button - Reset the text area
// ============================================
btnClear.addEventListener('click', () => {
  snippetText.value = '';
  updateCounts();
  showToast('Text cleared', 'info');
});

// ============================================
// Toggle Button - Enable/Disable the extension
// ============================================
btnToggle.addEventListener('click', async () => {
  try {
    const data = await chrome.storage.local.get('enabled');
    const newState = !data.enabled;

    await chrome.storage.local.set({ enabled: newState });

    chrome.runtime.sendMessage({ type: 'TOGGLE_ENABLED', enabled: newState });

    updateToggleUI(newState);
    showToast(newState ? 'Extension enabled' : 'Extension disabled', newState ? 'success' : 'info');
  } catch (err) {
    console.error('Toggle failed:', err);
    showToast('Toggle failed', 'error');
  }
});

// ============================================
// Range Slider Live Updates
// ============================================
typingSpeed.addEventListener('input', () => {
  typingSpeedValue.textContent = typingSpeed.value + 'ms';
});

startDelay.addEventListener('input', () => {
  startDelayValue.textContent = startDelay.value + 'ms';
});

// ============================================
// Code Mode & Indent Settings
// ============================================
function updateIndentInfo() {
  const style = indentStyle.value;
  const size = indentSize.value;
  indentInfo.textContent = style === 'tabs' ? 'Tabs' : `Spaces: ${size}`;
}

codeModeToggle.addEventListener('change', updateIndentInfo);
indentStyle.addEventListener('change', updateIndentInfo);
indentSize.addEventListener('change', updateIndentInfo);

// ============================================
// Export Configuration as JSON File
// ============================================
btnExport.addEventListener('click', async () => {
  try {
    const data = await chrome.storage.local.get(null);
    const exportData = {
      _meta: {
        app: 'AutoType Pro',
        version: '1.1.0',
        exportedAt: new Date().toISOString()
      },
      config: {
        snippetText: data.snippetText || '',
        typingSpeed: data.typingSpeed || DEFAULT_CONFIG.typingSpeed,
        startDelay: data.startDelay || DEFAULT_CONFIG.startDelay,
        loopMode: data.loopMode || false,
        humanize: data.humanize !== undefined ? data.humanize : true,
        enabled: data.enabled || false,
        codeMode: data.codeMode !== undefined ? data.codeMode : true,
        indentStyle: data.indentStyle || 'spaces',
        indentSize: data.indentSize || 4
      }
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `autotype-config-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);

    showToast('Config exported!', 'success');
  } catch (err) {
    console.error('Export failed:', err);
    showToast('Export failed', 'error');
  }
});

// ============================================
// Import Configuration from JSON File
// ============================================
btnImport.addEventListener('click', () => {
  fileImport.click();
});

fileImport.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const importData = JSON.parse(text);

    if (!importData.config || !importData._meta || importData._meta.app !== 'AutoType Pro') {
      showToast('Invalid config file', 'error');
      return;
    }

    const config = importData.config;

    await chrome.storage.local.set(config);

    snippetText.value = config.snippetText || '';
    updateCounts();
    typingSpeed.value = config.typingSpeed || DEFAULT_CONFIG.typingSpeed;
    typingSpeedValue.textContent = typingSpeed.value + 'ms';
    startDelay.value = config.startDelay || DEFAULT_CONFIG.startDelay;
    startDelayValue.textContent = startDelay.value + 'ms';
    loopMode.checked = config.loopMode || false;
    humanize.checked = config.humanize !== undefined ? config.humanize : true;
    codeModeToggle.checked = config.codeMode !== undefined ? config.codeMode : true;
    indentStyle.value = config.indentStyle || 'spaces';
    indentSize.value = config.indentSize || 4;
    updateIndentInfo();
    updateToggleUI(config.enabled || false);

    chrome.runtime.sendMessage({ type: 'CONFIG_UPDATED', config });

    showToast('Config imported!', 'success');
  } catch (err) {
    console.error('Import failed:', err);
    showToast('Invalid JSON file', 'error');
  }

  fileImport.value = '';
});

// ============================================
// UI Helper: Update toggle button appearance
// ============================================
function updateToggleUI(enabled) {
  if (enabled) {
    btnToggle.classList.add('active');
    toggleText.textContent = '⏸ Disable';
    statusBadge.classList.add('active');
    statusText.textContent = 'Enabled';
  } else {
    btnToggle.classList.remove('active');
    toggleText.textContent = '▶ Enable';
    statusBadge.classList.remove('active');
    statusText.textContent = 'Disabled';
  }
}

// ============================================
// Toast Notification System
// ============================================
let toastTimeout = null;

function showToast(message, type = 'info') {
  if (toastTimeout) clearTimeout(toastTimeout);

  const toastMsg = toast.querySelector('.toast-message');
  toastMsg.textContent = message;

  toast.className = 'toast ' + type;
  void toast.offsetWidth;
  toast.classList.add('show');

  toastTimeout = setTimeout(() => {
    toast.classList.remove('show');
  }, 2500);
}
