(function () {
  'use strict';

  const HOST_PERMISSION_ORIGINS = ['http://*/*', 'https://*/*'];

  const statusBadge = document.getElementById('statusBadge');
  const titleEl = document.getElementById('title');
  const descEl = document.getElementById('description');
  const successNotice = document.getElementById('successNotice');
  const declinedNotice = document.getElementById('declinedNotice');
  const grantBtn = document.getElementById('grantBtn');
  const openPanelBtn = document.getElementById('openPanelBtn');
  const closeBtn = document.getElementById('closeBtn');

  function getPermissionsApi() {
    if (typeof browser !== 'undefined' && browser && browser.permissions) {
      return { api: browser.permissions, isPromiseApi: true };
    }
    if (typeof chrome !== 'undefined' && chrome && chrome.permissions) {
      return { api: chrome.permissions, isPromiseApi: false };
    }
    return null;
  }

  function checkHostPermissions() {
    const perms = getPermissionsApi();
    if (!perms || typeof perms.api.contains !== 'function') {
      return Promise.resolve(false);
    }
    const query = { origins: HOST_PERMISSION_ORIGINS };
    if (perms.isPromiseApi) {
      try {
        return Promise.resolve(perms.api.contains(query))
          .then((granted) => Boolean(granted))
          .catch(() => false);
      } catch (_) {
        return Promise.resolve(false);
      }
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(Boolean(value));
      };
      try {
        const maybePromise = perms.api.contains(query, (granted) => {
          if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
            finish(false);
          } else {
            finish(granted);
          }
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(finish, () => finish(false));
        }
      } catch (_) {
        finish(false);
      }
    });
  }

  // 必须在点击事件处理器内同步调用 permissions.request，避免 Firefox 因异步边界拒绝弹窗
  function requestHostPermissionsSync(onResult) {
    const perms = getPermissionsApi();
    if (!perms || typeof perms.api.request !== 'function') {
      onResult(false);
      return;
    }
    const query = { origins: HOST_PERMISSION_ORIGINS };
    if (perms.isPromiseApi) {
      try {
        Promise.resolve(perms.api.request(query)).then(
          (granted) => onResult(Boolean(granted)),
          () => onResult(false)
        );
      } catch (_) {
        onResult(false);
      }
      return;
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      onResult(Boolean(value));
    };
    try {
      const maybePromise = perms.api.request(query, (granted) => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
          finish(false);
        } else {
          finish(granted);
        }
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(finish, () => finish(false));
      }
    } catch (_) {
      finish(false);
    }
  }

  function renderState(mode) {
    if (mode === 'granted') {
      statusBadge.textContent = '已完成授权';
      statusBadge.className = 'badge-pill is-success';
      titleEl.textContent = 'QuickLaunch Dock 边缘栏已就绪';
      descEl.textContent = '您已完成网站访问授权，现在可以在任意网页边缘悬停展开快捷启动栏。';
      successNotice.classList.add('is-visible');
      declinedNotice.classList.remove('is-visible');
      grantBtn.classList.add('hidden');
      openPanelBtn.classList.remove('hidden');
      closeBtn.textContent = '关闭此页';
      return;
    }

    if (mode === 'declined') {
      statusBadge.textContent = '等待授权';
      statusBadge.className = 'badge-pill is-warning';
      titleEl.textContent = '一步开启 QuickLaunch Dock 边缘快捷栏';
      descEl.textContent = '没有网站访问权限时，边缘悬浮拉手无法在网页中显示；工具栏图标上的「!」角标会保持提示。';
      successNotice.classList.remove('is-visible');
      declinedNotice.classList.add('is-visible');
      grantBtn.classList.remove('hidden');
      grantBtn.disabled = false;
      grantBtn.textContent = '重新请求网站权限';
      openPanelBtn.classList.add('hidden');
      closeBtn.textContent = '稍后再说';
      return;
    }

    statusBadge.textContent = 'Firefox 首次安装引导';
    statusBadge.className = 'badge-pill';
    titleEl.textContent = '一步开启 QuickLaunch Dock 边缘快捷栏';
    descEl.textContent =
      'Firefox Manifest V3 默认不会自动授予扩展「访问所有网站的数据」权限，因此在授权前网页边缘拉手不会显示。点击下方按钮完成一次授权，即可立即在所有已打开网页中显示边缘快捷栏。';
    successNotice.classList.remove('is-visible');
    declinedNotice.classList.remove('is-visible');
    grantBtn.classList.remove('hidden');
    grantBtn.disabled = false;
    grantBtn.textContent = '一键开启网页边缘栏';
    openPanelBtn.classList.add('hidden');
    closeBtn.textContent = '稍后再说';
  }

  grantBtn.addEventListener('click', () => {
    grantBtn.disabled = true;
    requestHostPermissionsSync((granted) => {
      grantBtn.disabled = false;
      if (granted) {
        renderState('granted');
      } else {
        renderState('declined');
      }
    });
  });

  openPanelBtn.addEventListener('click', () => {
    const targetUrl =
      typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function'
        ? chrome.runtime.getURL('popup/popup.html?tab=1')
        : '../popup/popup.html?tab=1';
    window.location.href = targetUrl;
  });

  closeBtn.addEventListener('click', () => {
    window.close();
  });

  const perms = getPermissionsApi();
  if (perms && perms.api) {
    if (perms.api.onAdded && typeof perms.api.onAdded.addListener === 'function') {
      perms.api.onAdded.addListener(() => {
        checkHostPermissions().then((granted) => {
          if (granted) renderState('granted');
        });
      });
    }
    if (perms.api.onRemoved && typeof perms.api.onRemoved.addListener === 'function') {
      perms.api.onRemoved.addListener(() => {
        checkHostPermissions().then((granted) => {
          if (!granted) renderState('initial');
        });
      });
    }
  }

  checkHostPermissions().then((granted) => {
    renderState(granted ? 'granted' : 'initial');
  });
})();
