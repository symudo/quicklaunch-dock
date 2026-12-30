'use strict';

const STORAGE_KEY_ITEMS = 'qldock_items_v1';
const STORAGE_KEY_SETTINGS = 'qldock_settings_v1';
const STORAGE_KEY_KNOWN_SCHEMES = 'qldock_known_schemes_v1';
const STORE_MUTATE_MSG_TYPE = 'QLDOCK_STORE_MUTATE';

const DEFAULT_SETTINGS = {
  side: 'right',
  topPercent: 42,
  hoverOpen: true,
  layout: 'grid',
  theme: 'auto',
  launchMode: 'direct',
  hiddenHosts: []
};

const SAMPLE_ITEMS = [
  {
    name: 'VS Code',
    url: 'vscode://',
    iconType: 'emoji',
    iconValue: '💻'
  },
  {
    name: 'Obsidian',
    url: 'obsidian://',
    iconType: 'emoji',
    iconValue: '📝'
  },
  {
    name: 'Steam',
    url: 'steam://open/main',
    iconType: 'emoji',
    iconValue: '🎮'
  }
];

const BLOCKED_SCHEMES = new Set([
  'javascript',
  'vbscript',
  'data',
  'blob',
  'about',
  'chrome',
  'edge',
  'file',
  'moz-extension',
  'chrome-extension'
]);

function classifyUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return { valid: false, error: '无效链接' };
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\u0000-\u001f]/.test(trimmed)) {
    return { valid: false, error: '链接包含非法字符' };
  }
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/s.exec(trimmed);
  if (!match || !match[2]) {
    return { valid: false, error: '链接缺少有效协议头' };
  }
  const scheme = match[1].toLowerCase();
  if (BLOCKED_SCHEMES.has(scheme)) {
    return { valid: false, error: `不允许打开 ${scheme}: 协议` };
  }
  if (scheme === 'http' || scheme === 'https') {
    try {
      const parsed = new URL(trimmed);
      if (!parsed.hostname) {
        return { valid: false, error: '网页链接缺少域名' };
      }
    } catch (_) {
      return { valid: false, error: '网页链接格式无效' };
    }
    return { valid: true, kind: 'web', url: trimmed, scheme };
  }
  return { valid: true, kind: 'custom', url: trimmed, scheme };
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
      chrome.storage.local.get([STORAGE_KEY_KNOWN_SCHEMES], (res) => {
        const map = res && res[STORAGE_KEY_KNOWN_SCHEMES];
        resolve(Boolean(map && map[scheme]));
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

    if (typeof openerTabId === 'number' && openerTabId >= 0 && openerTabId !== launcherTabId) {
      chrome.tabs.update(openerTabId, { active: true }, () => {
        void chrome.runtime.lastError;
        finishRemove();
      });
    } else {
      finishRemove();
    }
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

function takeGraphemes(text, count) {
  if (typeof text !== 'string' || !text) return '';
  const limit = Math.max(1, count || 1);
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const out = [];
    for (const part of seg.segment(text)) {
      out.push(part.segment);
      if (out.length >= limit) break;
    }
    return out.join('');
  }
  return Array.from(text).slice(0, limit).join('');
}

function validateImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/')) {
    return /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

function createId() {
  return 'ql_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const urlCheck = classifyUrl(raw.url);
  if (!name || !urlCheck.valid) return null;

  let iconType = raw.iconType;
  let iconValue = typeof raw.iconValue === 'string' ? raw.iconValue.trim() : '';

  if (iconType === 'emoji') {
    if (!iconValue) {
      iconType = 'auto';
    } else {
      iconValue = takeGraphemes(iconValue, 2);
    }
  } else if (iconType === 'image') {
    if (!validateImageUrl(iconValue)) {
      iconType = 'auto';
      iconValue = '';
    }
  } else {
    iconType = 'auto';
    iconValue = '';
  }

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : createId(),
    name: name.slice(0, 40),
    url: urlCheck.url,
    iconType,
    iconValue
  };
}

function normalizeHost(host) {
  if (typeof host !== 'string') return '';
  return host.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0];
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const topNum = Number(src.topPercent);
  const topPercent = Number.isFinite(topNum) ? Math.max(8, Math.min(88, Math.round(topNum))) : DEFAULT_SETTINGS.topPercent;
  const seenHosts = new Set();
  const hiddenHosts = [];
  if (Array.isArray(src.hiddenHosts)) {
    for (const h of src.hiddenHosts) {
      const clean = normalizeHost(h);
      if (clean && !seenHosts.has(clean) && hiddenHosts.length < 200) {
        seenHosts.add(clean);
        hiddenHosts.push(clean);
      }
    }
  }
  return {
    side: src.side === 'left' ? 'left' : 'right',
    topPercent,
    hoverOpen: typeof src.hoverOpen === 'boolean' ? src.hoverOpen : DEFAULT_SETTINGS.hoverOpen,
    layout: src.layout === 'list' ? 'list' : 'grid',
    theme: src.theme === 'light' || src.theme === 'dark' ? src.theme : 'auto',
    launchMode: src.launchMode === 'relay' ? 'relay' : 'direct',
    hiddenHosts
  };
}

function formatRuntimeError(err) {
  const msg = err && err.message ? String(err.message) : String(err || '');
  if (/Extension context invalidated/i.test(msg)) {
    return new Error('扩展已更新或重载，请刷新当前网页后再试');
  }
  if (/QUOTA_BYTES/i.test(msg)) {
    return new Error('本地存储空间已满，请精简上传的图片图标或清理无用项');
  }
  return err instanceof Error ? err : new Error(msg || '操作失败');
}

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    try {
      if (!chrome.storage || !chrome.storage.local) {
        resolve({});
        return;
      }
      chrome.storage.local.get(keys, (result) => {
        const err = chrome.runtime && chrome.runtime.lastError;
        if (err) {
          reject(formatRuntimeError(err));
        } else {
          resolve(result || {});
        }
      });
    } catch (e) {
      reject(formatRuntimeError(e));
    }
  });
}

function storageSet(payload) {
  return new Promise((resolve, reject) => {
    try {
      if (!chrome.storage || !chrome.storage.local) {
        resolve();
        return;
      }
      chrome.storage.local.set(payload, () => {
        const err = chrome.runtime && chrome.runtime.lastError;
        if (err) {
          reject(formatRuntimeError(err));
        } else {
          resolve();
        }
      });
    } catch (e) {
      reject(formatRuntimeError(e));
    }
  });
}

async function loadAll() {
  const data = await storageGet([STORAGE_KEY_ITEMS, STORAGE_KEY_SETTINGS]);
  const rawItems = Array.isArray(data[STORAGE_KEY_ITEMS]) ? data[STORAGE_KEY_ITEMS] : [];
  const items = rawItems.map(normalizeItem).filter(Boolean);
  const settings = normalizeSettings(data[STORAGE_KEY_SETTINGS]);
  return { items, settings };
}

async function getKnownSchemes() {
  const data = await storageGet([STORAGE_KEY_KNOWN_SCHEMES]);
  const map = data[STORAGE_KEY_KNOWN_SCHEMES];
  return map && typeof map === 'object' ? Object.assign({}, map) : {};
}

async function writeItemsUnlocked(items) {
  const clean = (Array.isArray(items) ? items : []).map(normalizeItem).filter(Boolean);
  await storageSet({ [STORAGE_KEY_ITEMS]: clean });
  return clean;
}

function parseImportPayload(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (_) {
    throw new Error('JSON 格式无效，无法解析');
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
    throw new Error('备份文件缺少 items 列表');
  }
  const seenIds = new Set();
  const items = parsed.items
    .map(normalizeItem)
    .filter(Boolean)
    .map((item) => {
      if (seenIds.has(item.id)) {
        item = Object.assign({}, item, { id: createId() });
      }
      seenIds.add(item.id);
      return item;
    });
  const settings = parsed.settings ? normalizeSettings(parsed.settings) : null;
  return { items, settings };
}

let storeWriteQueue = Promise.resolve();

function enqueueStoreWrite(task) {
  const run = storeWriteQueue.then(task, task);
  storeWriteQueue = run.catch(() => {});
  return run;
}

const STORE_MUTATORS = {
  async saveItems(items) {
    return writeItemsUnlocked(items);
  },

  async saveSettings(partial) {
    const current = (await loadAll()).settings;
    const next = normalizeSettings(Object.assign({}, current, partial));
    await storageSet({ [STORAGE_KEY_SETTINGS]: next });
    return next;
  },

  async addItem(rawItem) {
    const item = normalizeItem(Object.assign({}, rawItem, { id: createId() }));
    if (!item) {
      throw new Error('名称或链接格式无效');
    }
    const { items } = await loadAll();
    const next = items.concat([item]);
    await writeItemsUnlocked(next);
    return { item, items: next };
  },

  async addItemsBatch(rawItems) {
    const normalized = (Array.isArray(rawItems) ? rawItems : [])
      .map((r) => normalizeItem(Object.assign({}, r, { id: createId() })))
      .filter(Boolean);
    const { items } = await loadAll();
    if (normalized.length === 0) {
      return { added: [], items };
    }
    const next = items.concat(normalized);
    await writeItemsUnlocked(next);
    return { added: normalized, items: next };
  },

  async updateItem(id, patch) {
    const { items } = await loadAll();
    const idx = items.findIndex((x) => x.id === id);
    if (idx === -1) throw new Error('未找到对应的快捷方式');
    const updated = normalizeItem(Object.assign({}, items[idx], patch, { id }));
    if (!updated) throw new Error('名称或链接格式无效');
    const next = items.slice();
    next[idx] = updated;
    await writeItemsUnlocked(next);
    return { item: updated, items: next };
  },

  async removeItem(id) {
    const { items } = await loadAll();
    const next = items.filter((x) => x.id !== id);
    await writeItemsUnlocked(next);
    return next;
  },

  async moveItem(id, direction) {
    const { items } = await loadAll();
    const idx = items.findIndex((x) => x.id === id);
    if (idx === -1) return items;
    const targetIdx = idx + (direction < 0 ? -1 : 1);
    if (targetIdx < 0 || targetIdx >= items.length) return items;
    const next = items.slice();
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    await writeItemsUnlocked(next);
    return next;
  },

  async reorderItems(fromId, toId) {
    if (!fromId || !toId || fromId === toId) {
      return (await loadAll()).items;
    }
    const { items } = await loadAll();
    const fromIdx = items.findIndex((x) => x.id === fromId);
    const toIdx = items.findIndex((x) => x.id === toId);
    if (fromIdx === -1 || toIdx === -1) return items;
    const next = items.slice();
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    await writeItemsUnlocked(next);
    return next;
  },

  async toggleHiddenHost(hostname, forceHidden) {
    const clean = normalizeHost(hostname);
    const current = (await loadAll()).settings;
    if (!clean) return current;
    const set = new Set(current.hiddenHosts || []);
    const shouldHide = typeof forceHidden === 'boolean' ? forceHidden : !set.has(clean);
    if (shouldHide) {
      set.add(clean);
    } else {
      set.delete(clean);
    }
    const next = normalizeSettings(Object.assign({}, current, { hiddenHosts: Array.from(set) }));
    await storageSet({ [STORAGE_KEY_SETTINGS]: next });
    return next;
  },

  async markSchemeKnown(scheme) {
    const key = typeof scheme === 'string' ? scheme.trim().toLowerCase() : '';
    if (!key) return {};
    const map = await getKnownSchemes();
    map[key] = true;
    await storageSet({ [STORAGE_KEY_KNOWN_SCHEMES]: map });
    return map;
  },

  async clearKnownSchemes() {
    await storageSet({ [STORAGE_KEY_KNOWN_SCHEMES]: {} });
    return {};
  },

  async addSampleItems() {
    const { items } = await loadAll();
    const existingUrls = new Set(items.map((x) => x.url.toLowerCase()));
    const toAdd = SAMPLE_ITEMS
      .filter((s) => !existingUrls.has(s.url.toLowerCase()))
      .map((s) => normalizeItem(Object.assign({}, s, { id: createId() })))
      .filter(Boolean);
    const next = items.concat(toAdd);
    await writeItemsUnlocked(next);
    return next;
  },

  async importFromJson(jsonText) {
    const { items, settings } = parseImportPayload(jsonText);
    const payload = { [STORAGE_KEY_ITEMS]: items };
    if (settings) {
      payload[STORAGE_KEY_SETTINGS] = settings;
    }
    await storageSet(payload);
    return loadAll();
  }
};

function handleStoreMutation(op, args) {
  if (typeof op !== 'string' || !Object.prototype.hasOwnProperty.call(STORE_MUTATORS, op)) {
    return Promise.reject(new Error('不支持的存储操作'));
  }
  const mutator = STORE_MUTATORS[op];
  return enqueueStoreWrite(() => mutator.apply(null, Array.isArray(args) ? args : []));
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) {
    return false;
  }

  if (message.type === STORE_MUTATE_MSG_TYPE) {
    handleStoreMutation(message.op, message.args)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: formatRuntimeError(err).message }));
    return true;
  }

  if (message.type === 'QLDOCK_CLOSE_LAUNCHER') {
    const launcherTabId = sender && sender.tab ? sender.tab.id : undefined;
    const openerTabId = typeof message.openerTabId === 'number' ? message.openerTabId : undefined;
    closeLauncherTab(launcherTabId, openerTabId).then((res) => sendResponse(res));
    return true;
  }

  if (message.type !== 'QLDOCK_OPEN_LINK') {
    return false;
  }

  const check = classifyUrl(message.url);
  if (!check.valid) {
    sendResponse({ ok: false, error: check.error });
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
