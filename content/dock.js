(function (global) {
  'use strict';

  // 仅在顶层网页挂载，避免在广告/内嵌 iframe 内重复出现
  if (global.top !== global.self) return;
  if (document.getElementById('qldock-extension-host')) return;

  const store = global.QLDock && global.QLDock.store;
  const mountPanel = global.QLDock && global.QLDock.mountPanel;
  const PANEL_CSS = global.QLDock && global.QLDock.PANEL_CSS;
  if (!store || !mountPanel || !PANEL_CSS) return;

  let host = null;
  let shadow = null;
  let wrap = null;
  let handleHit = null;
  let drawer = null;
  let isHostMounted = false;
  let panelApi = null;

  let isOpen = false;
  let isLocked = false;
  let hoverOpenEnabled = true;
  let currentTopPercent = 42;
  let isHostHidden = false;
  let currentSettings = Object.assign({}, store.DEFAULT_SETTINGS);
  let isFullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  let openTimer = null;
  let closeTimer = null;
  let isDragging = false;
  let dragStartY = 0;
  let dragStartPercent = 42;
  let didDragMove = false;
  const currentHostname = (window.location && window.location.hostname) || '';

  function clearTimers() {
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = null;
    }
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  function positionDrawer() {
    if (!isHostMounted || !drawer) return;
    const vh = window.innerHeight || 800;
    const anchorY = (currentTopPercent / 100) * vh;
    const estHeight = Math.min(520, Math.round(vh * 0.82), Math.max(drawer.offsetHeight || 0, 260));
    if (currentTopPercent <= 55) {
      const maxTop = Math.max(12, vh - estHeight - 12);
      const topPx = Math.max(12, Math.min(maxTop, Math.round(anchorY - 48)));
      drawer.style.top = topPx + 'px';
      drawer.style.bottom = 'auto';
    } else {
      const maxBottom = Math.max(12, vh - estHeight - 12);
      const bottomPx = Math.max(12, Math.min(maxBottom, Math.round(vh - anchorY - 48)));
      drawer.style.bottom = bottomPx + 'px';
      drawer.style.top = 'auto';
    }
  }

  function updateVisibility() {
    const shouldHide = isHostHidden || isFullscreen;
    if (!isHostMounted) {
      if (!isHostHidden) {
        ensureHostMounted();
      } else {
        return;
      }
    }
    if (shouldHide) {
      clearTimers();
      isOpen = false;
      wrap.classList.remove('is-open');
      host.style.display = 'none';
    } else {
      host.style.display = '';
    }
  }

  function applySettingsToDom() {
    if (!isHostMounted) return;
    host.setAttribute('data-theme', currentSettings.theme || 'auto');
    wrap.classList.toggle('is-left', currentSettings.side === 'left');
    handleHit.style.top = currentTopPercent + '%';
  }

  function applySettings(settings) {
    if (!settings) return;
    currentSettings = settings;
    hoverOpenEnabled = settings.hoverOpen !== false;
    currentTopPercent = Number.isFinite(settings.topPercent) ? settings.topPercent : 42;
    isHostHidden = store.isHostHidden(settings, currentHostname);
    updateVisibility();
    applySettingsToDom();
    if (isOpen) {
      positionDrawer();
    }
  }

  function ensurePanelMounted() {
    if (panelApi || !drawer) return;
    panelApi = mountPanel(drawer, {
      mode: 'dock',
      currentHostname,
      initialSettings: currentSettings,
      isOpen() {
        return isOpen;
      },
      onLockChange(locked) {
        isLocked = locked;
        if (locked && closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
      },
      onSettingsChange(settings) {
        applySettings(settings);
      },
      onLaunched() {
        if (!isLocked) {
          setTimeout(() => setOpen(false), 450);
        }
      }
    });
  }

  function setOpen(nextOpen) {
    if (nextOpen && (isHostHidden || isFullscreen || !isHostMounted)) {
      return;
    }
    isOpen = nextOpen;
    if (isOpen) {
      if (!panelApi) {
        ensurePanelMounted();
      } else if (typeof panelApi.onOpen === 'function') {
        panelApi.onOpen();
      }
      positionDrawer();
    }
    if (wrap) {
      wrap.classList.toggle('is-open', isOpen);
    }
  }

  function scheduleOpen() {
    if (isDragging) return;
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (isOpen) return;
    openTimer = setTimeout(() => {
      setOpen(true);
    }, 100);
  }

  function scheduleClose() {
    if (isLocked || isDragging) return;
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = null;
    }
    closeTimer = setTimeout(() => {
      if (!isLocked && !isDragging) {
        setOpen(false);
      }
    }, 320);
  }

  function finishDrag() {
    if (!isDragging) return;
    isDragging = false;
    if (didDragMove) {
      store.saveSettings({ topPercent: currentTopPercent }).catch(() => {});
      setTimeout(() => {
        didDragMove = false;
      }, 60);
    }
  }

  function onFullscreenChange() {
    isFullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    updateVisibility();
  }

  function ensureHostMounted() {
    if (isHostMounted) return;
    if (document.getElementById('qldock-extension-host')) return;

    host = document.createElement('qldock-root');
    host.id = 'qldock-extension-host';
    host.setAttribute('data-theme', currentSettings.theme || 'auto');
    host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647; pointer-events: none;';

    shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = PANEL_CSS;
    shadow.appendChild(styleEl);

    wrap = document.createElement('div');
    wrap.className = 'ql-dock-wrap';

    handleHit = document.createElement('div');
    handleHit.className = 'ql-handle-hit';
    handleHit.title = 'QuickLaunch Dock（悬停展开，上下拖动可调节位置）';

    const handleBar = document.createElement('div');
    handleBar.className = 'ql-handle-bar';
    handleHit.appendChild(handleBar);

    drawer = document.createElement('div');
    drawer.className = 'ql-dock-drawer';

    wrap.appendChild(handleHit);
    wrap.appendChild(drawer);
    shadow.appendChild(wrap);

    handleHit.addEventListener('mouseenter', () => {
      if (hoverOpenEnabled) {
        scheduleOpen();
      }
    });

    handleHit.addEventListener('mouseleave', () => {
      scheduleClose();
    });

    drawer.addEventListener('mouseenter', () => {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    });

    drawer.addEventListener('mouseleave', () => {
      scheduleClose();
    });

    handleHit.addEventListener('click', () => {
      if (didDragMove) {
        didDragMove = false;
        return;
      }
      clearTimers();
      setOpen(!isOpen);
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
      if (isOpen) {
        positionDrawer();
      }
    });

    window.addEventListener('mouseup', finishDrag);
    window.addEventListener('blur', finishDrag);

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !isOpen) return;
      if (panelApi && typeof panelApi.handleEscape === 'function' && panelApi.handleEscape()) {
        e.stopPropagation();
        return;
      }
      if (!isLocked) {
        clearTimers();
        setOpen(false);
      }
    });

    // 点击网页空白处时若非锁定状态则收起
    document.addEventListener('mousedown', (e) => {
      if (!isOpen || isLocked) return;
      const path = e.composedPath ? e.composedPath() : [];
      if (!path.includes(host)) {
        clearTimers();
        setOpen(false);
      }
    });

    window.addEventListener('resize', () => {
      if (isOpen) {
        positionDrawer();
      }
    });

    isHostMounted = true;
    applySettingsToDom();
    positionDrawer();
    (document.documentElement || document.body).appendChild(host);
  }

  // 仅监听设置变化（忽略快捷键列表变更），避免在未展开或隐藏站点时触发全量读取
  store.onChange(
    (change) => {
      if (change && change.settingsChanged) {
        applySettings(change.settings);
      }
    },
    { items: false, settings: true }
  );

  // 先读取轻量设置并校验当前域名隐藏规则；未隐藏时仅挂载边缘拉手，展开时再懒加载完整面板
  const loadSettingsPromise =
    typeof store.loadSettings === 'function'
      ? store.loadSettings()
      : store.loadAll().then((d) => d.settings);

  loadSettingsPromise
    .then((settings) => {
      applySettings(settings);
    })
    .catch(() => {});
})(typeof globalThis !== 'undefined' ? globalThis : window);
