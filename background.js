'use strict';

if (
  (!globalThis.QLDock || !globalThis.QLDock.protocol || !globalThis.QLDock.store) &&
  typeof importScripts === 'function'
) {
  importScripts('shared/protocol.js', 'shared/store.js');
}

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

function isContentScriptSender(sender) {
  if (!sender || !sender.tab) return false;
  return /^https?:\/\//i.test(getSenderUrl(sender));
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

function isSavedShortcutUrl(targetUrl) {
  return new Promise((resolve) => {
    try {
      if (!chrome.storage || !chrome.storage.local) {
        resolve(false);
        return;
      }
      const itemsKey = globalThis.QLDock.store.STORAGE_KEY_ITEMS;
      chrome.storage.local.get([itemsKey], (res) => {
        const err = chrome.runtime && chrome.runtime.lastError;
        if (err) {
          resolve(false);
          return;
        }
        const items = res && res[itemsKey];
        if (!Array.isArray(items)) {
          resolve(false);
          return;
        }
        resolve(
          items.some((item) => item && typeof item.url === 'string' && item.url.trim() === targetUrl)
        );
      });
    } catch (_) {
      resolve(false);
    }
  });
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

  const verifyAllowed = isContentScriptSender(sender)
    ? isSavedShortcutUrl(check.url)
    : Promise.resolve(true);

  verifyAllowed
    .then((allowed) => {
      if (!allowed) {
        return { ok: false, error: '链接未保存在快捷方式列表中' };
      }
      return resolveOpenerTabId(sender).then((openerTabId) => {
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
      });
    })
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: err.message }));

  return true;
});
