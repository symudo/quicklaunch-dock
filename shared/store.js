(function (global) {
  'use strict';

  const STORAGE_KEY_ITEMS = 'qldock_items_v1';
  const STORAGE_KEY_SETTINGS = 'qldock_settings_v1';
  const STORAGE_KEY_KNOWN_SCHEMES = 'qldock_known_schemes_v1';
  const MAX_GROUP_NAME_LENGTH = 24;
  const MAX_GROUPS = 50;
  const UNGROUPED_GROUP_KEY = '__ungrouped__';

  const DEFAULT_SETTINGS = {
    side: 'right',        // 'right' | 'left'
    topPercent: 42,       // 8 ~ 88
    hoverOpen: true,      // true: 悬停滑出; false: 仅点击滑出
    layout: 'grid',       // 'grid' | 'list'
    theme: 'auto',        // 'auto' | 'light' | 'dark'
    launchMode: 'direct', // 'direct': 原页静默直连（不开新页）; 'relay': 同源中转（自动返回原页）
    hiddenHosts: [],      // 在指定域名隐藏网页边缘拉手
    groups: [],           // 自定义分组名称有序列表
    activeGroup: ''       // 当前激活分组（'' 表示全部，'__ungrouped__' 表示未分组）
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

  function normalizeGroupName(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim().slice(0, MAX_GROUP_NAME_LENGTH).trim();
    if (!trimmed || trimmed === UNGROUPED_GROUP_KEY) return '';
    return trimmed;
  }

  function mergeGroups(existingGroups, candidateNames) {
    const seen = new Set();
    const out = [];
    const append = (raw) => {
      const clean = normalizeGroupName(raw);
      if (clean && !seen.has(clean) && out.length < MAX_GROUPS) {
        seen.add(clean);
        out.push(clean);
      }
    };
    if (Array.isArray(existingGroups)) {
      for (const g of existingGroups) append(g);
    }
    if (Array.isArray(candidateNames)) {
      for (const g of candidateNames) append(g);
    }
    return out;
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
      iconValue,
      group: normalizeGroupName(raw.group)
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
    const groups = mergeGroups(src.groups, []);
    let activeGroup = '';
    if (src.activeGroup === UNGROUPED_GROUP_KEY) {
      activeGroup = groups.length > 0 ? UNGROUPED_GROUP_KEY : '';
    } else {
      const cleanActive = normalizeGroupName(src.activeGroup);
      if (cleanActive && groups.includes(cleanActive)) {
        activeGroup = cleanActive;
      }
    }
    return {
      side: src.side === 'left' ? 'left' : 'right',
      topPercent,
      hoverOpen: typeof src.hoverOpen === 'boolean' ? src.hoverOpen : DEFAULT_SETTINGS.hoverOpen,
      layout: src.layout === 'list' ? 'list' : 'grid',
      theme: src.theme === 'light' || src.theme === 'dark' ? src.theme : 'auto',
      launchMode: src.launchMode === 'relay' ? 'relay' : 'direct',
      hiddenHosts,
      groups,
      activeGroup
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

  async function writeItemsUnlocked(items) {
    const clean = normalizeItemsList(items);
    await storageSet({ [STORAGE_KEY_ITEMS]: clean });
    return clean;
  }

  function saveItems(items) {
    return enqueueWrite(() => writeItemsUnlocked(items));
  }

  function saveSettings(partial) {
    return enqueueWrite(async () => {
      const current = await loadSettings();
      const next = normalizeSettings(Object.assign({}, current, partial));
      await storageSet({ [STORAGE_KEY_SETTINGS]: next });
      return next;
    });
  }

  function addItem(rawItem) {
    return enqueueWrite(async () => {
      const item = normalizeItem(Object.assign({}, rawItem, { id: createId() }));
      if (!item) {
        throw new Error('名称或链接格式无效');
      }
      if (!item.group) {
        const items = await loadItems();
        const next = items.concat([item]);
        await storageSet({ [STORAGE_KEY_ITEMS]: next });
        return { item, items: next };
      }
      const { items, settings } = await loadAll();
      const next = items.concat([item]);
      const nextGroups = mergeGroups(settings.groups, [item.group]);
      const groupsChanged = nextGroups.length !== settings.groups.length;
      const nextSettings = groupsChanged
        ? normalizeSettings(Object.assign({}, settings, { groups: nextGroups }))
        : settings;
      const payload = { [STORAGE_KEY_ITEMS]: next };
      if (groupsChanged) {
        payload[STORAGE_KEY_SETTINGS] = nextSettings;
      }
      await storageSet(payload);
      return { item, items: next, settings: nextSettings };
    });
  }

  function addItemsBatch(rawItems, options) {
    return enqueueWrite(async () => {
      const opts = options && typeof options === 'object' ? options : {};
      const normalized = (Array.isArray(rawItems) ? rawItems : [])
        .map((r) => normalizeItem(Object.assign({}, r, { id: createId() })))
        .filter(Boolean);
      const newGroupNames = normalized.map((x) => x.group).filter(Boolean);
      const requestedActive = typeof opts.activeGroup === 'string' ? normalizeGroupName(opts.activeGroup) : '';
      const needsSettings = newGroupNames.length > 0 || Boolean(requestedActive);
      if (!needsSettings) {
        const items = await loadItems();
        if (normalized.length === 0) {
          return { added: [], items };
        }
        const next = items.concat(normalized);
        await storageSet({ [STORAGE_KEY_ITEMS]: next });
        return { added: normalized, items: next };
      }
      const { items, settings } = await loadAll();
      if (normalized.length === 0) {
        return { added: [], items, settings };
      }
      const next = items.concat(normalized);
      const nextGroups = newGroupNames.length > 0 ? mergeGroups(settings.groups, newGroupNames) : settings.groups;
      const groupsChanged = nextGroups.length !== settings.groups.length;
      const activeChanged = Boolean(requestedActive && nextGroups.includes(requestedActive) && settings.activeGroup !== requestedActive);
      const settingsChanged = groupsChanged || activeChanged;
      const nextSettings = settingsChanged
        ? normalizeSettings(
            Object.assign({}, settings, {
              groups: nextGroups,
              activeGroup: activeChanged ? requestedActive : settings.activeGroup
            })
          )
        : settings;
      const payload = { [STORAGE_KEY_ITEMS]: next };
      if (settingsChanged) {
        payload[STORAGE_KEY_SETTINGS] = nextSettings;
      }
      await storageSet(payload);
      return { added: normalized, items: next, settings: nextSettings };
    });
  }

  function updateItem(id, patch) {
    return enqueueWrite(async () => {
      const requestedGroup =
        patch && typeof patch.group === 'string' ? normalizeGroupName(patch.group) : '';
      const loaded = requestedGroup ? await loadAll() : { items: await loadItems(), settings: null };
      const items = loaded.items;
      const settings = loaded.settings;
      const idx = items.findIndex((x) => x.id === id);
      if (idx === -1) throw new Error('未找到对应的快捷方式');
      const updated = normalizeItem(Object.assign({}, items[idx], patch, { id }));
      if (!updated) throw new Error('名称或链接格式无效');
      const next = items.slice();
      next[idx] = updated;
      if (!settings) {
        await storageSet({ [STORAGE_KEY_ITEMS]: next });
        return { item: updated, items: next };
      }
      const nextGroups = updated.group ? mergeGroups(settings.groups, [updated.group]) : settings.groups;
      const groupsChanged = nextGroups.length !== settings.groups.length;
      const nextSettings = groupsChanged
        ? normalizeSettings(Object.assign({}, settings, { groups: nextGroups }))
        : settings;
      const payload = { [STORAGE_KEY_ITEMS]: next };
      if (groupsChanged) {
        payload[STORAGE_KEY_SETTINGS] = nextSettings;
      }
      await storageSet(payload);
      return { item: updated, items: next, settings: nextSettings };
    });
  }

  function addGroup(name) {
    return enqueueWrite(async () => {
      const clean = normalizeGroupName(name);
      if (!clean) {
        throw new Error('分组名称不能为空');
      }
      const settings = await loadSettings();
      if (settings.groups.includes(clean)) {
        throw new Error('该分组名称已存在');
      }
      if (settings.groups.length >= MAX_GROUPS) {
        throw new Error(`最多支持创建 ${MAX_GROUPS} 个分组`);
      }
      const nextSettings = normalizeSettings(
        Object.assign({}, settings, { groups: settings.groups.concat([clean]) })
      );
      await storageSet({ [STORAGE_KEY_SETTINGS]: nextSettings });
      return nextSettings;
    });
  }

  function renameGroup(oldName, newName) {
    return enqueueWrite(async () => {
      const from = normalizeGroupName(oldName);
      const to = normalizeGroupName(newName);
      if (!from || !to) {
        throw new Error('分组名称不能为空');
      }
      const { items, settings } = await loadAll();
      const idx = settings.groups.indexOf(from);
      if (idx === -1) {
        throw new Error('未找到对应的分组');
      }
      if (from === to) {
        return { items, settings };
      }
      if (settings.groups.includes(to)) {
        throw new Error('目标分组名称已存在');
      }
      const nextGroups = settings.groups.slice();
      nextGroups[idx] = to;
      const nextActive = settings.activeGroup === from ? to : settings.activeGroup;
      const nextSettings = normalizeSettings(
        Object.assign({}, settings, { groups: nextGroups, activeGroup: nextActive })
      );
      const nextItems = items.map((item) =>
        item.group === from ? Object.assign({}, item, { group: to }) : item
      );
      await storageSet({
        [STORAGE_KEY_ITEMS]: nextItems,
        [STORAGE_KEY_SETTINGS]: nextSettings
      });
      return { items: nextItems, settings: nextSettings };
    });
  }

  function moveGroup(name, direction) {
    return enqueueWrite(async () => {
      const clean = normalizeGroupName(name);
      const settings = await loadSettings();
      const idx = settings.groups.indexOf(clean);
      if (idx === -1) return settings;
      const targetIdx = idx + (direction < 0 ? -1 : 1);
      if (targetIdx < 0 || targetIdx >= settings.groups.length) return settings;
      const nextGroups = settings.groups.slice();
      const [moved] = nextGroups.splice(idx, 1);
      nextGroups.splice(targetIdx, 0, moved);
      const nextSettings = normalizeSettings(Object.assign({}, settings, { groups: nextGroups }));
      await storageSet({ [STORAGE_KEY_SETTINGS]: nextSettings });
      return nextSettings;
    });
  }

  function deleteGroup(name) {
    return enqueueWrite(async () => {
      const clean = normalizeGroupName(name);
      const { items, settings } = await loadAll();
      if (!clean) {
        return { items, settings };
      }
      const nextGroups = settings.groups.filter((g) => g !== clean);
      const nextActive =
        settings.activeGroup === clean || (settings.activeGroup === UNGROUPED_GROUP_KEY && nextGroups.length === 0)
          ? ''
          : settings.activeGroup;
      const nextSettings = normalizeSettings(
        Object.assign({}, settings, { groups: nextGroups, activeGroup: nextActive })
      );
      const nextItems = items.map((item) =>
        item.group === clean ? Object.assign({}, item, { group: '' }) : item
      );
      await storageSet({
        [STORAGE_KEY_ITEMS]: nextItems,
        [STORAGE_KEY_SETTINGS]: nextSettings
      });
      return { items: nextItems, settings: nextSettings };
    });
  }

  function removeItem(id) {
    return enqueueWrite(async () => {
      const items = await loadItems();
      const next = items.filter((x) => x.id !== id);
      await storageSet({ [STORAGE_KEY_ITEMS]: next });
      return next;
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
    const itemGroups = items.map((x) => x.group).filter(Boolean);
    let settings = null;
    if (parsed.settings && typeof parsed.settings === 'object') {
      const mergedGroups = mergeGroups(parsed.settings.groups, itemGroups);
      settings = normalizeSettings(Object.assign({}, parsed.settings, { groups: mergedGroups }));
    }
    return { items, settings };
  }

  function importFromJson(jsonText) {
    return enqueueWrite(async () => {
      const { items, settings } = parseImportPayload(jsonText);
      const payload = { [STORAGE_KEY_ITEMS]: items };
      if (settings) {
        payload[STORAGE_KEY_SETTINGS] = settings;
      } else {
        const itemGroups = items.map((x) => x.group).filter(Boolean);
        if (itemGroups.length > 0) {
          const current = await loadSettings();
          const mergedGroups = mergeGroups(current.groups, itemGroups);
          if (mergedGroups.length !== current.groups.length) {
            payload[STORAGE_KEY_SETTINGS] = normalizeSettings(
              Object.assign({}, current, { groups: mergedGroups })
            );
          }
        }
      }
      await storageSet(payload);
      const finalSettings = payload[STORAGE_KEY_SETTINGS] || (await loadSettings());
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
    MAX_GROUP_NAME_LENGTH,
    MAX_GROUPS,
    UNGROUPED_GROUP_KEY,
    DEFAULT_SETTINGS,
    SAMPLE_ITEMS,
    normalizeGroupName,
    normalizeItem,
    normalizeSettings,
    isHostHidden,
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
    addGroup,
    renameGroup,
    moveGroup,
    deleteGroup,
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
