(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const rawUrl = params.get('url') || '';
  const rawName = params.get('name') || '';
  const isKnown = params.get('known') === '1';
  const openerParam = params.get('openerTabId');
  const openerTabId = openerParam !== null && /^\d+$/.test(openerParam) ? Number(openerParam) : undefined;

  const titleEl = document.getElementById('title');
  const urlBoxEl = document.getElementById('urlBox');
  const statusEl = document.getElementById('status');
  const retryBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('retryBtn'));
  const markKnownBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('markKnownBtn'));
  const pauseBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('pauseBtn'));
  const extendBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('extendBtn'));
  const revokeKnownBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('revokeKnownBtn'));
  const closeBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('closeBtn'));
  const cardEl = typeof document.querySelector === 'function' ? document.querySelector('.card') : null;

  const FIRST_USE_STATUS =
    '首次打开此协议：请在浏览器提示框中勾选“始终允许”并点击打开，完成后点击下方“已勾选，以后自动关”以启用后续自动关闭。';

  function closeAndReturn() {
    let closed = false;
    const fallbackClose = () => {
      if (closed) return;
      closed = true;
      window.close();
    };
    if (window.chrome && window.chrome.runtime && window.chrome.runtime.sendMessage) {
      const timer = setTimeout(fallbackClose, 300);
      try {
        window.chrome.runtime.sendMessage(
          { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId },
          () => {
            clearTimeout(timer);
            void window.chrome.runtime.lastError;
            fallbackClose();
          }
        );
        return;
      } catch (_) {
        clearTimeout(timer);
      }
    }
    fallbackClose();
  }

  closeBtn.addEventListener('click', closeAndReturn);

  const protocol = window.QLDock && window.QLDock.protocol;
  const store = window.QLDock && window.QLDock.store;

  function applyTheme(theme) {
    if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
      document.documentElement.setAttribute('data-theme', theme === 'light' || theme === 'dark' ? theme : 'auto');
    }
  }

  if (store && typeof store.loadSettings === 'function') {
    store
      .loadSettings()
      .then((settings) => {
        applyTheme(settings && settings.theme);
      })
      .catch(() => {
        applyTheme('auto');
      });
  }
  if (store && typeof store.onSettingsChange === 'function') {
    store.onSettingsChange((settings) => {
      applyTheme(settings && settings.theme);
    });
  }

  const check = protocol ? protocol.validateUrl(rawUrl) : { valid: false, reason: '校验模块未加载' };

  if (!check.valid || check.kind !== 'custom') {
    titleEl.textContent = '无法打开该链接';
    urlBoxEl.textContent = rawUrl || '（空链接）';
    statusEl.textContent = check.valid ? '仅支持自定义协议中转' : check.reason;
    statusEl.classList.add('is-error');
    retryBtn.style.display = 'none';
    return;
  }

  const targetUrl = check.url;
  titleEl.textContent = rawName ? `正在打开 ${rawName}` : `正在调用 ${check.scheme}://`;
  urlBoxEl.textContent = targetUrl;

  let autoCloseTimer = null;
  let paused = false;
  let extendCount = 0;
  const DEFAULT_AUTO_CLOSE_MS = 950;
  const EXTEND_STEP_MS = 10000;

  function clearAutoClose() {
    if (autoCloseTimer) {
      clearTimeout(autoCloseTimer);
      autoCloseTimer = null;
    }
  }

  function focusIfPossible(node) {
    if (node && typeof node.focus === 'function') {
      node.focus();
    }
  }

  function scheduleAutoClose(delayMs) {
    clearAutoClose();
    if (paused) return;
    autoCloseTimer = setTimeout(() => {
      autoCloseTimer = null;
      if (!paused) {
        closeAndReturn();
      }
    }, delayMs);
  }

  function triggerLaunch() {
    window.location.href = targetUrl;
  }

  function markSchemeAuthorized() {
    if (store && typeof store.markSchemeKnown === 'function') {
      return store.markSchemeKnown(check.scheme).catch(() => {});
    }
    return Promise.resolve();
  }

  function removeSchemeAuthorized() {
    if (store && typeof store.removeKnownScheme === 'function') {
      return store.removeKnownScheme(check.scheme).catch(() => {});
    }
    return Promise.resolve();
  }

  retryBtn.addEventListener('click', () => {
    clearAutoClose();
    triggerLaunch();
  });

  markKnownBtn.addEventListener('click', async () => {
    markKnownBtn.disabled = true;
    clearAutoClose();
    await markSchemeAuthorized();
    closeAndReturn();
  });

  if (revokeKnownBtn) {
    revokeKnownBtn.addEventListener('click', async () => {
      revokeKnownBtn.disabled = true;
      clearAutoClose();
      await removeSchemeAuthorized();
      revokeKnownBtn.style.display = 'none';
      markKnownBtn.disabled = false;
      markKnownBtn.style.display = '';
      statusEl.textContent = FIRST_USE_STATUS;
      focusIfPossible(markKnownBtn);
    });
  }

  if (isKnown) {
    // 已授权过的协议：拉起后自动关闭并切回原网页；若用户交互则立即暂停，并支持关闭或延长倒计时
    statusEl.textContent = '已拉起目标应用，即将自动关闭并返回原网页...';
    pauseBtn.style.display = '';
    if (extendBtn) {
      extendBtn.style.display = '';
      extendBtn.addEventListener('click', () => {
        paused = false;
        extendCount += 1;
        const nextDelay = extendCount * EXTEND_STEP_MS;
        statusEl.textContent = `已延长自动关闭，将在 ${Math.round(nextDelay / 1000)} 秒后自动关闭并返回原网页。`;
        scheduleAutoClose(nextDelay);
      });
    }

    const pauseOnKeyboardInteraction = () => {
      if (paused || !autoCloseTimer) return;
      clearAutoClose();
      statusEl.textContent =
        '检测到键盘交互，已暂停自动关闭。可点击“暂停关闭”停用倒计时，或点击“延长 10 秒”继续倒计时。';
    };

    if (cardEl && typeof cardEl.addEventListener === 'function') {
      cardEl.addEventListener('focusin', pauseOnKeyboardInteraction);
      cardEl.addEventListener('keydown', pauseOnKeyboardInteraction);
    }

    pauseBtn.addEventListener('click', () => {
      paused = true;
      clearAutoClose();
      pauseBtn.style.display = 'none';
      if (extendBtn) {
        extendBtn.style.display = 'none';
      }
      if (revokeKnownBtn) {
        revokeKnownBtn.disabled = false;
        revokeKnownBtn.style.display = '';
        focusIfPossible(revokeKnownBtn);
      }
      statusEl.textContent =
        '已暂停自动关闭。如果浏览器弹出了确认框，请勾选“始终允许”；如需恢复首次授权引导，可点击下方“重置此协议授权”。';
    });

    scheduleAutoClose(DEFAULT_AUTO_CLOSE_MS);
  } else {
    // 首次使用此协议：由用户显式确认已勾选“始终允许”，避免切走标签页时误判已授权
    statusEl.textContent = FIRST_USE_STATUS;
    markKnownBtn.style.display = '';
  }

  // 延迟极短时间触发，确保页面已完成首帧渲染且浏览器可正常挂接确认框
  setTimeout(triggerLaunch, 60);
})();
