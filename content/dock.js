(function (global) {
  'use strict';

  // 仅在顶层网页挂载，避免在广告/内嵌 iframe 内重复出现
  if (global.top !== global.self) return;
  if (document.getElementById('qldock-extension-host')) return;

  const store = global.QLDock && global.QLDock.store;
  const mountPanel = global.QLDock && global.QLDock.mountPanel;
  const PANEL_CSS = global.QLDock && global.QLDock.PANEL_CSS;
  if (!store || !mountPanel || !PANEL_CSS) return;

  const host = document.createElement('qldock-root');
  host.id = 'qldock-extension-host';
  host.setAttribute('data-theme', 'auto');
  host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647; pointer-events: none;';

  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = PANEL_CSS;
  shadow.appendChild(styleEl);

  const wrap = document.createElement('div');
  wrap.className = 'ql-dock-wrap';

  const handleHit = document.createElement('button');
  handleHit.type = 'button';
  handleHit.className = 'ql-handle-hit';
  handleHit.title = 'QuickLaunch Dock（悬停展开，上下拖动可调节位置）';
  handleHit.setAttribute('aria-label', 'QuickLaunch Dock');
  handleHit.setAttribute('aria-expanded', 'false');
  handleHit.setAttribute('aria-controls', 'ql-dock-drawer');

  const handleBar = document.createElement('span');
  handleBar.className = 'ql-handle-bar';
  handleBar.setAttribute('aria-hidden', 'true');
  handleHit.appendChild(handleBar);

  const drawer = document.createElement('div');
  drawer.id = 'ql-dock-drawer';
  drawer.className = 'ql-dock-drawer';
  drawer.inert = true;

  wrap.appendChild(handleHit);
  wrap.appendChild(drawer);
  shadow.appendChild(wrap);

  let isOpen = false;
  let isLocked = false;
  let hoverOpenEnabled = true;
  let currentTopPercent = 42;
  let isSettingsLoaded = false;
  let isHostHidden = false;
  let isFullscreen = Boolean(document.fullscreenElement);
  let openTimer = null;
  let closeTimer = null;
  let launchCloseTimer = null;
  let dragResetTimer = null;
  let isDragging = false;
  let dragStartY = 0;
  let dragStartPercent = 42;
  let didDragMove = false;
  let drawerResizeObserver = null;
  let isObservingDrawer = false;
  let lastDrawerHeight = null;
  const currentHostname = (window.location && window.location.hostname) || '';

  function isDrawerFocused() {
    const active = shadow.activeElement;
    return Boolean(active && drawer.contains(active));
  }

  function isHostVisible() {
    return isSettingsLoaded && !isHostHidden && !isFullscreen && host.style.display !== 'none';
  }

  function updateVisibility() {
    const shouldHide = !isSettingsLoaded || isHostHidden || isFullscreen;
    if (shouldHide) {
      clearTimers();
      isOpen = false;
      isDragging = false;
      didDragMove = false;
      drawer.inert = true;
      handleHit.setAttribute('aria-expanded', 'false');
      wrap.classList.remove('is-open');
      host.style.display = 'none';
      syncDrawerObserver();
    } else {
      host.style.display = '';
      drawer.inert = !isOpen;
      handleHit.setAttribute('aria-expanded', String(isOpen));
      syncDrawerObserver();
    }
  }

  function clearCloseTimers() {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (launchCloseTimer) {
      clearTimeout(launchCloseTimer);
      launchCloseTimer = null;
    }
  }

  function clearTimers() {
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = null;
    }
    clearCloseTimers();
    if (dragResetTimer) {
      clearTimeout(dragResetTimer);
      dragResetTimer = null;
    }
  }

  function syncDrawerObserver() {
    if (typeof global.ResizeObserver !== 'function') return;
    const shouldObserve = isOpen && isHostVisible();
    if (shouldObserve) {
      if (!drawerResizeObserver) {
        drawerResizeObserver = new global.ResizeObserver(() => {
          if (!isOpen || !isHostVisible()) return;
          const nextHeight = drawer.offsetHeight || 0;
          if (lastDrawerHeight !== null && nextHeight === lastDrawerHeight) return;
          positionDrawer();
        });
      }
      if (!isObservingDrawer) {
        drawerResizeObserver.observe(drawer);
        isObservingDrawer = true;
      }
    } else if (drawerResizeObserver && isObservingDrawer) {
      drawerResizeObserver.unobserve(drawer);
      isObservingDrawer = false;
      lastDrawerHeight = null;
    }
  }

  function positionDrawer() {
    if (!isOpen || !isHostVisible()) return;
    const vh = window.innerHeight || 800;
    const anchorY = (currentTopPercent / 100) * vh;
    const measuredHeight = drawer.offsetHeight || 0;
    lastDrawerHeight = measuredHeight;
    const maxHeight = Math.max(0, Math.min(520, Math.round(vh * 0.82), vh - 24));
    const estHeight = Math.min(maxHeight, Math.max(measuredHeight, 260));
    let nextTop = 'auto';
    let nextBottom = 'auto';
    if (currentTopPercent <= 55) {
      const maxTop = Math.max(12, vh - estHeight - 12);
      const topPx = Math.max(12, Math.min(maxTop, Math.round(anchorY - 48)));
      nextTop = topPx + 'px';
    } else {
      const maxBottom = Math.max(12, vh - estHeight - 12);
      const bottomPx = Math.max(12, Math.min(maxBottom, Math.round(vh - anchorY - 48)));
      nextBottom = bottomPx + 'px';
    }
    if (drawer.style.top !== nextTop) {
      drawer.style.top = nextTop;
    }
    if (drawer.style.bottom !== nextBottom) {
      drawer.style.bottom = nextBottom;
    }
  }

  function applySettings(settings) {
    if (!settings) return;
    isSettingsLoaded = true;
    hoverOpenEnabled = settings.hoverOpen !== false;
    currentTopPercent = Number.isFinite(settings.topPercent) ? settings.topPercent : 42;
    isHostHidden = store.isHostHidden(settings, currentHostname);
    host.setAttribute('data-theme', settings.theme || 'auto');
    wrap.classList.toggle('is-left', settings.side === 'left');
    handleHit.style.top = currentTopPercent + '%';
    updateVisibility();
    positionDrawer();
  }

  let pendingFocusDrawer = false;

  function setOpen(nextOpen, options) {
    const openOpts = options || {};
    if (nextOpen && !isHostVisible()) return;
    isOpen = Boolean(nextOpen);
    drawer.inert = !isOpen;
    handleHit.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) {
      pendingFocusDrawer = Boolean(openOpts.focusDrawer);
      ensurePanelMounted();
      positionDrawer();
    } else {
      pendingFocusDrawer = false;
    }
    wrap.classList.toggle('is-open', isOpen);
    syncDrawerObserver();
    if (isOpen && openOpts.focusDrawer) {
      const focusTarget = () => {
        if (!isOpen) return;
        if (panelApi && typeof panelApi.focusPrimary === 'function') {
          panelApi.focusPrimary();
        } else {
          const firstFocusable = /** @type {HTMLElement | null} */ (
            drawer.querySelector('input, button, [tabindex]:not([tabindex="-1"])')
          );
          if (firstFocusable) firstFocusable.focus();
        }
      };
      void drawer.offsetWidth;
      focusTarget();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(focusTarget);
      }
    } else if (!isOpen && openOpts.restoreFocus && !isHostHidden && !isFullscreen) {
      handleHit.focus();
    }
  }

  function scheduleOpen() {
    if (isDragging || !isHostVisible()) return;
    clearCloseTimers();
    if (isOpen) return;
    ensurePanelMounted();
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = null;
    }
    openTimer = setTimeout(() => {
      openTimer = null;
      setOpen(true);
    }, 100);
  }

  function scheduleClose() {
    if (isLocked || isDragging || isDrawerFocused()) return;
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = null;
    }
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (!isLocked && !isDragging && !isDrawerFocused()) {
        setOpen(false);
      }
    }, 320);
  }

  handleHit.addEventListener('mouseenter', () => {
    if (isOpen) {
      clearCloseTimers();
    }
    if (hoverOpenEnabled) {
      scheduleOpen();
    }
  });

  handleHit.addEventListener('mouseleave', () => {
    scheduleClose();
  });

  drawer.addEventListener('mouseenter', () => {
    clearCloseTimers();
  });

  drawer.addEventListener('mouseleave', () => {
    scheduleClose();
  });

  drawer.addEventListener('focusin', () => {
    clearCloseTimers();
  });

  handleHit.addEventListener('click', (e) => {
    if (didDragMove) {
      didDragMove = false;
      if (dragResetTimer) {
        clearTimeout(dragResetTimer);
        dragResetTimer = null;
      }
      return;
    }
    clearTimers();
    const isKeyboard = e.detail === 0;
    const nextOpen = !isOpen;
    setOpen(nextOpen, { focusDrawer: nextOpen && isKeyboard });
  });

  handleHit.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const delta = e.key === 'ArrowUp' ? -4 : 4;
      currentTopPercent = Math.max(8, Math.min(88, currentTopPercent + delta));
      handleHit.style.top = currentTopPercent + '%';
      positionDrawer();
      store.saveSettings({ topPercent: currentTopPercent }).catch(() => {});
    }
  });

  // 上下拖拽拉手调节停靠高度
  handleHit.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    didDragMove = false;
    dragStartY = e.clientY;
    dragStartPercent = currentTopPercent;
    clearTimers();
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const dy = e.clientY - dragStartY;
    if (Math.abs(dy) > 4) {
      didDragMove = true;
    }
    if (!didDragMove) return;
    const vh = window.innerHeight || 800;
    const deltaPercent = (dy / vh) * 100;
    currentTopPercent = Math.max(8, Math.min(88, Math.round(dragStartPercent + deltaPercent)));
    handleHit.style.top = currentTopPercent + '%';
    positionDrawer();
  });

  function finishDrag() {
    if (!isDragging) return;
    isDragging = false;
    if (didDragMove) {
      store.saveSettings({ topPercent: currentTopPercent }).catch(() => {});
      if (dragResetTimer) {
        clearTimeout(dragResetTimer);
        dragResetTimer = null;
      }
      dragResetTimer = setTimeout(() => {
        dragResetTimer = null;
        didDragMove = false;
      }, 60);
    }
  }

  window.addEventListener('mouseup', finishDrag);
  window.addEventListener('blur', finishDrag);

  function onFullscreenChange() {
    isFullscreen = Boolean(document.fullscreenElement);
    updateVisibility();
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);

  let panelApi = null;
  let unsubscribeSettings = null;

  function ensurePanelMounted() {
    if (panelApi) return panelApi;
    if (unsubscribeSettings) {
      unsubscribeSettings();
      unsubscribeSettings = null;
    }
    panelApi = mountPanel(drawer, {
      mode: 'dock',
      currentHostname,
      getCurrentPage() {
        return {
          title: typeof document.title === 'string' ? document.title : '',
          url: (window.location && window.location.href) || ''
        };
      },
      onLockChange(locked) {
        isLocked = locked;
        if (locked) {
          clearCloseTimers();
        }
      },
      onSettingsChange(settings) {
        applySettings(settings);
      },
      onRender() {
        if (isOpen && isHostVisible()) {
          positionDrawer();
        }
      },
      onReady() {
        if (isOpen) {
          positionDrawer();
          if (pendingFocusDrawer && panelApi && typeof panelApi.focusPrimary === 'function') {
            pendingFocusDrawer = false;
            panelApi.focusPrimary();
          }
        }
      },
      onLaunched() {
        if (!isLocked) {
          if (launchCloseTimer) {
            clearTimeout(launchCloseTimer);
            launchCloseTimer = null;
          }
          launchCloseTimer = setTimeout(() => {
            launchCloseTimer = null;
            if (!isLocked && !isDragging && !isDrawerFocused()) {
              setOpen(false);
            }
          }, 450);
        }
      }
    });
    return panelApi;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen) return;
    if (panelApi && typeof panelApi.handleEscape === 'function' && panelApi.handleEscape()) {
      e.stopPropagation();
      return;
    }
    const canDismiss =
      panelApi && typeof panelApi.canDismissOnEscape === 'function'
        ? panelApi.canDismissOnEscape()
        : !isLocked;
    if (canDismiss) {
      clearTimers();
      setOpen(false, { restoreFocus: true });
    }
  });

  // 点击网页空白处时若非锁定状态则收起
  document.addEventListener('mousedown', (e) => {
    if (!isOpen || isLocked) return;
    const path = e.composedPath();
    if (!path.includes(host)) {
      clearTimers();
      setOpen(false);
    }
  });

  window.addEventListener('resize', () => {
    if (!isOpen || !isHostVisible()) return;
    positionDrawer();
  });

  updateVisibility();
  (document.documentElement || document.body).appendChild(host);

  unsubscribeSettings = store.onSettingsChange((settings) => {
    applySettings(settings);
  });

  store
    .loadSettings()
    .then((settings) => {
      applySettings(settings);
    })
    .catch(() => {
      if (!isSettingsLoaded) {
        applySettings(store.DEFAULT_SETTINGS);
      }
    });
})(globalThis);
