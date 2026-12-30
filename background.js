'use strict';

if (
  (!globalThis.QLDock || !globalThis.QLDock.protocol || !globalThis.QLDock.store) &&
  typeof importScripts === 'function'
) {
  importScripts('shared/protocol.js', 'shared/store.js');
}

const HOST_PERMISSION_ORIGINS = ['http://*/*', 'https://*/*'];
const ONBOARDING_PAGE_PATH = 'onboarding/onboarding.html';
const PERMISSION_BADGE_TEXT = '!';
const PERMISSION_BADGE_BG = '#f59e0b';
const PERMISSION_BADGE_TEXT_COLOR = '#ffffff';
const DOCK_CONTENT_SCRIPTS = [
  'shared/protocol.js',
  'shared/reg-parser.js',
  'shared/store.js',
  'shared/styles.js',
  'shared/panel.js',
  'content/dock.js'
];

function createTab(url, openerTabId) {
  return new Promise((resolve, reject) => {
    const createProps = { url, active: true };
    if (typeof openerTabId === 'number' && openerTabId >= 0) {
      createProps.openerTabId = openerTabId;
    }
    chrome.tabs.create(createProps, (tab) => {
      const err = chrome.runtime.lastError;
      if (err) {
        // 若 openerTabId 已失效，回退不带 openerTabId 重试
        if (createProps.openerTabId !== undefined) {
          chrome.tabs.create({ url, active: true }, (tab2) => {
            const err2 = chrome.runtime.lastError;
            if (err2) reject(new Error(err2.message));
            else resolve(tab2);
          });
          return;
        }
        reject(new Error(err.message));
      } else {
        resolve(tab);
      }
    });
  });
}

function isSchemeKnown(scheme) {
  return new Promise((resolve) => {
    try {
      if (!chrome.storage || !chrome.storage.local) {
        resolve(false);
        return;
      }
      const knownSchemesKey = globalThis.QLDock.store.STORAGE_KEY_KNOWN_SCHEMES;
      chrome.storage.local.get([knownSchemesKey], (res) => {
        const map = res && res[knownSchemesKey];
        resolve(Boolean(map && map[scheme]));
      });
    } catch (_) {
      resolve(false);
    }
  });
}

function isLauncherTabActive(launcherTabId) {
  if (typeof launcherTabId !== 'number' || launcherTabId < 0) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    try {
      if (!chrome.tabs || typeof chrome.tabs.query !== 'function') {
        resolve(false);
        return;
      }
      chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve(false);
          return;
        }
        const activeTab = Array.isArray(tabs) && tabs[0];
        resolve(Boolean(activeTab && activeTab.id === launcherTabId));
      });
    } catch (_) {
      resolve(false);
    }
  });
}

function closeLauncherTab(launcherTabId, openerTabId) {
  return new Promise((resolve) => {
    const finishRemove = () => {
      if (typeof launcherTabId !== 'number') {
        resolve({ ok: true });
        return;
      }
      chrome.tabs.remove(launcherTabId, () => {
        void chrome.runtime.lastError;
        resolve({ ok: true });
      });
    };

    const canActivateOpener =
      typeof openerTabId === 'number' && openerTabId >= 0 && openerTabId !== launcherTabId;

    if (!canActivateOpener) {
      finishRemove();
      return;
    }

    isLauncherTabActive(launcherTabId).then((isActive) => {
      if (isActive) {
        chrome.tabs.update(openerTabId, { active: true }, () => {
          void chrome.runtime.lastError;
          finishRemove();
        });
      } else {
        finishRemove();
      }
    });
  });
}

function resolveOpenerTabId(sender) {
  if (sender && sender.tab && typeof sender.tab.id === 'number' && sender.tab.id >= 0) {
    return Promise.resolve(sender.tab.id);
  }
  return new Promise((resolve) => {
    try {
      if (!chrome.tabs || !chrome.tabs.query) {
        resolve(undefined);
        return;
      }
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        void chrome.runtime.lastError;
        const activeTab = Array.isArray(tabs) && tabs[0];
        resolve(activeTab && typeof activeTab.id === 'number' ? activeTab.id : undefined);
      });
    } catch (_) {
      resolve(undefined);
    }
  });
}

function getSenderUrl(sender) {
  if (!sender) return '';
  if (typeof sender.url === 'string' && sender.url) return sender.url;
  if (sender.tab && typeof sender.tab.url === 'string' && sender.tab.url) return sender.tab.url;
  return '';
}

function isLauncherSender(sender) {
  if (!sender || !sender.tab || typeof sender.tab.id !== 'number') return false;
  const launcherBase = chrome.runtime.getURL('launcher/launch.html');
  const senderUrl = getSenderUrl(sender);
  if (!senderUrl) return false;
  return (
    senderUrl === launcherBase ||
    senderUrl.startsWith(launcherBase + '?') ||
    senderUrl.startsWith(launcherBase + '#')
  );
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) {
    return false;
  }

  if (message.type === 'QLDOCK_CLOSE_LAUNCHER') {
    if (!isLauncherSender(sender)) {
      sendResponse({ ok: false, error: '仅允许中转页请求关闭自身' });
      return false;
    }
    const launcherTabId = sender.tab.id;
    const openerTabId = typeof message.openerTabId === 'number' ? message.openerTabId : undefined;
    closeLauncherTab(launcherTabId, openerTabId).then((res) => sendResponse(res));
    return true;
  }

  if (message.type !== 'QLDOCK_OPEN_LINK') {
    return false;
  }

  const check = globalThis.QLDock.protocol.validateUrl(message.url);
  if (!check.valid) {
    sendResponse({ ok: false, error: check.reason });
    return false;
  }

  resolveOpenerTabId(sender)
    .then((openerTabId) => {
      if (check.kind === 'web') {
        return createTab(check.url, openerTabId).then(() => ({ ok: true, kind: 'web' }));
      }
      // 自定义 URL 协议：经由扩展同源中转页拉起，并透传 openerTabId 与是否已授权，实现自动关闭切回原网页
      return isSchemeKnown(check.scheme).then((known) => {
        const qs = new URLSearchParams();
        qs.set('url', check.url);
        qs.set('name', typeof message.name === 'string' ? message.name : '');
        if (openerTabId !== undefined) {
          qs.set('openerTabId', String(openerTabId));
        }
        if (known) {
          qs.set('known', '1');
        }
        const launchUrl = chrome.runtime.getURL('launcher/launch.html') + '?' + qs.toString();
        return createTab(launchUrl, openerTabId).then(() => ({ ok: true, kind: 'custom' }));
      });
    })
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: err.message }));

  return true;
});

function getPermissionsApi() {
  if (typeof browser !== 'undefined' && browser && browser.permissions) {
    return { api: browser.permissions, isPromiseApi: true };
  }
  if (typeof chrome !== 'undefined' && chrome && chrome.permissions) {
    return { api: chrome.permissions, isPromiseApi: false };
  }
  return null;
}

function hasHostPermissions() {
  const perms = getPermissionsApi();
  if (!perms || typeof perms.api.contains !== 'function') {
    return Promise.resolve(true);
  }
  const query = { origins: HOST_PERMISSION_ORIGINS };
  if (perms.isPromiseApi) {
    try {
      return Promise.resolve(perms.api.contains(query))
        .then((granted) => Boolean(granted))
        .catch(() => true);
    } catch (_) {
      return Promise.resolve(true);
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
        if (chrome.runtime && chrome.runtime.lastError) {
          finish(true);
        } else {
          finish(granted);
        }
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(finish, () => finish(true));
      }
    } catch (_) {
      finish(true);
    }
  });
}

function callActionMethod(actionApi, methodName, payload) {
  if (!actionApi || typeof actionApi[methodName] !== 'function') return;
  try {
    const res = actionApi[methodName](payload);
    if (res && typeof res.catch === 'function') {
      res.catch(() => {});
    }
  } catch (_) {
    // 忽略部分浏览器或测试环境中不支持的徽标方法
  }
}

function setPermissionBadge(missing) {
  const actionApi =
    (typeof chrome !== 'undefined' && chrome && chrome.action) ||
    (typeof browser !== 'undefined' && browser && browser.action);
  if (!actionApi || typeof actionApi.setBadgeText !== 'function') return;

  callActionMethod(actionApi, 'setBadgeText', {
    text: missing ? PERMISSION_BADGE_TEXT : ''
  });
  if (missing) {
    callActionMethod(actionApi, 'setBadgeBackgroundColor', {
      color: PERMISSION_BADGE_BG
    });
    callActionMethod(actionApi, 'setBadgeTextColor', {
      color: PERMISSION_BADGE_TEXT_COLOR
    });
  }
}

function syncHostPermissionBadge() {
  return hasHostPermissions().then((granted) => {
    setPermissionBadge(!granted);
    return granted;
  });
}

function openOnboardingTab() {
  if (!chrome.runtime || typeof chrome.runtime.getURL !== 'function') {
    return Promise.resolve();
  }
  const onboardingUrl = chrome.runtime.getURL(ONBOARDING_PAGE_PATH);
  return createTab(onboardingUrl).catch(() => {});
}

function injectDockIntoTab(tabId) {
  const scriptingApi =
    (typeof browser !== 'undefined' && browser && browser.scripting) ||
    (typeof chrome !== 'undefined' && chrome && chrome.scripting);
  if (!scriptingApi || typeof scriptingApi.executeScript !== 'function') {
    return Promise.resolve();
  }
  const injection = {
    target: { tabId },
    files: DOCK_CONTENT_SCRIPTS
  };
  if (typeof browser !== 'undefined' && browser && browser.scripting === scriptingApi) {
    try {
      return Promise.resolve(scriptingApi.executeScript(injection)).catch(() => {});
    } catch (_) {
      return Promise.resolve();
    }
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      const maybePromise = scriptingApi.executeScript(injection, () => {
        void (chrome.runtime && chrome.runtime.lastError);
        finish();
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(finish, finish);
      }
    } catch (_) {
      finish();
    }
  });
}

function injectDockIntoOpenTabs() {
  if (!chrome.tabs || typeof chrome.tabs.query !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      chrome.tabs.query({ url: HOST_PERMISSION_ORIGINS }, (tabs) => {
        void (chrome.runtime && chrome.runtime.lastError);
        const list = Array.isArray(tabs) ? tabs : [];
        const tasks = [];
        for (const tab of list) {
          if (!tab || typeof tab.id !== 'number' || tab.id < 0) continue;
          if (typeof tab.url === 'string' && !/^https?:\/\//i.test(tab.url)) continue;
          tasks.push(injectDockIntoTab(tab.id));
        }
        Promise.all(tasks).then(() => resolve());
      });
    } catch (_) {
      resolve();
    }
  });
}

if (chrome.runtime && chrome.runtime.onInstalled && typeof chrome.runtime.onInstalled.addListener === 'function') {
  chrome.runtime.onInstalled.addListener((details) => {
    syncHostPermissionBadge().then((granted) => {
      if (!granted && details && details.reason === 'install') {
        openOnboardingTab();
      }
    });
  });
}

if (chrome.runtime && chrome.runtime.onStartup && typeof chrome.runtime.onStartup.addListener === 'function') {
  chrome.runtime.onStartup.addListener(() => {
    syncHostPermissionBadge();
  });
}

const permissionsInfo = getPermissionsApi();
if (permissionsInfo && permissionsInfo.api) {
  if (permissionsInfo.api.onAdded && typeof permissionsInfo.api.onAdded.addListener === 'function') {
    permissionsInfo.api.onAdded.addListener(() => {
      hasHostPermissions().then((granted) => {
        setPermissionBadge(!granted);
        if (granted) {
          injectDockIntoOpenTabs();
        }
      });
    });
  }
  if (permissionsInfo.api.onRemoved && typeof permissionsInfo.api.onRemoved.addListener === 'function') {
    permissionsInfo.api.onRemoved.addListener(() => {
      syncHostPermissionBadge();
    });
  }
}

syncHostPermissionBadge();

