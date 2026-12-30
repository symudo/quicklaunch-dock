(function (global) {
  'use strict';

  const STORAGE_KEY_ITEMS = 'qldock_items_v1';
  const STORAGE_KEY_SETTINGS = 'qldock_settings_v1';
  const STORAGE_KEY_KNOWN_SCHEMES = 'qldock_known_schemes_v1';
  const STORE_MUTATE_MSG_TYPE = 'QLDOCK_STORE_MUTATE';

  const DEFAULT_SETTINGS = {
    side: 'right',        // 'right' | 'left'
    topPercent: 42,       // 8 ~ 88
    hoverOpen: true,      // true: 悬停滑出; false: 仅点击滑出
    layout: 'grid',       // 'grid' | 'list'
    theme: 'auto',        // 'auto' | 'light' | 'dark'
    launchMode: 'direct', // 'direct': 原页静默直连（不开新页）; 'relay': 同源中转（自动返回原页）
    hiddenHosts: []       // 在指定域名隐藏网页边缘拉手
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

  function getProtocolHelper() {
    if (global.QLDock && global.QLDock.protocol) {
      return global.QLDock.protocol;
    }
    if (typeof require === 'function') {
      return require('./protocol.js');
    }
    throw new Error('QLDock.protocol not loaded');
  }

  function createId() {
    return 'ql_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const protocol = getProtocolHelper();
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const urlCheck = protocol.validateUrl(raw.url);
    if (!name || !urlCheck.valid) return null;

    let iconType = raw.iconType;
    let iconValue = typeof raw.iconValue === 'string' ? raw.iconValue.trim() : '';

    if (iconType === 'emoji') {
      if (!iconValue) {
        iconType = 'auto';
      } else {
        iconValue = protocol.takeGraphemes(iconValue, 2);
      }
    } else if (iconType === 'image') {
      if (!protocol.validateImageUrl(iconValue)) {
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

  function isHostHidden(settings, hostname) {
    const clean = normalizeHost(hostname);
    if (!clean || !settings || !Array.isArray(settings.hiddenHosts)) return false;
    return settings.hiddenHosts.includes(clean);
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
        if (!global.chrome || !global.chrome.storage || !global.chrome.storage.local) {
          resolve({});
          return;
        }
        global.chrome.storage.local.get(keys, (result) => {
          const err = global.chrome.runtime && global.chrome.runtime.lastError;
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
        if (!global.chrome || !global.chrome.storage || !global.chrome.storage.local) {
          resolve();
          return;
        }
        global.chrome.storage.local.set(payload, () => {
          const err = global.chrome.runtime && global.chrome.runtime.lastError;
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

  function normalizeItemsList(raw) {
    const rawItems = Array.isArray(raw) ? raw : [];
    return rawItems.map(normalizeItem).filter(Boolean);
  }

  async function loadItems() {
    const data = await storageGet([STORAGE_KEY_ITEMS]);
    return normalizeItemsList(data[STORAGE_KEY_ITEMS]);
  }

  async function loadSettings() {
    const data = await storageGet([STORAGE_KEY_SETTINGS]);
    return normalizeSettings(data[STORAGE_KEY_SETTINGS]);
  }

  async function loadAll() {
    const data = await storageGet([STORAGE_KEY_ITEMS, STORAGE_KEY_SETTINGS]);
    const items = normalizeItemsList(data[STORAGE_KEY_ITEMS]);
    const settings = normalizeSettings(data[STORAGE_KEY_SETTINGS]);
    return { items, settings };
  }

  let writeQueue = Promise.resolve();

  function enqueueWrite(task) {
    const run = writeQueue.then(task, task);
    writeQueue = run.catch(() => {});
    return run;
  }

  function canSendRuntimeMessage() {
    return Boolean(
      global.chrome &&
      global.chrome.runtime &&
      typeof global.chrome.runtime.sendMessage === 'function'
    );
  }

  function sendStoreMutation(op, args, localFallback) {
    if (!canSendRuntimeMessage()) {
      return localFallback();
    }
    return new Promise((resolve, reject) => {
      try {
        global.chrome.runtime.sendMessage(
          {
            type: STORE_MUTATE_MSG_TYPE,
            op,
            args
          },
          (resp) => {
            const err = global.chrome.runtime && global.chrome.runtime.lastError;
            if (err) {
              reject(formatRuntimeError(err));
              return;
            }
            if (resp === undefined) {
              // Standalone unit test mock without background.js listener registered
              Promise.resolve().then(localFallback).then(resolve, reject);
              return;
            }
            if (resp && resp.ok) {
              resolve(resp.result);
            } else {
              reject(formatRuntimeError(new Error((resp && resp.error) || '操作失败')));
            }
          }
        );
      } catch (e) {
        reject(formatRuntimeError(e));
      }
    });
  }

  async function writeItemsUnlocked(items) {
    const clean = normalizeItemsList(items);
    await storageSet({ [STORAGE_KEY_ITEMS]: clean });
    return clean;
  }

  async function getKnownSchemes() {
    const data = await storageGet([STORAGE_KEY_KNOWN_SCHEMES]);
    const map = data[STORAGE_KEY_KNOWN_SCHEMES];
    return map && typeof map === 'object' ? Object.assign({}, map) : {};
  }

  function buildExportPayload(items, settings) {
    return {
      app: 'QuickLaunch Dock',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: normalizeSettings(settings),
      items: (Array.isArray(items) ? items : []).map(normalizeItem).filter(Boolean)
    };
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

  const LOCAL_MUTATORS = {
    async saveItems(items) {
      return writeItemsUnlocked(items);
    },

    async saveSettings(partial) {
      const current = await loadSettings();
      const next = normalizeSettings(Object.assign({}, current, partial));
      await storageSet({ [STORAGE_KEY_SETTINGS]: next });
      return next;
    },

    async addItem(rawItem) {
      const item = normalizeItem(Object.assign({}, rawItem, { id: createId() }));
      if (!item) {
        throw new Error('名称或链接格式无效');
      }
      const items = await loadItems();
      const next = items.concat([item]);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return { item, items: next };
    },

    async addItemsBatch(rawItems) {
      const normalized = (Array.isArray(rawItems) ? rawItems : [])
        .map((r) => normalizeItem(Object.assign({}, r, { id: createId() })))
        .filter(Boolean);
      const items = await loadItems();
      if (normalized.length === 0) {
        return { added: [], items };
      }
      const next = items.concat(normalized);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return { added: normalized, items: next };
    },

    async updateItem(id, patch) {
      const items = await loadItems();
      const idx = items.findIndex((x) => x.id === id);
      if (idx === -1) throw new Error('未找到对应的快捷方式');
      const updated = normalizeItem(Object.assign({}, items[idx], patch, { id }));
      if (!updated) throw new Error('名称或链接格式无效');
      const next = items.slice();
      next[idx] = updated;
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return { item: updated, items: next };
    },

    async removeItem(id) {
      const items = await loadItems();
      const next = items.filter((x) => x.id !== id);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return next;
    },

    async moveItem(id, direction) {
      const items = await loadItems();
      const idx = items.findIndex((x) => x.id === id);
      if (idx === -1) return items;
      const targetIdx = idx + (direction < 0 ? -1 : 1);
      if (targetIdx < 0 || targetIdx >= items.length) return items;
      const next = items.slice();
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return next;
    },

    async reorderItems(fromId, toId) {
      if (!fromId || !toId || fromId === toId) {
        return loadItems();
      }
      const items = await loadItems();
      const fromIdx = items.findIndex((x) => x.id === fromId);
      const toIdx = items.findIndex((x) => x.id === toId);
      if (fromIdx === -1 || toIdx === -1) return items;
      const next = items.slice();
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return next;
    },

    async toggleHiddenHost(hostname, forceHidden) {
      const clean = normalizeHost(hostname);
      const current = await loadSettings();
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
      const items = await loadItems();
      const existingUrls = new Set(items.map((x) => x.url.toLowerCase()));
      const toAdd = SAMPLE_ITEMS
        .filter((s) => !existingUrls.has(s.url.toLowerCase()))
        .map((s) => normalizeItem(Object.assign({}, s, { id: createId() })))
        .filter(Boolean);
      const next = items.concat(toAdd);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return next;
    },

    async importFromJson(jsonText) {
      const { items, settings } = parseImportPayload(jsonText);
      const payload = { [STORAGE_KEY_ITEMS]: items };
      if (settings) {
        payload[STORAGE_KEY_SETTINGS] = settings;
      }
      await storageSet(payload);
      const finalSettings = settings || (await loadSettings());
      return { items, settings: finalSettings };
    }
  };

  function executeLocalMutation(op, args) {
    if (typeof op !== 'string' || !Object.prototype.hasOwnProperty.call(LOCAL_MUTATORS, op)) {
      return Promise.reject(new Error('不支持的存储操作'));
    }
    const mutator = LOCAL_MUTATORS[op];
    return enqueueWrite(() => mutator.apply(null, Array.isArray(args) ? args : []));
  }

  function mutateStore(op, args) {
    return sendStoreMutation(op, args, () => executeLocalMutation(op, args));
  }

  function saveItems(items) {
    return mutateStore('saveItems', [items]);
  }

  function saveSettings(partial) {
    return mutateStore('saveSettings', [partial]);
  }

  function addItem(rawItem) {
    return mutateStore('addItem', [rawItem]);
  }

  function addItemsBatch(rawItems) {
    return mutateStore('addItemsBatch', [rawItems]);
  }

  function updateItem(id, patch) {
    return mutateStore('updateItem', [id, patch]);
  }

  function removeItem(id) {
    return mutateStore('removeItem', [id]);
  }

  function moveItem(id, direction) {
    return mutateStore('moveItem', [id, direction]);
  }

  function reorderItems(fromId, toId) {
    return mutateStore('reorderItems', [fromId, toId]);
  }

  function toggleHiddenHost(hostname, forceHidden) {
    return mutateStore('toggleHiddenHost', [hostname, forceHidden]);
  }

  function markSchemeKnown(scheme) {
    return mutateStore('markSchemeKnown', [scheme]);
  }

  function clearKnownSchemes() {
    return mutateStore('clearKnownSchemes', []);
  }

  function addSampleItems() {
    return mutateStore('addSampleItems', []);
  }

  function importFromJson(jsonText) {
    return mutateStore('importFromJson', [jsonText]);
  }

  function onChange(callback) {
    if (!global.chrome || !global.chrome.storage || !global.chrome.storage.onChanged) {
      return () => {};
    }
    let active = true;
    const listener = (changes, areaName) => {
      if (!active || areaName !== 'local' || !changes) return;
      const hasItems = Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_ITEMS);
      const hasSettings = Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_SETTINGS);
      if (!hasItems && !hasSettings) return;
      const delta = {};
      if (hasItems) {
        delta.items = normalizeItemsList(changes[STORAGE_KEY_ITEMS] && changes[STORAGE_KEY_ITEMS].newValue);
      }
      if (hasSettings) {
        delta.settings = normalizeSettings(changes[STORAGE_KEY_SETTINGS] && changes[STORAGE_KEY_SETTINGS].newValue);
      }
      try {
        const result = callback(delta);
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      } catch (_) {}
    };
    global.chrome.storage.onChanged.addListener(listener);
    return () => {
      active = false;
      global.chrome.storage.onChanged.removeListener(listener);
    };
  }

  function onSettingsChange(callback) {
    if (!global.chrome || !global.chrome.storage || !global.chrome.storage.onChanged) {
      return () => {};
    }
    let active = true;
    const listener = (changes, areaName) => {
      if (!active || areaName !== 'local' || !changes) return;
      if (Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_SETTINGS)) {
        const nextSettings = normalizeSettings(
          changes[STORAGE_KEY_SETTINGS] && changes[STORAGE_KEY_SETTINGS].newValue
        );
        try {
          const result = callback(nextSettings);
          if (result && typeof result.catch === 'function') {
            result.catch(() => {});
          }
        } catch (_) {}
      }
    };
    global.chrome.storage.onChanged.addListener(listener);
    return () => {
      active = false;
      global.chrome.storage.onChanged.removeListener(listener);
    };
  }

  function openLink(item) {
    return new Promise((resolve, reject) => {
      try {
        if (!global.chrome || !global.chrome.runtime || !global.chrome.runtime.sendMessage) {
          reject(new Error('扩展通信不可用，请刷新当前网页后重试'));
          return;
        }
        global.chrome.runtime.sendMessage(
          {
            type: 'QLDOCK_OPEN_LINK',
            url: item.url,
            name: item.name
          },
          (resp) => {
            const err = global.chrome.runtime && global.chrome.runtime.lastError;
            if (err) {
              reject(formatRuntimeError(err));
              return;
            }
            if (resp && resp.ok) {
              resolve(resp);
            } else {
              reject(new Error((resp && resp.error) || '打开链接失败'));
            }
          }
        );
      } catch (e) {
        reject(formatRuntimeError(e));
      }
    });
  }

  const api = {
    STORAGE_KEY_ITEMS,
    STORAGE_KEY_SETTINGS,
    STORAGE_KEY_KNOWN_SCHEMES,
    STORE_MUTATE_MSG_TYPE,
    DEFAULT_SETTINGS,
    SAMPLE_ITEMS,
    normalizeItem,
    normalizeSettings,
    isHostHidden,
    formatRuntimeError,
    executeLocalMutation,
    loadItems,
    loadSettings,
    loadAll,
    saveItems,
    saveSettings,
    toggleHiddenHost,
    getKnownSchemes,
    markSchemeKnown,
    clearKnownSchemes,
    addItem,
    addItemsBatch,
    updateItem,
    removeItem,
    moveItem,
    reorderItems,
    addSampleItems,
    buildExportPayload,
    parseImportPayload,
    importFromJson,
    onChange,
    onSettingsChange,
    openLink
  };

  global.QLDock = global.QLDock || {};
  global.QLDock.store = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(globalThis);
