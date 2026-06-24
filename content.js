/**
 * AutoType Pro - Content Script
 * v1.2.0 - Fixed SkillRack / Ace Editor indentation
 *
 * KEY FIX: Content scripts run in an isolated world and CANNOT access
 * page-level JavaScript objects like `ace`, `editor`, or DOM element
 * properties set by page scripts (like `.env.editor`).
 * 
 * Solution: We inject a small script into the PAGE context that can
 * access the Ace editor API directly, disabling ALL auto-indent
 * mechanisms before typing.
 */

(() => {
  'use strict';

  // ============================================
  // Guard: Prevent double-injection
  // ============================================
  if (window.__autoTypeProLoaded) {
    console.log('[AutoType Pro] Already loaded in this frame, skipping.');
    return;
  }
  window.__autoTypeProLoaded = true;

  // ============================================
  // State Variables
  // ============================================
  let config = {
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

  let isTyping = false;
  let shouldStop = false;
  let activeTimeout = null;

  const codesDown = new Set();

  // ============================================
  // Load Configuration on Script Init
  // ============================================
  async function loadConfig() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'GET_CONFIG' });
      if (response && response.success && response.config) {
        config = { ...config, ...response.config };
      }
    } catch (err) {
      try {
        const data = await chrome.storage.local.get(null);
        config = { ...config, ...data };
      } catch (err2) {
        console.warn('[AutoType Pro] Could not load config:', err2.message);
      }
    }
  }

  loadConfig();

  // ============================================
  // Storage Change Listener
  // ============================================
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in config) {
        config[key] = newValue;
      }
    }
    if (changes.enabled && changes.enabled.newValue === false && isTyping) {
      stopTyping();
    }
  });

  // ============================================
  // Message Listener
  // ============================================
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.type) {
      case 'CONFIG_UPDATED':
        config = { ...config, ...message.config };
        sendResponse({ success: true });
        break;
      case 'TOGGLE_ENABLED':
        config.enabled = message.enabled;
        if (!config.enabled && isTyping) {
          stopTyping();
        }
        sendResponse({ success: true });
        break;
      default:
        sendResponse({ success: false });
    }
  });

  // ============================================
  // Keyboard Shortcut Detection (Shift + A + S)
  // ============================================
  document.addEventListener('keydown', (e) => {
    const code = e.code;
    codesDown.add(code);

    const shiftHeld = codesDown.has('ShiftLeft') || codesDown.has('ShiftRight');
    const aHeld = codesDown.has('KeyA');
    const sHeld = codesDown.has('KeyS');
    const isCombo = shiftHeld && aHeld && sHeld;

    if (isCombo) {
      e.preventDefault();
      e.stopPropagation();
      if (!codesDown.has('_combo_fired')) {
        codesDown.add('_combo_fired');
        handleShortcut();
      }
    }
  }, true);

  document.addEventListener('keyup', (e) => {
    codesDown.delete(e.code);
    if (['ShiftLeft', 'ShiftRight', 'KeyA', 'KeyS'].includes(e.code)) {
      codesDown.delete('_combo_fired');
    }
  }, true);

  window.addEventListener('blur', () => {
    codesDown.clear();
  });

  // ============================================
  // PAGE-LEVEL SCRIPT INJECTION
  // 
  // Content scripts run in an isolated world and
  // CANNOT access page JS variables (window.editor,
  // ace.edit, element.env.editor, etc.)
  //
  // We inject a helper script into the page context
  // that communicates with us via CustomEvents.
  // ============================================

  function injectPageScript() {
    if (document.getElementById('__autotype_page_script')) return;

    const script = document.createElement('script');
    script.id = '__autotype_page_script';
    script.textContent = `
    (function() {
      'use strict';

      // Track typing state
      let _atp_typing = false;
      let _atp_stopFlag = false;
      let _atp_savedSettings = null;

      // ---- Find the Ace editor instance ----
      function findAceEditor() {
        // Method 1: Global 'editor' variable (common on SkillRack)
        if (window.editor && typeof window.editor.getSession === 'function') {
          return window.editor;
        }

        // Method 2: DOM elements with .ace_editor class
        const aceElements = document.querySelectorAll('.ace_editor');
        for (const el of aceElements) {
          if (el.env && el.env.editor) {
            return el.env.editor;
          }
        }

        // Method 3: Global ace object
        if (typeof ace !== 'undefined') {
          // Try ace.edit on existing elements
          for (const el of aceElements) {
            try {
              const ed = ace.edit(el);
              if (ed && typeof ed.getSession === 'function') return ed;
            } catch(e) {}
          }
          // Try common IDs
          for (const id of ['editor', 'ace-editor', 'code-editor', 'codeEditor']) {
            const el = document.getElementById(id);
            if (el) {
              try {
                const ed = ace.edit(el);
                if (ed && typeof ed.getSession === 'function') return ed;
              } catch(e) {}
            }
          }
        }

        // Method 4: Search all window properties
        for (const key of Object.keys(window)) {
          try {
            const val = window[key];
            if (val && typeof val === 'object' && typeof val.getSession === 'function' && typeof val.getCursorPosition === 'function') {
              return val;
            }
          } catch(e) {}
        }

        return null;
      }

      // ---- Listen for typing commands from content script ----
      window.addEventListener('__autotype_command', function(e) {
        const data = e.detail;

        if (data.action === 'detect') {
          const editor = findAceEditor();
          const found = !!editor;
          window.dispatchEvent(new CustomEvent('__autotype_response', {
            detail: { action: 'detect', found: found }
          }));
        }

        else if (data.action === 'start_typing') {
          const editor = findAceEditor();
          if (!editor) {
            window.dispatchEvent(new CustomEvent('__autotype_response', {
              detail: { action: 'error', message: 'Ace editor not found' }
            }));
            return;
          }

          _atp_stopFlag = false;
          startAceTyping(editor, data.text, data.speed, data.humanize, data.codeMode, data.loop);
        }

        else if (data.action === 'stop_typing') {
          _atp_stopFlag = true;
        }
      });

      // ---- The actual typing function running in PAGE context ----
      async function startAceTyping(editor, text, speed, humanize, codeMode, loop) {
        if (_atp_typing) return;
        _atp_typing = true;

        const session = editor.getSession();

        // =====================================================
        // DISABLE ALL AUTO-INDENT MECHANISMS
        // =====================================================

        // 1. Save and disable editor behaviors (auto-brackets, etc.)
        const savedBehaviours = editor.getBehavioursEnabled();
        const savedWrapBehaviours = editor.getWrapBehavioursEnabled();
        editor.setBehavioursEnabled(false);
        editor.setWrapBehavioursEnabled(false);

        // 2. Override the language mode's getNextLineIndent
        //    This is what Ace calls to auto-indent after Enter
        const mode = session.getMode();
        const origGetNextLineIndent = mode.getNextLineIndent;
        mode.getNextLineIndent = function() { return ''; };

        // 3. Also override checkOutdent to prevent auto-outdent
        const origCheckOutdent = mode.checkOutdent;
        const origAutoOutdent = mode.autoOutdent;
        mode.checkOutdent = function() { return false; };
        mode.autoOutdent = function() {};

        // 4. Disable electricChars if present
        let origElectricChars = null;
        if (mode.$getIndent) {
          // Some modes use this
        }

        console.log('[AutoType Pro] All Ace auto-indent mechanisms disabled.');

        // =====================================================
        // TYPE CHARACTER BY CHARACTER
        // =====================================================
        do {
          for (let i = 0; i < text.length; i++) {
            if (_atp_stopFlag) break;

            const char = text[i];
            const cursor = editor.getCursorPosition();

            // Raw document insert — completely bypasses all Ace input handling
            session.doc.insert(cursor, char);

            // Move cursor to correct position after insert
            if (char === '\\n') {
              editor.moveCursorTo(cursor.row + 1, 0);
            } else {
              editor.moveCursorTo(cursor.row, cursor.column + 1);
            }

            // Clear selection to prevent issues
            editor.clearSelection();

            // Scroll to cursor
            editor.renderer.scrollCursorIntoView();

            // Delay
            let charDelay = speed;
            if (humanize) {
              const variance = speed * 0.3;
              charDelay = speed + (Math.random() * variance * 2 - variance);

              if (char === ' ' && codeMode) {
                charDelay = Math.max(3, speed * 0.15);
              }
              if (char === '\\n') {
                charDelay = speed * 1.0 + Math.random() * speed * 0.3;
              }
              if ('.!?,;:'.includes(char)) charDelay += speed * 1.2;
            }

            await new Promise(r => setTimeout(r, Math.max(3, Math.round(charDelay))));
          }

          if (_atp_stopFlag) break;
          if (loop) await new Promise(r => setTimeout(r, speed * 5));
        } while (loop && !_atp_stopFlag);

        // =====================================================
        // RESTORE ALL ORIGINAL SETTINGS
        // =====================================================
        mode.getNextLineIndent = origGetNextLineIndent;
        mode.checkOutdent = origCheckOutdent;
        mode.autoOutdent = origAutoOutdent;
        editor.setBehavioursEnabled(savedBehaviours);
        editor.setWrapBehavioursEnabled(savedWrapBehaviours);

        console.log('[AutoType Pro] Ace settings restored.');

        _atp_typing = false;

        window.dispatchEvent(new CustomEvent('__autotype_response', {
          detail: { action: 'typing_done', stopped: _atp_stopFlag }
        }));
      }

      console.log('[AutoType Pro] Page-level helper script loaded.');
    })();
    `;

    (document.head || document.documentElement).appendChild(script);
  }

  // Inject as soon as possible
  injectPageScript();

  // ============================================
  // Communication with page script via CustomEvents
  // ============================================

  function sendToPage(data) {
    window.dispatchEvent(new CustomEvent('__autotype_command', { detail: data }));
  }

  function waitForPageResponse(expectedAction, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const handler = (e) => {
        if (e.detail && e.detail.action === expectedAction) {
          window.removeEventListener('__autotype_response', handler);
          resolve(e.detail);
        } else if (e.detail && e.detail.action === 'error') {
          window.removeEventListener('__autotype_response', handler);
          reject(new Error(e.detail.message));
        }
      };
      window.addEventListener('__autotype_response', handler);
      setTimeout(() => {
        window.removeEventListener('__autotype_response', handler);
        reject(new Error('Timeout waiting for page response'));
      }, timeoutMs);
    });
  }

  // Listen for typing_done from page script
  window.addEventListener('__autotype_response', (e) => {
    if (e.detail && e.detail.action === 'typing_done') {
      if (e.detail.stopped) {
        showOverlay('⏹ Typing stopped', '#ff6b6b');
      } else {
        showOverlay('✅ Typing completed!', '#00c896');
      }
      finishTyping();
    }
  });

  // ============================================
  // Shortcut Handler
  // ============================================
  async function handleShortcut() {
    console.log('[AutoType Pro] Shortcut detected!');

    if (isTyping) {
      shouldStop = true;
      sendToPage({ action: 'stop_typing' });
      showOverlay('⏹ Stopping...', '#ff6b6b');
      return;
    }

    if (!config.enabled) {
      showOverlay('⚠️ AutoType Pro is disabled — enable it from the popup', '#ffd43b');
      return;
    }

    if (!config.snippetText || config.snippetText.length === 0) {
      showOverlay('⚠️ No text saved — add a snippet in the popup', '#ffd43b');
      return;
    }

    // Make sure page script is injected
    injectPageScript();

    // Check if Ace editor exists on the page (via page-context script)
    try {
      sendToPage({ action: 'detect' });
      const response = await waitForPageResponse('detect', 2000);

      if (response.found) {
        // Ace editor found — type via page script (has full API access)
        console.log('[AutoType Pro] Ace editor detected via page context!');
        showOverlay('⌨️ Typing into Ace Editor...', '#00c896');

        isTyping = true;
        shouldStop = false;
        notifyTypingStatus(true);

        sendToPage({
          action: 'start_typing',
          text: config.snippetText,
          speed: config.typingSpeed,
          humanize: config.humanize,
          codeMode: config.codeMode,
          loop: config.loopMode
        });
        return;
      }
    } catch (err) {
      console.log('[AutoType Pro] Page script detection failed:', err.message);
    }

    // Fallback: regular editable element
    const target = getEditableElement();

    if (!target) {
      showOverlay('⚠️ Click on a text field first', '#ffd43b');
      return;
    }

    showOverlay('⌨️ Typing started...', '#00c896');
    startTyping(target);
  }

  // ============================================
  // Editable Element Detection
  // ============================================
  function getEditableElement() {
    const el = document.activeElement;
    if (!el || el === document.body) return null;

    if (el.tagName === 'TEXTAREA') return el;

    if (el.tagName === 'INPUT') {
      const editableTypes = ['text', 'search', 'url', 'tel', 'email', 'password', ''];
      if (editableTypes.includes((el.type || '').toLowerCase())) return el;
    }

    if (el.isContentEditable) return el;

    let parent = el.parentElement;
    while (parent) {
      if (parent.isContentEditable) return parent;
      parent = parent.parentElement;
    }

    return null;
  }

  // ============================================
  // Standard Typing Engine (textarea, input, contentEditable)
  // ============================================
  async function startTyping(target) {
    if (isTyping) return;

    isTyping = true;
    shouldStop = false;
    notifyTypingStatus(true);

    const text = config.snippetText;
    const speed = config.typingSpeed;
    const delay = config.startDelay;
    const loop = config.loopMode;
    const humanized = config.humanize;

    if (delay > 0) {
      await sleep(delay);
      if (shouldStop) { finishTyping(); return; }
    }

    do {
      for (let i = 0; i < text.length; i++) {
        if (shouldStop) { finishTyping(); return; }

        const currentTarget = getEditableElement();
        if (!currentTarget) {
          showOverlay('⏹ Target lost focus — typing stopped', '#ff6b6b');
          finishTyping();
          return;
        }

        const char = text[i];
        insertCharacter(currentTarget, char);

        let charDelay = speed;
        if (humanized) {
          const variance = speed * 0.4;
          charDelay = speed + (Math.random() * variance * 2 - variance);
          if ('.!?,;:'.includes(char)) charDelay += speed * 2;
          if (char === '\n') charDelay += speed * 1.5;
          if (char === ' ' && config.codeMode) {
            charDelay = Math.max(8, speed * 0.3);
          }
        }

        await sleep(Math.max(10, Math.round(charDelay)));
      }

      if (loop && !shouldStop) {
        await sleep(speed * 5);
      }
    } while (loop && !shouldStop);

    showOverlay('✅ Typing completed!', '#00c896');
    finishTyping();
  }

  function insertCharacter(target, char) {
    if (target.isContentEditable) {
      if (char === '\n') {
        document.execCommand('insertLineBreak', false, null);
      } else {
        document.execCommand('insertText', false, char);
      }
    } else {
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const before = target.value.substring(0, start);
      const after = target.value.substring(end);

      target.value = before + char + after;
      target.selectionStart = target.selectionEnd = start + 1;

      target.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: char
      }));

      target.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  // ============================================
  // Stop & Cleanup
  // ============================================
  function stopTyping() {
    shouldStop = true;
    sendToPage({ action: 'stop_typing' });
    if (activeTimeout) {
      clearTimeout(activeTimeout);
      activeTimeout = null;
    }
    if (isTyping) {
      finishTyping();
    }
  }

  function finishTyping() {
    isTyping = false;
    shouldStop = false;
    activeTimeout = null;
    notifyTypingStatus(false);
    console.log('[AutoType Pro] Typing session ended.');
  }

  // ============================================
  // Utility: Promise-based sleep with cancellation
  // ============================================
  function sleep(ms) {
    return new Promise(resolve => {
      activeTimeout = setTimeout(resolve, ms);
    });
  }

  // ============================================
  // Utility: Notify background of typing status
  // ============================================
  function notifyTypingStatus(status) {
    try {
      chrome.runtime.sendMessage({ type: 'TYPING_STATUS', isTyping: status });
    } catch (err) {
      // Extension context invalidated
    }
  }

  // ============================================
  // On-Page Overlay Notification
  // ============================================
  let overlayTimer = null;

  function showOverlay(text, color) {
    const existing = document.getElementById('__autotype_overlay');
    if (existing) existing.remove();
    if (overlayTimer) clearTimeout(overlayTimer);

    const overlay = document.createElement('div');
    overlay.id = '__autotype_overlay';
    overlay.textContent = text;
    Object.assign(overlay.style, {
      position: 'fixed',
      top: '16px',
      right: '16px',
      zIndex: '2147483647',
      padding: '10px 18px',
      borderRadius: '8px',
      background: '#1a1a2e',
      color: color || '#fff',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px',
      fontWeight: '600',
      boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
      border: `1px solid ${color || '#555'}`,
      transition: 'opacity 0.3s ease, transform 0.3s ease',
      opacity: '0',
      transform: 'translateY(-8px)',
      pointerEvents: 'none'
    });

    document.documentElement.appendChild(overlay);

    requestAnimationFrame(() => {
      overlay.style.opacity = '1';
      overlay.style.transform = 'translateY(0)';
    });

    overlayTimer = setTimeout(() => {
      overlay.style.opacity = '0';
      overlay.style.transform = 'translateY(-8px)';
      setTimeout(() => overlay.remove(), 300);
    }, 2500);
  }

  console.log('[AutoType Pro] Content script loaded (v1.2.0). Press Shift+A+S to trigger.');
})();
