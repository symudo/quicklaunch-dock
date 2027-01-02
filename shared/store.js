(function (global) {
  'use strict';

  const STORAGE_KEY_ITEMS = 'qldock_items_v1';
  const STORAGE_KEY_SETTINGS = 'qldock_settings_v1';
  const STORAGE_KEY_KNOWN_SCHEMES = 'qldock_known_schemes_v1';
  const STORAGE_KEY_FAVICON_GRANTED = 'qldock_favicon_granted_v1';
  const STORAGE_KEY_USAGE = 'qldock_usage_v1';

  /** @type {QLDockSettings} */
  const DEFAULT_SETTINGS = {
    side: 'right',        // 'right' | 'left'
    topPercent: 42,       // 8 ~ 88
    hoverOpen: true,      // true: 悬停滑出; false: 仅点击滑出
    layout: 'grid',       // 'grid' | 'list'
    theme: 'auto',        // 'auto' | 'light' | 'dark'
    launchMode: 'direct', // 'direct': 原页静默直连（不开新页）; 'relay': 同源中转（自动返回原页）
    autoFavicon: false,   // true: 自动显示网页图标（需已授予 Chromium 可选 favicon 权限）
    hiddenHosts: []       // 在指定域名隐藏网页边缘拉手
  };

  /** @type {QLDockItemInput[]} */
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

  /**
   * @param {unknown} raw
   * @returns {QLDockItem | null}
   */
  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const src = /** @type {Record<string, any>} */ (raw);
    const protocol = getProtocolHelper();
    const name = typeof src.name === 'string' ? src.name.trim() : '';
    const urlCheck = protocol.validateUrl(src.url);
    if (!name || !urlCheck.valid) return null;

    let iconType = src.iconType;
    let iconValue = typeof src.iconValue === 'string' ? src.iconValue.trim() : '';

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
      id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : createId(),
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

  /**
   * @param {unknown} raw
   * @returns {QLDockSettings}
   */
  function normalizeSettings(raw) {
    const src = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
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
      autoFavicon: typeof src.autoFavicon === 'boolean' ? src.autoFavicon : DEFAULT_SETTINGS.autoFavicon,
      hiddenHosts
    };
  }

  /**
   * @param {QLDockSettings | null | undefined} settings
   * @param {string} hostname
   * @returns {boolean}
   */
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

  function parseUsageTimestamp(raw) {
    if (raw instanceof Date) {
      const ms = raw.getTime();
      return Number.isFinite(ms) ? ms : NaN;
    }
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? raw : NaN;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const ms = Date.parse(raw);
      return Number.isFinite(ms) ? ms : NaN;
    }
    return NaN;
  }

  /**
   * @param {unknown} raw
   * @returns {Record<string, QLDockUsageRecord>}
   */
  function normalizeUsageMap(raw) {
    /** @type {Record<string, QLDockUsageRecord>} */
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return out;
    }
    for (const key of Object.keys(raw)) {
      const id = typeof key === 'string' ? key.trim() : '';
      if (!id) continue;
      const entry = raw[key];
      if (!entry || typeof entry !== 'object') continue;
      const count = Math.floor(Number(entry.count));
      if (!Number.isFinite(count) || count < 1) continue;
      const ts = parseUsageTimestamp(entry.lastUsedAt);
      if (!Number.isFinite(ts)) continue;
      out[id] = {
        count,
        lastUsedAt: new Date(ts).toISOString()
      };
    }
    return out;
  }

  async function loadItems() {
    const data = await storageGet([STORAGE_KEY_ITEMS]);
    return normalizeItemsList(data[STORAGE_KEY_ITEMS]);
  }

  async function loadSettings() {
    const data = await storageGet([STORAGE_KEY_SETTINGS]);
    return normalizeSettings(data[STORAGE_KEY_SETTINGS]);
  }

  async function loadUsage() {
    const data = await storageGet([STORAGE_KEY_USAGE]);
    return normalizeUsageMap(data[STORAGE_KEY_USAGE]);
  }

  async function loadAll() {
    const data = await storageGet([
      STORAGE_KEY_ITEMS,
      STORAGE_KEY_SETTINGS,
      STORAGE_KEY_FAVICON_GRANTED,
      STORAGE_KEY_USAGE
    ]);
    const items = normalizeItemsList(data[STORAGE_KEY_ITEMS]);
    const settings = normalizeSettings(data[STORAGE_KEY_SETTINGS]);
    const faviconGranted = Boolean(data[STORAGE_KEY_FAVICON_GRANTED]);
    const usage = normalizeUsageMap(data[STORAGE_KEY_USAGE]);
    return { items, settings, faviconGranted, usage };
  }

  async function getFaviconPermissionGranted() {
    const data = await storageGet([STORAGE_KEY_FAVICON_GRANTED]);
    return Boolean(data[STORAGE_KEY_FAVICON_GRANTED]);
  }

  function setFaviconPermissionGranted(granted) {
    return enqueueWrite(async () => {
      const next = Boolean(granted);
      await storageSet({ [STORAGE_KEY_FAVICON_GRANTED]: next });
      return next;
    });
  }

  /** @type {Promise<any>} */
  let writeQueue = Promise.resolve();

  /**
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  function enqueueWrite(task) {
    const run = writeQueue.then(task, task);
    writeQueue = run.catch(() => {});
    return run;
  }

  /**
   * @param {Partial<QLDockSettings>} partial
   * @returns {Promise<QLDockSettings>}
   */
  function saveSettings(partial) {
    return enqueueWrite(async () => {
      const current = await loadSettings();
      const next = normalizeSettings(Object.assign({}, current, partial));
      await storageSet({ [STORAGE_KEY_SETTINGS]: next });
      return next;
    });
  }

  /**
   * @param {QLDockItemInput} rawItem
   * @returns {Promise<{ item: QLDockItem, items: QLDockItem[] }>}
   */
  function addItem(rawItem) {
    return enqueueWrite(async () => {
      const item = normalizeItem(Object.assign({}, rawItem, { id: createId() }));
      if (!item) {
        throw new Error('名称或链接格式无效');
      }
      const items = await loadItems();
      const next = items.concat([item]);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return { item, items: next };
    });
  }

  /**
   * @param {QLDockItemInput[]} rawItems
   * @returns {Promise<{ added: QLDockItem[], items: QLDockItem[] }>}
   */
  function addItemsBatch(rawItems) {
    return enqueueWrite(async () => {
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
    });
  }

  /**
   * @param {string} id
   * @param {QLDockItemInput} patch
   * @returns {Promise<{ item: QLDockItem, items: QLDockItem[] }>}
   */
  function updateItem(id, patch) {
    return enqueueWrite(async () => {
      const items = await loadItems();
      const idx = items.findIndex((x) => x.id === id);
      if (idx === -1) throw new Error('未找到对应的快捷方式');
      const updated = normalizeItem(Object.assign({}, items[idx], patch, { id }));
      if (!updated) throw new Error('名称或链接格式无效');
      const next = items.slice();
      next[idx] = updated;
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return { item: updated, items: next };
    });
  }

  function removeItem(id) {
    return enqueueWrite(async () => {
      const data = await storageGet([STORAGE_KEY_ITEMS, STORAGE_KEY_USAGE]);
      const items = normalizeItemsList(data[STORAGE_KEY_ITEMS]);
      const next = items.filter((x) => x.id !== id);
      const payload = { [STORAGE_KEY_ITEMS]: next };
      const usage = normalizeUsageMap(data[STORAGE_KEY_USAGE]);
      if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(usage, id)) {
        delete usage[id];
        payload[STORAGE_KEY_USAGE] = usage;
      }
      await storageSet(payload);
      return next;
    });
  }

  /**
   * @param {string} id
   * @param {string | number | Date | null} [now]
   * @returns {Promise<Record<string, QLDockUsageRecord>>}
   */
  function recordUsage(id, now) {
    return enqueueWrite(async () => {
      const key = typeof id === 'string' ? id.trim() : '';
      const usage = await loadUsage();
      if (!key) return usage;
      const parsedNow = now !== undefined && now !== null ? parseUsageTimestamp(now) : Date.now();
      const ts = Number.isFinite(parsedNow) ? parsedNow : Date.now();
      const prev = Object.prototype.hasOwnProperty.call(usage, key) ? usage[key] : null;
      const nextCount = (prev ? prev.count : 0) + 1;
      usage[key] = {
        count: nextCount,
        lastUsedAt: new Date(ts).toISOString()
      };
      await storageSet({ [STORAGE_KEY_USAGE]: usage });
      return usage;
    });
  }

  function clearUsage() {
    return enqueueWrite(async () => {
      await storageSet({ [STORAGE_KEY_USAGE]: {} });
      return {};
    });
  }

  function moveItem(id, direction) {
    return enqueueWrite(async () => {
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
    });
  }

  function reorderItems(fromId, toId) {
    return enqueueWrite(async () => {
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
    });
  }

  function toggleHiddenHost(hostname, forceHidden) {
    return enqueueWrite(async () => {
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
    });
  }

  async function getKnownSchemes() {
    const data = await storageGet([STORAGE_KEY_KNOWN_SCHEMES]);
    const map = data[STORAGE_KEY_KNOWN_SCHEMES];
    return map && typeof map === 'object' ? Object.assign({}, map) : {};
  }

  function markSchemeKnown(scheme) {
    return enqueueWrite(async () => {
      const key = typeof scheme === 'string' ? scheme.trim().toLowerCase() : '';
      if (!key) return {};
      const map = await getKnownSchemes();
      map[key] = true;
      await storageSet({ [STORAGE_KEY_KNOWN_SCHEMES]: map });
      return map;
    });
  }

  function removeKnownScheme(scheme) {
    return enqueueWrite(async () => {
      const key = typeof scheme === 'string' ? scheme.trim().toLowerCase() : '';
      const map = await getKnownSchemes();
      if (!key || !Object.prototype.hasOwnProperty.call(map, key)) {
        return map;
      }
      delete map[key];
      await storageSet({ [STORAGE_KEY_KNOWN_SCHEMES]: map });
      return map;
    });
  }

  function clearKnownSchemes() {
    return enqueueWrite(async () => {
      await storageSet({ [STORAGE_KEY_KNOWN_SCHEMES]: {} });
      return {};
    });
  }

  function addSampleItems() {
    return enqueueWrite(async () => {
      const items = await loadItems();
      const existingUrls = new Set(items.map((x) => x.url.toLowerCase()));
      const toAdd = SAMPLE_ITEMS
        .filter((s) => !existingUrls.has(s.url.toLowerCase()))
        .map((s) => normalizeItem(Object.assign({}, s, { id: createId() })))
        .filter(Boolean);
      const next = items.concat(toAdd);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return next;
    });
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

  function importFromJson(jsonText) {
    return enqueueWrite(async () => {
      const { items, settings } = parseImportPayload(jsonText);
      const payload = {
        [STORAGE_KEY_ITEMS]: items,
        [STORAGE_KEY_USAGE]: {}
      };
      if (settings) {
        payload[STORAGE_KEY_SETTINGS] = settings;
      }
      await storageSet(payload);
      const finalSettings = settings || (await loadSettings());
      return { items, settings: finalSettings };
    });
  }

  function onChange(callback) {
    if (!global.chrome || !global.chrome.storage || !global.chrome.storage.onChanged) {
      return () => {};
    }
    const listener = (changes, areaName) => {
      if (areaName !== 'local' || !changes) return;
      const hasItems = Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_ITEMS);
      const hasSettings = Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_SETTINGS);
      const hasFaviconGranted = Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_FAVICON_GRANTED);
      const hasUsage = Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_USAGE);
      if (!hasItems && !hasSettings && !hasFaviconGranted && !hasUsage) return;
      const delta = {};
      if (hasItems) {
        delta.items = normalizeItemsList(changes[STORAGE_KEY_ITEMS] && changes[STORAGE_KEY_ITEMS].newValue);
      }
      if (hasSettings) {
        delta.settings = normalizeSettings(changes[STORAGE_KEY_SETTINGS] && changes[STORAGE_KEY_SETTINGS].newValue);
      }
      if (hasFaviconGranted) {
        delta.faviconGranted = Boolean(
          changes[STORAGE_KEY_FAVICON_GRANTED] && changes[STORAGE_KEY_FAVICON_GRANTED].newValue
        );
      }
      if (hasUsage) {
        delta.usage = normalizeUsageMap(changes[STORAGE_KEY_USAGE] && changes[STORAGE_KEY_USAGE].newValue);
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
      global.chrome.storage.onChanged.removeListener(listener);
    };
  }

  function onSettingsChange(callback) {
    if (!global.chrome || !global.chrome.storage || !global.chrome.storage.onChanged) {
      return () => {};
    }
    const listener = (changes, areaName) => {
      if (areaName !== 'local' || !changes) return;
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
      global.chrome.storage.onChanged.removeListener(listener);
    };
  }

  /**
   * @param {Pick<QLDockItem, 'name' | 'url'>} item
   * @returns {Promise<QLDockOpenLinkResponse>}
   */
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

  /** @type {QLDockStoreApi} */
  const api = {
    STORAGE_KEY_ITEMS,
    STORAGE_KEY_SETTINGS,
    STORAGE_KEY_KNOWN_SCHEMES,
    STORAGE_KEY_FAVICON_GRANTED,
    STORAGE_KEY_USAGE,
    DEFAULT_SETTINGS,
    SAMPLE_ITEMS,
    normalizeItem,
    normalizeSettings,
    normalizeUsageMap,
    isHostHidden,
    loadItems,
    loadSettings,
    loadUsage,
    loadAll,
    getFaviconPermissionGranted,
    setFaviconPermissionGranted,
    saveSettings,
    toggleHiddenHost,
    getKnownSchemes,
    markSchemeKnown,
    removeKnownScheme,
    clearKnownSchemes,
    addItem,
    addItemsBatch,
    updateItem,
    removeItem,
    recordUsage,
    clearUsage,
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
