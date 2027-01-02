(function () {
  'use strict';

  const app = document.getElementById('app');
  if (!app || !window.QLDock) return;

  const params = new URLSearchParams(window.location.search);
  const isTabMode = params.get('tab') === '1';
  const initialView = params.get('view') || 'list';

  if (isTabMode) {
    document.body.classList.add('is-tab-page');
    document.body.setAttribute('data-theme', 'auto');
    document.documentElement.setAttribute('data-theme', 'auto');
  }

  const styleEl = document.createElement('style');
  styleEl.textContent = window.QLDock.PANEL_CSS;
  document.head.appendChild(styleEl);

  function getActiveTabPage() {
    return new Promise((resolve) => {
      try {
        if (!window.chrome || !window.chrome.tabs || typeof window.chrome.tabs.query !== 'function') {
          resolve(null);
          return;
        }
        window.chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (window.chrome.runtime && window.chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          const tab = Array.isArray(tabs) && tabs[0];
          if (!tab || typeof tab.url !== 'string' || !tab.url) {
            resolve(null);
            return;
          }
          resolve({
            title: typeof tab.title === 'string' ? tab.title : '',
            url: tab.url
          });
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  const panelApi = window.QLDock.mountPanel(app, {
    mode: isTabMode ? 'tab' : 'popup',
    initialView,
    getCurrentPage: isTabMode ? undefined : getActiveTabPage,
    onSettingsChange(settings) {
      const theme = (settings && settings.theme) || 'auto';
      app.setAttribute('data-theme', theme);
      document.documentElement.setAttribute('data-theme', theme);
      if (isTabMode) {
        document.body.setAttribute('data-theme', theme);
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panelApi && typeof panelApi.handleEscape === 'function') {
      if (panelApi.handleEscape()) {
        e.preventDefault();
      }
    }
  });
})();
