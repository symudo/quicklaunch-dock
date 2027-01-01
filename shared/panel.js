(function (global) {
  'use strict';

  const QUICK_EMOJIS = ['💻', '📝', '🎮', '💬', '🎵', '📂', '⚡', '🔧', '🌐', '📧'];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function resizeImageToDataUrl(file, maxSize) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('请选择有效的图片文件'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('无法解析该图片'));
        img.onload = () => {
          const size = maxSize || 64;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          const minDim = Math.min(img.width, img.height);
          const sx = (img.width - minDim) / 2;
          const sy = (img.height - minDim) / 2;
          ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
          resolve(canvas.toDataURL('image/png'));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function getFaviconManifestCapability(rt) {
    if (!rt || typeof rt.getURL !== 'function' || typeof rt.getManifest !== 'function') {
      return { required: false, optional: false };
    }
    try {
      const manifest = rt.getManifest();
      if (!manifest) {
        return { required: false, optional: false };
      }
      const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
      const optPerms = Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions : [];
      return {
        required: perms.includes('favicon'),
        optional: optPerms.includes('favicon')
      };
    } catch (_) {
      return { required: false, optional: false };
    }
  }

  function supportsOptionalFaviconSetting(runtime, permissionsApi) {
    const rt =
      runtime !== undefined
        ? runtime
        : (global.chrome && global.chrome.runtime) || (global.browser && global.browser.runtime) || null;
    const perms =
      permissionsApi !== undefined
        ? permissionsApi
        : (global.chrome && global.chrome.permissions) || null;
    if (!getFaviconManifestCapability(rt).optional) {
      return false;
    }
    return Boolean(
      perms &&
        typeof perms.contains === 'function' &&
        typeof perms.request === 'function'
    );
  }

  function getBookmarkManifestCapability(rt) {
    if (!rt || typeof rt.getManifest !== 'function') {
      return { required: false, optional: false };
    }
    try {
      const manifest = rt.getManifest();
      if (!manifest) {
        return { required: false, optional: false };
      }
      const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
      const optPerms = Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions : [];
      return {
        required: perms.includes('bookmarks'),
        optional: optPerms.includes('bookmarks')
      };
    } catch (_) {
      return { required: false, optional: false };
    }
  }

  function supportsBookmarkImport(runtime) {
    const rt =
      runtime !== undefined
        ? runtime
        : (global.chrome && global.chrome.runtime) || (global.browser && global.browser.runtime) || null;
    const cap = getBookmarkManifestCapability(rt);
    return Boolean(cap.required || cap.optional);
  }

  function resolveCurrentPageCapture(rawPage, protocol) {
    if (!rawPage || typeof rawPage !== 'object') return null;
    if (!protocol || typeof protocol.validateUrl !== 'function') return null;
    const check = protocol.validateUrl(rawPage.url);
    if (!check.valid || check.kind !== 'web') return null;
    let hostname = '';
    try {
      hostname = new URL(check.url).hostname || '';
    } catch (_) {
      return null;
    }
    const rawTitle = typeof rawPage.title === 'string' ? rawPage.title.trim() : '';
    const name = (rawTitle || hostname).slice(0, 40);
    if (!name) return null;
    return {
      name,
      url: check.url,
      hostname
    };
  }

  function flattenBookmarkTree(treeNodes, protocol) {
    const entries = [];
    const folderCounts = new Map();
    let skippedCount = 0;

    if (!Array.isArray(treeNodes) || !protocol || typeof protocol.validateUrl !== 'function') {
      return { entries, folders: [], skippedCount };
    }

    function walk(nodes, folderPath) {
      if (!Array.isArray(nodes)) return;
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        if (node.type === 'separator') continue;
        if (Array.isArray(node.children)) {
          const title = typeof node.title === 'string' ? node.title.trim() : '';
          const nextPath = title ? folderPath.concat([title]) : folderPath;
          walk(node.children, nextPath);
          continue;
        }
        if (typeof node.url !== 'string' || !node.url.trim()) continue;
        const captured = resolveCurrentPageCapture({ title: node.title, url: node.url }, protocol);
        if (!captured) {
          skippedCount += 1;
          continue;
        }
        const folder = folderPath.length > 0 ? folderPath.join(' / ') : '未分类';
        entries.push({
          name: captured.name,
          url: captured.url,
          folder
        });
        folderCounts.set(folder, (folderCounts.get(folder) || 0) + 1);
      }
    }

    walk(treeNodes, []);

    const folders = Array.from(folderCounts.entries()).map(([name, count]) => ({ name, count }));
    return { entries, folders, skippedCount };
  }

  function resolveAutoFaviconUrl(rawUrl, protocol, runtime, options) {
    if (!protocol || typeof protocol.validateUrl !== 'function') {
      return null;
    }
    const check = protocol.validateUrl(rawUrl);
    if (!check.valid || check.kind !== 'web') {
      return null;
    }
    const rt =
      runtime !== undefined
        ? runtime
        : (global.chrome && global.chrome.runtime) || (global.browser && global.browser.runtime) || null;
    const cap = getFaviconManifestCapability(rt);
    if (!cap.required && !cap.optional) {
      return null;
    }
    const opts = options && typeof options === 'object' ? options : {};
    if (opts.enabled === false) {
      return null;
    }
    if (!cap.required && !(opts.enabled === true && opts.granted === true)) {
      return null;
    }
    try {
      const favUrl = new URL(rt.getURL('_favicon/'));
      favUrl.searchParams.set('pageUrl', check.url);
      favUrl.searchParams.set('size', '64');
      return favUrl.toString();
    } catch (_) {
      return null;
    }
  }

  function applyLetterBadge(avatar, item, protocol) {
    avatar.classList.remove('is-image', 'is-favicon');
    avatar.textContent = '';
    const badge = protocol.getBadgeInfo(item.name, item.url);
    avatar.style.background = badge.gradient;
    avatar.textContent = badge.char;
  }

  function createAvatarNode(item, protocol, faviconOpts) {
    const avatar = el('span', 'ql-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    if (item.iconType === 'emoji' && item.iconValue) {
      avatar.classList.add('is-emoji');
      avatar.textContent = item.iconValue;
      return avatar;
    }
    if (item.iconType === 'image' && item.iconValue && protocol.validateImageUrl(item.iconValue)) {
      avatar.classList.add('is-image');
      const img = document.createElement('img');
      img.alt = '';
      img.onerror = () => {
        applyLetterBadge(avatar, item, protocol);
      };
      img.src = item.iconValue;
      avatar.appendChild(img);
      return avatar;
    }
    if (item.iconType === 'auto') {
      const faviconUrl = resolveAutoFaviconUrl(item.url, protocol, undefined, faviconOpts);
      if (faviconUrl) {
        avatar.classList.add('is-image', 'is-favicon');
        const img = document.createElement('img');
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.loading = 'lazy';
        img.decoding = 'async';
        const fallbackToBadge = () => {
          applyLetterBadge(avatar, item, protocol);
        };
        img.onerror = fallbackToBadge;
        img.onload = () => {
          if (img.naturalWidth === 0) {
            fallbackToBadge();
          }
        };
        img.src = faviconUrl;
        avatar.appendChild(img);
        return avatar;
      }
    }
    applyLetterBadge(avatar, item, protocol);
    return avatar;
  }

  const SEARCH_TIER_EXACT = 5000;
  const SEARCH_TIER_PREFIX = 4000;
  const SEARCH_TIER_BOUNDARY = 3000;
  const SEARCH_TIER_SUBSTRING = 2000;
  const SEARCH_TIER_SUBSEQUENCE = 1000;
  const SEARCH_URL_PENALTY = 500;
  const SEARCH_SEPARATOR_RE = /[\s\-_./\\:;,()[\]{}+&@#?=|~"'`!<>^*%$\u3000\u00b7\u2014\uff1a\uff08\uff09\u3010\u3011\u3001\uff0c\u3002]/;

  function isAsciiUpper(ch) {
    return ch >= 'A' && ch <= 'Z';
  }

  function isAsciiLower(ch) {
    return ch >= 'a' && ch <= 'z';
  }

  function isAsciiDigit(ch) {
    return ch >= '0' && ch <= '9';
  }

  function isAsciiLetter(ch) {
    return isAsciiUpper(ch) || isAsciiLower(ch);
  }

  function isSearchSeparator(ch) {
    return !ch || SEARCH_SEPARATOR_RE.test(ch);
  }

  function computeWordBoundaries(text) {
    const len = text.length;
    const boundaries = new Array(len);
    for (let i = 0; i < len; i++) {
      const ch = text[i];
      if (isSearchSeparator(ch)) {
        boundaries[i] = false;
        continue;
      }
      if (i === 0) {
        boundaries[i] = true;
        continue;
      }
      const prev = text[i - 1];
      const next = i + 1 < len ? text[i + 1] : '';
      if (isSearchSeparator(prev)) {
        boundaries[i] = true;
      } else if (isAsciiLower(prev) && isAsciiUpper(ch)) {
        boundaries[i] = true;
      } else if (isAsciiUpper(prev) && isAsciiUpper(ch) && isAsciiLower(next)) {
        boundaries[i] = true;
      } else if (!isAsciiDigit(prev) && isAsciiDigit(ch)) {
        boundaries[i] = true;
      } else if (isAsciiDigit(prev) && isAsciiLetter(ch)) {
        boundaries[i] = true;
      } else if (prev.charCodeAt(0) > 127 && (isAsciiLetter(ch) || isAsciiDigit(ch))) {
        boundaries[i] = true;
      } else {
        boundaries[i] = false;
      }
    }
    return boundaries;
  }

  function findBestSubsequence(lowerText, compactQuery, boundaries, requireBoundary) {
    const m = compactQuery.length;
    const n = lowerText.length;
    if (m === 0 || m > n) return null;

    let prevBest = new Array(n).fill(-1);
    const firstCh = compactQuery[0];
    for (let i = 0; i < n; i++) {
      if (lowerText[i] === firstCh && (!requireBoundary || boundaries[i])) {
        prevBest[i] = i;
      }
    }

    for (let k = 1; k < m; k++) {
      const ch = compactQuery[k];
      const curBest = new Array(n).fill(-1);
      let prefixBest = -1;
      for (let i = 0; i < n; i++) {
        if (lowerText[i] === ch) {
          if (requireBoundary) {
            let bestStart = -1;
            if (i > 0 && prevBest[i - 1] !== -1) {
              bestStart = prevBest[i - 1];
            }
            if (boundaries[i] && prefixBest !== -1 && prefixBest > bestStart) {
              bestStart = prefixBest;
            }
            curBest[i] = bestStart;
          } else if (prefixBest !== -1) {
            curBest[i] = prefixBest;
          }
        }
        if (prevBest[i] > prefixBest) {
          prefixBest = prevBest[i];
        }
      }
      prevBest = curBest;
    }

    let bestSpan = Infinity;
    let bestStart = Infinity;
    for (let i = 0; i < n; i++) {
      const start = prevBest[i];
      if (start !== -1) {
        const span = i - start + 1;
        if (span < bestSpan || (span === bestSpan && start < bestStart)) {
          bestSpan = span;
          bestStart = start;
        }
      }
    }

    return bestSpan === Infinity ? null : { start: bestStart, span: bestSpan };
  }

  function computeWithinTierScore(queryLen, span, start, targetLen) {
    const compactness = queryLen / Math.max(span, queryLen);
    const offsetScore = 1 / (1 + start * 0.25);
    const coverage = queryLen / Math.max(targetLen, queryLen);
    return compactness * 200 + offsetScore * 120 + coverage * 80;
  }

  function scoreSearchField(rawText, normalizedQuery, compactQuery) {
    if (typeof rawText !== 'string') return 0;
    const trimmedText = rawText.trim();
    if (!trimmedText) return 0;

    const normalizedText = trimmedText.replace(/\s+/g, ' ').toLowerCase();
    const targetLen = normalizedText.length;

    if (normalizedText === normalizedQuery) {
      return SEARCH_TIER_EXACT + computeWithinTierScore(normalizedQuery.length, targetLen, 0, targetLen);
    }

    if (normalizedText.startsWith(normalizedQuery)) {
      return (
        SEARCH_TIER_PREFIX +
        computeWithinTierScore(normalizedQuery.length, normalizedQuery.length, 0, targetLen)
      );
    }

    const lowerText = trimmedText.toLowerCase();
    const boundaries = computeWordBoundaries(trimmedText);
    const boundaryMatch = findBestSubsequence(lowerText, compactQuery, boundaries, true);
    if (boundaryMatch) {
      return (
        SEARCH_TIER_BOUNDARY +
        computeWithinTierScore(compactQuery.length, boundaryMatch.span, boundaryMatch.start, trimmedText.length)
      );
    }

    const subIdx = normalizedText.indexOf(normalizedQuery);
    if (subIdx !== -1) {
      return (
        SEARCH_TIER_SUBSTRING +
        computeWithinTierScore(normalizedQuery.length, normalizedQuery.length, subIdx, targetLen)
      );
    }

    const subseqMatch = findBestSubsequence(lowerText, compactQuery, boundaries, false);
    if (subseqMatch) {
      return (
        SEARCH_TIER_SUBSEQUENCE +
        computeWithinTierScore(compactQuery.length, subseqMatch.span, subseqMatch.start, trimmedText.length)
      );
    }

    return 0;
  }

  function scoreShortcutItem(item, query) {
    if (!item || typeof query !== 'string') return 0;
    const trimmed = query.trim();
    if (!trimmed) return 0;
    const normalizedQuery = trimmed.replace(/\s+/g, ' ').toLowerCase();
    const compactQuery = trimmed.replace(/\s+/g, '').toLowerCase();
    if (!compactQuery) return 0;

    const nameScore = scoreSearchField(item.name, normalizedQuery, compactQuery);
    const rawUrlScore = scoreSearchField(item.url, normalizedQuery, compactQuery);
    const urlScore = rawUrlScore > 0 ? Math.max(1, rawUrlScore - SEARCH_URL_PENALTY) : 0;

    return nameScore >= urlScore ? nameScore : urlScore;
  }

  function filterAndRankItems(items, query) {
    if (!Array.isArray(items)) return [];
    const trimmed = typeof query === 'string' ? query.trim() : '';
    if (!trimmed) return items;

    const normalizedQuery = trimmed.replace(/\s+/g, ' ').toLowerCase();
    const compactQuery = trimmed.replace(/\s+/g, '').toLowerCase();
    if (!compactQuery) return items;

    const scored = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const nameScore = scoreSearchField(item.name, normalizedQuery, compactQuery);
      const rawUrlScore = scoreSearchField(item.url, normalizedQuery, compactQuery);
      const urlScore = rawUrlScore > 0 ? Math.max(1, rawUrlScore - SEARCH_URL_PENALTY) : 0;
      const score = nameScore >= urlScore ? nameScore : urlScore;
      if (score > 0) {
        scored.push({ item, score, index: i });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.map((entry) => entry.item);
  }

  function mountPanel(container, options) {
    const opts = options || {};
    const mode = opts.mode || 'dock'; // 'dock' | 'popup' | 'tab'
    const currentHostname = typeof opts.currentHostname === 'string' ? opts.currentHostname.trim() : '';
    const hasPageProvider = typeof opts.getCurrentPage === 'function';
    const store = global.QLDock.store;
    const protocol = global.QLDock.protocol;
    const regParser = global.QLDock.regParser;
    const MAX_REG_FILE_BYTES = 5 * 1024 * 1024;
    const UNSUPPORTED_PAGE_TIP = '当前页面不是可保存的 http/https 网页';

    const initialView =
      opts.initialView === 'settings' ||
      opts.initialView === 'form' ||
      opts.initialView === 'bookmark-import'
        ? opts.initialView
        : 'list';

    let state = {
      items: [],
      settings: Object.assign({}, store.DEFAULT_SETTINGS),
      faviconGranted: false,
      currentPage: null,
      view: initialView,
      editingId: null,
      confirmDelete: false,
      search: '',
      activeIndex: 0,
      pinned: false,
      filePicking: false,
      searchFocused: false,
      regDraft: null, // { skippedKeys, entries: [{ selected, name, url, scope, exists, iconType, iconValue }] }
      bookmarkDraft: null, // { needsPermission, loading, entries, folders, folderFilter, search, skippedCount }
      toast: ''
    };

    let toastTimer = null;
    let itemsHostRef = null;
    let layoutBtnRef = null;
    let searchInputRef = null;
    let hasSearchBarRendered = false;
    let didPopupAutoFocus = false;
    let draggedItemId = null;
    let fileDragDepth = 0;

    const panelClass =
      'ql-panel' + (mode === 'popup' ? ' is-popup' : mode === 'tab' ? ' is-tab' : '');
    const panel = el('div', panelClass);
    container.appendChild(panel);

    const dropOverlay = el('div', 'ql-drop-overlay ql-hidden');
    dropOverlay.appendChild(el('div', '', '松手导入 .reg 协议文件'));
    dropOverlay.appendChild(el('div', 'ql-drop-overlay-sub', '支持 URL 协议管理器与 Windows regedit 导出'));

    function isFileDragEvent(e) {
      const types = e.dataTransfer && e.dataTransfer.types;
      if (!types) return false;
      return Array.from(types).includes('Files');
    }

    function setDropOverlayVisible(visible) {
      dropOverlay.classList.toggle('ql-hidden', !visible);
      if (visible && !dropOverlay.parentNode) {
        panel.appendChild(dropOverlay);
      }
    }

    function resetFileDragOverlay() {
      if (fileDragDepth !== 0 || !dropOverlay.classList.contains('ql-hidden')) {
        fileDragDepth = 0;
        setDropOverlayVisible(false);
      }
    }

    panel.addEventListener('dragenter', (e) => {
      if (!isFileDragEvent(e)) return;
      e.preventDefault();
      fileDragDepth += 1;
      setDropOverlayVisible(true);
    });

    panel.addEventListener('dragover', (e) => {
      if (!isFileDragEvent(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDropOverlayVisible(true);
    });

    panel.addEventListener('dragleave', (e) => {
      if (!isFileDragEvent(e)) return;
      fileDragDepth = Math.max(0, fileDragDepth - 1);
      if (fileDragDepth === 0) {
        setDropOverlayVisible(false);
      }
    });

    panel.addEventListener('mouseleave', resetFileDragOverlay);
    window.addEventListener('dragend', resetFileDragOverlay);
    window.addEventListener('drop', resetFileDragOverlay);

    panel.addEventListener('drop', (e) => {
      if (!isFileDragEvent(e)) return;
      e.preventDefault();
      resetFileDragOverlay();
      const files = e.dataTransfer && e.dataTransfer.files;
      const file = files && files[0];
      if (!file) return;
      if (!/\.reg$/i.test(file.name || '')) {
        showToast('请拖入 .reg 格式的注册表导出文件');
        return;
      }
      handleRegFileSelected(file);
    });

    // 持久化在 panel 之外的 .reg 文件选择器，避免任意视图切换时被销毁
    const regFileInput = document.createElement('input');
    regFileInput.type = 'file';
    regFileInput.accept = '.reg';
    regFileInput.className = 'ql-hidden';
    regFileInput.setAttribute('data-role', 'reg-file-input');
    container.appendChild(regFileInput);

    regFileInput.addEventListener('change', async (e) => {
      state.filePicking = false;
      notifyLock();
      const file = e.target.files && e.target.files[0];
      regFileInput.value = '';
      if (!file) return;
      await handleRegFileSelected(file);
    });

    async function handleRegFileSelected(file) {
      if (!regParser) {
        showToast('未加载 .reg 解析模块');
        return;
      }
      if (typeof file.size === 'number' && file.size > MAX_REG_FILE_BYTES) {
        showToast('文件超过 5MB，请仅导入包含自定义 URL 协议的 .reg 文件');
        return;
      }
      try {
        const buffer = await file.arrayBuffer();
        const parsed = regParser.parseRegBuffer(buffer);
        if (!parsed.protocols || parsed.protocols.length === 0) {
          showToast('未在 .reg 文件中检测到自定义 URL 协议');
          return;
        }
        const existingUrls = new Set(state.items.map((x) => x.url.toLowerCase()));
        const entries = parsed.protocols.map((p) => {
          const exists = existingUrls.has(p.url.toLowerCase());
          return {
            selected: !exists,
            name: p.name,
            url: p.url,
            scope: p.scope,
            exists,
            iconType: p.iconType || 'auto',
            iconValue: p.iconValue || ''
          };
        });
        state.regDraft = {
          skippedKeys: parsed.skippedKeys || 0,
          entries
        };
        state.view = 'reg-import';
        render();
      } catch (err) {
        showToast('解析 .reg 失败：' + ((err && err.message) || '格式错误'));
      }
    }

    function openRegImporter(fallbackTabView) {
      triggerFilePicker(regFileInput, fallbackTabView || 'settings');
    }

    function hasDuplicateUrl(url) {
      const lower = typeof url === 'string' ? url.trim().toLowerCase() : '';
      if (!lower) return false;
      return state.items.some((x) => x.url.toLowerCase() === lower);
    }

    function getCurrentPageSnapshot() {
      if (!hasPageProvider) return null;
      if (mode === 'dock') {
        try {
          const raw = opts.getCurrentPage();
          if (raw && typeof raw.then !== 'function') {
            state.currentPage = resolveCurrentPageCapture(raw, protocol);
          }
        } catch (_) {
          state.currentPage = null;
        }
      }
      return state.currentPage;
    }

    async function resolveLiveCurrentPage() {
      if (!hasPageProvider) return null;
      try {
        const raw = await Promise.resolve(opts.getCurrentPage());
        const resolved = resolveCurrentPageCapture(raw, protocol);
        state.currentPage = resolved;
        return resolved;
      } catch (_) {
        state.currentPage = null;
        return null;
      }
    }

    async function handleSaveCurrentPage() {
      const page = await resolveLiveCurrentPage();
      if (!page) {
        showToast(UNSUPPORTED_PAGE_TIP);
        return;
      }
      if (hasDuplicateUrl(page.url)) {
        showToast('当前网页已在快捷列表中');
        return;
      }
      const res = await store.addItem({
        name: page.name,
        url: page.url,
        iconType: 'auto',
        iconValue: ''
      });
      state.items = res.items;
      showToast('已保存当前页：' + page.name);
      render();
    }

    function queryBookmarksPermission() {
      if (mode === 'dock') return Promise.resolve(false);
      const rt = (global.chrome && global.chrome.runtime) || (global.browser && global.browser.runtime) || null;
      if (getBookmarkManifestCapability(rt).required) {
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        try {
          if (!global.chrome || !global.chrome.permissions || typeof global.chrome.permissions.contains !== 'function') {
            resolve(false);
            return;
          }
          global.chrome.permissions.contains({ permissions: ['bookmarks'] }, (granted) => {
            if (global.chrome.runtime && global.chrome.runtime.lastError) {
              resolve(false);
              return;
            }
            resolve(Boolean(granted));
          });
        } catch (_) {
          resolve(false);
        }
      });
    }

    function requestBookmarksPermission() {
      if (mode === 'dock') return Promise.resolve(false);
      const rt = (global.chrome && global.chrome.runtime) || (global.browser && global.browser.runtime) || null;
      if (getBookmarkManifestCapability(rt).required) {
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        try {
          if (!global.chrome || !global.chrome.permissions || typeof global.chrome.permissions.request !== 'function') {
            resolve(false);
            return;
          }
          global.chrome.permissions.request({ permissions: ['bookmarks'] }, (granted) => {
            if (global.chrome.runtime && global.chrome.runtime.lastError) {
              resolve(false);
              return;
            }
            resolve(Boolean(granted));
          });
        } catch (_) {
          resolve(false);
        }
      });
    }

    function readBookmarksTree() {
      if (mode === 'dock') {
        return Promise.reject(new Error('无法在网页脚本中直接读取书签'));
      }
      return new Promise((resolve, reject) => {
        try {
          if (!global.chrome || !global.chrome.bookmarks || typeof global.chrome.bookmarks.getTree !== 'function') {
            reject(new Error('当前浏览器书签接口不可用'));
            return;
          }
          global.chrome.bookmarks.getTree((tree) => {
            const err = global.chrome.runtime && global.chrome.runtime.lastError;
            if (err) {
              reject(new Error(err.message || '读取书签失败'));
              return;
            }
            resolve(Array.isArray(tree) ? tree : []);
          });
        } catch (e) {
          reject(e instanceof Error ? e : new Error('读取书签失败'));
        }
      });
    }

    function createEmptyBookmarkDraft(needsPermission) {
      return {
        needsPermission: Boolean(needsPermission),
        loading: false,
        entries: [],
        folders: [],
        folderFilter: '',
        search: '',
        skippedCount: 0
      };
    }

    async function loadBookmarkDraft() {
      state.bookmarkDraft = Object.assign(createEmptyBookmarkDraft(false), { loading: true });
      render();
      try {
        const tree = await readBookmarksTree();
        const parsed = flattenBookmarkTree(tree, protocol);
        const existingUrls = new Set(state.items.map((x) => x.url.toLowerCase()));
        const entries = parsed.entries.map((entry) => {
          const exists = existingUrls.has(entry.url.toLowerCase());
          return {
            selected: !exists,
            name: entry.name,
            url: entry.url,
            folder: entry.folder,
            exists
          };
        });
        state.bookmarkDraft = {
          needsPermission: false,
          loading: false,
          entries,
          folders: parsed.folders,
          folderFilter: '',
          search: '',
          skippedCount: parsed.skippedCount
        };
        render();
      } catch (err) {
        state.bookmarkDraft = createEmptyBookmarkDraft(true);
        render();
        showToast('读取书签失败：' + ((err && err.message) || '未知错误'));
      }
    }

    async function requestAndLoadBookmarks() {
      const granted = await requestBookmarksPermission();
      if (!granted) {
        state.bookmarkDraft = createEmptyBookmarkDraft(true);
        render();
        showToast('未授予书签权限，无法读取浏览器书签');
        return;
      }
      await loadBookmarkDraft();
    }

    function openBookmarkImporter() {
      if (!supportsBookmarkImport()) {
        showToast('当前浏览器不支持导入书签');
        return;
      }
      if (mode === 'dock') {
        runSafe(async () => {
          await store.openTabView('bookmark-import');
        });
        return;
      }
      if (mode === 'popup') {
        if (openInTabForFileAction('bookmark-import')) {
          return;
        }
      }
      state.view = 'bookmark-import';
      state.bookmarkDraft = createEmptyBookmarkDraft(true);
      runSafe(() => requestAndLoadBookmarks());
    }

    async function runSafe(fn) {
      try {
        await fn();
      } catch (err) {
        showToast((err && err.message) || '操作失败，请重试');
      }
    }

    function getFaviconOptions() {
      return {
        enabled: Boolean(state.settings && state.settings.autoFavicon),
        granted: Boolean(state.faviconGranted)
      };
    }

    function queryFaviconPermission() {
      return new Promise((resolve) => {
        try {
          if (!global.chrome || !global.chrome.permissions || typeof global.chrome.permissions.contains !== 'function') {
            resolve(false);
            return;
          }
          global.chrome.permissions.contains({ permissions: ['favicon'] }, (granted) => {
            if (global.chrome.runtime && global.chrome.runtime.lastError) {
              resolve(false);
              return;
            }
            resolve(Boolean(granted));
          });
        } catch (_) {
          resolve(false);
        }
      });
    }

    function requestFaviconPermission() {
      return new Promise((resolve) => {
        try {
          if (!global.chrome || !global.chrome.permissions || typeof global.chrome.permissions.request !== 'function') {
            resolve(false);
            return;
          }
          global.chrome.permissions.request({ permissions: ['favicon'] }, (granted) => {
            if (global.chrome.runtime && global.chrome.runtime.lastError) {
              resolve(false);
              return;
            }
            resolve(Boolean(granted));
          });
        } catch (_) {
          resolve(false);
        }
      });
    }

    function openInTabForFileAction(targetView) {
      if (global.chrome && global.chrome.tabs && global.chrome.runtime && global.chrome.runtime.getURL) {
        const url =
          global.chrome.runtime.getURL('popup/popup.html') +
          '?tab=1&view=' +
          encodeURIComponent(targetView || 'settings');
        global.chrome.tabs.create({ url, active: true });
        return true;
      }
      return false;
    }

    function triggerFilePicker(inputEl, targetView) {
      if (mode === 'popup') {
        if (openInTabForFileAction(targetView)) {
          return;
        }
      }
      state.filePicking = true;
      notifyLock();

      let settled = false;
      const release = () => {
        if (settled) return;
        settled = true;
        state.filePicking = false;
        notifyLock();
        window.removeEventListener('focus', onWindowFocus);
        inputEl.removeEventListener('cancel', onCancel);
      };
      const onCancel = () => release();
      const onWindowFocus = () => {
        setTimeout(release, 350);
      };
      inputEl.addEventListener('cancel', onCancel, { once: true });
      window.addEventListener('focus', onWindowFocus, { once: true });

      inputEl.value = '';
      inputEl.click();
    }

    function notifyLock() {
      if (typeof opts.onLockChange === 'function') {
        const locked =
          state.pinned ||
          state.view !== 'list' ||
          state.filePicking ||
          state.searchFocused ||
          state.search.trim().length > 0;
        opts.onLockChange(locked);
      }
    }

    function notifySettings() {
      if (typeof opts.onSettingsChange === 'function') {
        opts.onSettingsChange(state.settings);
      }
    }

    function showToast(msg) {
      state.toast = msg;
      renderToastOnly();
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        state.toast = '';
        renderToastOnly();
      }, 2200);
    }

    let toastEl = null;
    function createToastEl() {
      const node = el('div', 'ql-toast ql-hidden');
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      return node;
    }

    function renderToastOnly() {
      if (!toastEl) return;
      if (state.toast) {
        toastEl.textContent = state.toast;
        toastEl.classList.remove('ql-hidden');
      } else {
        toastEl.textContent = '';
        toastEl.classList.add('ql-hidden');
      }
    }

    function mountToast(body) {
      toastEl = createToastEl();
      body.appendChild(toastEl);
      renderToastOnly();
    }

    function returnToList(options) {
      const cfg = options || {};
      state.view = 'list';
      state.editingId = null;
      state.confirmDelete = false;
      state.regDraft = null;
      state.bookmarkDraft = null;
      if (cfg.resetActiveIndex) {
        state.activeIndex = 0;
      }
      if (cfg.toast) {
        showToast(cfg.toast);
      }
      render();
      if (cfg.focus) {
        focusPrimary();
      }
    }

    function syncLayoutButton(btn) {
      if (!btn) return;
      const isGrid = state.settings.layout === 'grid';
      const layoutLabel = isGrid ? '切换为列表视图' : '切换为网格视图';
      btn.textContent = isGrid ? '☰' : '⊞';
      btn.title = layoutLabel;
      btn.setAttribute('aria-label', layoutLabel);
    }

    function triggerDirectProtocolInPage(url) {
      const a = document.createElement('a');
      a.href = url;
      a.style.display = 'none';
      a.rel = 'noopener noreferrer';
      // 阻止事件冒泡出 Shadow DOM，避免宿主网页 SPA 路由拦截器误捕获
      const stop = (e) => e.stopPropagation();
      a.addEventListener('click', stop, { once: true });
      panel.appendChild(a);
      a.click();
      a.remove();
    }

    function finishAfterLaunch(item) {
      state.activeIndex = 0;
      if (mode === 'dock' && !state.pinned && (state.search.trim() || state.searchFocused)) {
        state.search = '';
        state.searchFocused = false;
        if (searchInputRef) {
          searchInputRef.value = '';
          searchInputRef.blur();
        }
        if (itemsHostRef) {
          renderItemsContainer(itemsHostRef);
        }
        notifyLock();
      } else if (itemsHostRef) {
        syncActiveItem(false);
      }
      showToast('正在打开 ' + item.name + '...');
      if (typeof opts.onLaunched === 'function') {
        opts.onLaunched(item);
      }
    }

    async function handleLaunch(item) {
      try {
        const check = protocol.validateUrl(item.url);
        if (!check.valid) {
          showToast('打开失败：' + check.reason);
          return;
        }
        // 默认“原页静默直连”模式：在网页边缘点击自定义协议时直接于当前页拉起，绝不新开标签页
        if (check.kind === 'custom' && mode === 'dock' && state.settings.launchMode !== 'relay') {
          triggerDirectProtocolInPage(check.url);
          finishAfterLaunch(item);
          return;
        }
        await store.openLink(item);
        finishAfterLaunch(item);
      } catch (err) {
        showToast('打开失败：' + (err && err.message ? err.message : '未知错误'));
      }
    }

    function renderHeader() {
      const header = el('div', 'ql-header');

      const brand = el('div', 'ql-brand');
      const dot = el('span', 'ql-brand-dot', '⚡');
      dot.setAttribute('aria-hidden', 'true');
      const titleText =
        state.view === 'form'
          ? state.editingId
            ? '编辑快捷方式'
            : '新增快捷方式'
          : state.view === 'settings'
          ? '面板设置'
          : state.view === 'reg-import'
          ? '从 .reg 批量导入'
          : state.view === 'bookmark-import'
          ? '导入浏览器书签'
          : 'QuickLaunch';
      brand.appendChild(dot);
      brand.appendChild(el('span', '', titleText));
      header.appendChild(brand);

      const actions = el('div', 'ql-header-actions');

      if (state.view !== 'list') {
        const backBtn = el('button', 'ql-icon-btn', '✕');
        backBtn.type = 'button';
        backBtn.title = '返回';
        backBtn.setAttribute('aria-label', '返回');
        backBtn.addEventListener('click', () => {
          returnToList();
        });
        actions.appendChild(backBtn);
      } else {
        const layoutBtn = el('button', 'ql-icon-btn');
        layoutBtn.type = 'button';
        syncLayoutButton(layoutBtn);
        layoutBtn.addEventListener('click', () => {
          runSafe(async () => {
            const nextLayout = state.settings.layout === 'grid' ? 'list' : 'grid';
            state.activeIndex = 0;
            state.settings = await store.saveSettings({ layout: nextLayout });
            render();
          });
        });
        layoutBtnRef = layoutBtn;
        actions.appendChild(layoutBtn);

        if (mode === 'dock') {
          const pinLabel = state.pinned ? '取消固定面板' : '固定展开面板';
          const pinBtn = el('button', 'ql-icon-btn' + (state.pinned ? ' is-active' : ''), '📌');
          pinBtn.type = 'button';
          pinBtn.title = pinLabel;
          pinBtn.setAttribute('aria-label', pinLabel);
          pinBtn.setAttribute('aria-pressed', String(state.pinned));
          pinBtn.addEventListener('click', () => {
            state.pinned = !state.pinned;
            render();
          });
          actions.appendChild(pinBtn);
        }

        if (hasPageProvider) {
          const pageSnap = getCurrentPageSnapshot();
          const captureBtn = el('button', 'ql-icon-btn', '🔖');
          captureBtn.type = 'button';
          captureBtn.setAttribute('data-action', 'capture-current-page');
          const captureLabel = pageSnap ? '保存当前页' : UNSUPPORTED_PAGE_TIP;
          captureBtn.title = captureLabel;
          captureBtn.setAttribute('aria-label', captureLabel);
          captureBtn.disabled = !pageSnap;
          captureBtn.addEventListener('click', () => {
            runSafe(() => handleSaveCurrentPage());
          });
          actions.appendChild(captureBtn);
        }

        const settingsBtn = el('button', 'ql-icon-btn', '⚙');
        settingsBtn.type = 'button';
        settingsBtn.title = '设置与备份';
        settingsBtn.setAttribute('aria-label', '设置与备份');
        settingsBtn.addEventListener('click', () => {
          state.view = 'settings';
          render();
        });
        actions.appendChild(settingsBtn);

        const addBtn = el('button', 'ql-icon-btn is-primary', '+');
        addBtn.type = 'button';
        addBtn.title = '新增快捷方式';
        addBtn.setAttribute('aria-label', '新增快捷方式');
        addBtn.addEventListener('click', () => {
          state.view = 'form';
          state.editingId = null;
          state.confirmDelete = false;
          render();
        });
        actions.appendChild(addBtn);
      }

      header.appendChild(actions);
      return header;
    }

    function getFilteredItems() {
      return filterAndRankItems(state.items, state.search);
    }

    function clearStaleSearch() {
      if (state.search.trim() && getFilteredItems().length === 0) {
        state.search = '';
      }
    }

    function bindDragSort(node, itemId) {
      node.draggable = true;
      node.setAttribute('data-item-id', itemId);
      node.addEventListener('dragstart', (e) => {
        draggedItemId = itemId;
        node.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          try {
            e.dataTransfer.setData('text/plain', itemId);
          } catch (_) {}
        }
      });
      node.addEventListener('dragover', (e) => {
        if (!draggedItemId || draggedItemId === itemId || isFileDragEvent(e)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        node.classList.add('is-drag-over');
      });
      node.addEventListener('dragleave', () => {
        node.classList.remove('is-drag-over');
      });
      node.addEventListener('drop', (e) => {
        if (!draggedItemId || draggedItemId === itemId || isFileDragEvent(e)) return;
        e.preventDefault();
        e.stopPropagation();
        node.classList.remove('is-drag-over');
        const fromId = draggedItemId;
        draggedItemId = null;
        runSafe(async () => {
          state.items = await store.reorderItems(fromId, itemId);
          refreshListInPlace();
        });
      });
      node.addEventListener('dragend', () => {
        draggedItemId = null;
        node.classList.remove('is-dragging');
        if (itemsHostRef) {
          itemsHostRef.querySelectorAll('.is-drag-over').forEach((n) => n.classList.remove('is-drag-over'));
        }
      });
    }

    function syncActiveItem(shouldScroll) {
      if (!itemsHostRef) return;
      const nodes = itemsHostRef.querySelectorAll('.ql-row, .ql-card');
      nodes.forEach((node, idx) => {
        const isActive = idx === state.activeIndex;
        node.classList.toggle('is-active', isActive);
        const launchBtn = node.querySelector('.ql-row-launch, .ql-card-launch');
        if (launchBtn) {
          if (isActive) {
            launchBtn.setAttribute('aria-current', 'true');
          } else {
            launchBtn.removeAttribute('aria-current');
          }
        }
        if (isActive && shouldScroll && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'nearest' });
        }
      });
    }

    function computeNextActiveIndex(key, total, isGrid) {
      if (total <= 0) return -1;
      const cur = state.activeIndex >= 0 && state.activeIndex < total ? state.activeIndex : 0;
      const cols = 3;
      if (key === 'Home') return 0;
      if (key === 'End') return total - 1;
      if (!isGrid) {
        if (key === 'ArrowDown') return (cur + 1) % total;
        if (key === 'ArrowUp') return (cur - 1 + total) % total;
        return cur;
      }
      if (key === 'ArrowRight') return (cur + 1) % total;
      if (key === 'ArrowLeft') return (cur - 1 + total) % total;
      if (key === 'ArrowDown') {
        if (cur + cols < total) return cur + cols;
        const lastRowStart = Math.floor((total - 1) / cols) * cols;
        if (cur < lastRowStart) return total - 1;
        return cur % cols;
      }
      if (key === 'ArrowUp') {
        if (cur - cols >= 0) return cur - cols;
        const col = cur % cols;
        const lastInCol = col + Math.floor((total - 1 - col) / cols) * cols;
        return lastInCol !== cur ? lastInCol : total - 1;
      }
      return cur;
    }

    function renderListView() {
      const frag = document.createDocumentFragment();
      hasSearchBarRendered = state.items.length > 0;
      searchInputRef = null;

      if (hasSearchBarRendered) {
        const searchBar = el('div', 'ql-search-bar');
        const input = el('input', 'ql-input');
        input.type = 'search';
        input.placeholder = '搜索名称或协议，按回车直接打开...';
        input.setAttribute('aria-label', '搜索快捷方式');
        input.value = state.search;
        input.addEventListener('focus', () => {
          state.searchFocused = true;
          notifyLock();
        });
        input.addEventListener('blur', () => {
          state.searchFocused = false;
          notifyLock();
        });
        input.addEventListener('input', (e) => {
          state.search = e.target.value;
          state.activeIndex = 0;
          notifyLock();
          renderItemsContainer(itemsHost);
        });
        input.addEventListener('keydown', (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          const matched = getFilteredItems();
          if (matched.length === 0) return;
          const isGrid = state.settings.layout !== 'list';
          const isEmptyInput = input.value.length === 0;

          if (e.key === 'Enter') {
            e.preventDefault();
            const targetIdx =
              state.activeIndex >= 0 && state.activeIndex < matched.length ? state.activeIndex : 0;
            handleLaunch(matched[targetIdx]);
            return;
          }

          if (
            e.key === 'ArrowDown' ||
            e.key === 'ArrowUp' ||
            (isGrid && isEmptyInput && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) ||
            (isEmptyInput && (e.key === 'Home' || e.key === 'End'))
          ) {
            e.preventDefault();
            state.activeIndex = computeNextActiveIndex(e.key, matched.length, isGrid);
            syncActiveItem(true);
          }
        });
        searchInputRef = input;
        searchBar.appendChild(input);
        frag.appendChild(searchBar);
      }

      const body = el('div', 'ql-body');
      const itemsHost = el('div');
      itemsHostRef = itemsHost;
      renderItemsContainer(itemsHost);
      body.appendChild(itemsHost);

      mountToast(body);

      frag.appendChild(body);
      return frag;
    }

    function renderShortcutItems(filtered, canDragSort, containerClass, prefix, buildLabelNode) {
      const wrapper = el('div', containerClass);
      filtered.forEach((item, idx) => {
        const isActive = idx === state.activeIndex;
        const itemEl = el('div', prefix + (isActive ? ' is-active' : ''));
        if (canDragSort) bindDragSort(itemEl, item.id);

        const launchBtn = el('button', prefix + '-launch');
        launchBtn.type = 'button';
        launchBtn.title = item.name + '\n' + item.url;
        if (isActive) launchBtn.setAttribute('aria-current', 'true');
        launchBtn.addEventListener('click', () => handleLaunch(item));

        launchBtn.appendChild(createAvatarNode(item, protocol, getFaviconOptions()));
        launchBtn.appendChild(buildLabelNode(item));
        itemEl.appendChild(launchBtn);

        const editBtn = el('button', prefix + '-edit', '✎');
        editBtn.type = 'button';
        editBtn.title = '编辑 ' + item.name;
        editBtn.setAttribute('aria-label', '编辑 ' + item.name);
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          state.view = 'form';
          state.editingId = item.id;
          state.confirmDelete = false;
          render();
        });
        itemEl.appendChild(editBtn);

        wrapper.appendChild(itemEl);
      });
      return wrapper;
    }

    function renderItemsContainer(host) {
      host.textContent = '';

      if (state.items.length === 0) {
        const empty = el('div', 'ql-empty');
        empty.appendChild(el('div', 'ql-empty-title', '还没有快捷启动项'));
        empty.appendChild(
          el(
            'div',
            'ql-empty-desc',
            '添加本地软件的自定义协议（如 vscode://、obsidian://、steam://），随时一键直达。'
          )
        );
        const btns = el('div', 'ql-empty-actions');
        const addBtn = el('button', 'ql-btn is-primary', '+ 立即添加');
        addBtn.type = 'button';
        addBtn.addEventListener('click', () => {
          state.view = 'form';
          state.editingId = null;
          render();
        });
        const regBtn = el('button', 'ql-btn', '导入 .reg');
        regBtn.type = 'button';
        regBtn.title = '导入 Windows 注册表 .reg 文件批量识别自定义协议';
        regBtn.addEventListener('click', () => {
          openRegImporter('settings');
        });
        const sampleBtn = el('button', 'ql-btn', '填入示例');
        sampleBtn.type = 'button';
        sampleBtn.addEventListener('click', () => {
          runSafe(async () => {
            state.items = await store.addSampleItems();
            showToast('已填入 3 个常用软件示例');
            render();
          });
        });
        btns.appendChild(addBtn);
        if (hasPageProvider) {
          const pageSnap = getCurrentPageSnapshot();
          const savePageBtn = el('button', 'ql-btn', '保存当前页');
          savePageBtn.type = 'button';
          savePageBtn.setAttribute('data-action', 'capture-current-page');
          savePageBtn.title = pageSnap ? '一键将当前网页保存到快捷启动栏' : UNSUPPORTED_PAGE_TIP;
          savePageBtn.disabled = !pageSnap;
          savePageBtn.addEventListener('click', () => {
            runSafe(() => handleSaveCurrentPage());
          });
          btns.appendChild(savePageBtn);
        }
        if (supportsBookmarkImport()) {
          const bookmarkBtn = el('button', 'ql-btn', '导入书签');
          bookmarkBtn.type = 'button';
          bookmarkBtn.setAttribute('data-action', 'open-bookmark-import');
          bookmarkBtn.title = '按需授权并从浏览器书签批量导入网页链接';
          bookmarkBtn.addEventListener('click', () => {
            openBookmarkImporter();
          });
          btns.appendChild(bookmarkBtn);
        }
        btns.appendChild(regBtn);
        btns.appendChild(sampleBtn);
        empty.appendChild(btns);
        host.appendChild(empty);
        return;
      }

      const kw = state.search.trim().toLowerCase();
      const filtered = getFilteredItems();
      const canDragSort = !kw && filtered.length > 1;

      if (filtered.length === 0) {
        state.activeIndex = -1;
        const empty = el('div', 'ql-empty');
        empty.appendChild(el('div', 'ql-empty-desc', '没有匹配的快捷方式'));
        host.appendChild(empty);
        return;
      }

      if (state.activeIndex < 0) {
        state.activeIndex = 0;
      } else if (state.activeIndex >= filtered.length) {
        state.activeIndex = filtered.length - 1;
      }

      const isList = state.settings.layout === 'list';
      host.appendChild(
        renderShortcutItems(
          filtered,
          canDragSort,
          isList ? 'ql-list' : 'ql-grid',
          isList ? 'ql-row' : 'ql-card',
          isList
            ? (item) => {
                const info = el('span', 'ql-row-info');
                info.appendChild(el('span', 'ql-row-name', item.name));
                info.appendChild(el('span', 'ql-row-url', item.url));
                return info;
              }
            : (item) => el('span', 'ql-card-name', item.name)
        )
      );
    }

    function renderFormView() {
      const existing = state.editingId
        ? state.items.find((x) => x.id === state.editingId)
        : null;

      let formState = {
        name: existing ? existing.name : '',
        url: existing ? existing.url : '',
        iconType: existing ? existing.iconType : 'auto'
      };

      // 按图标类型隔离草稿值，避免切换 Emoji / 图片图标时互相污染
      const iconDraft = {
        emoji: existing && existing.iconType === 'emoji' ? existing.iconValue : '',
        image: existing && existing.iconType === 'image' ? existing.iconValue : ''
      };

      const body = el('div', 'ql-body');
      const form = el('form', 'ql-form');

      let fillCurrentPageBtn = null;

      if (!existing) {
        const regBanner = el('div', 'ql-form-banner');
        regBanner.appendChild(el('span', '', '快速填入当前页，或批量导入书签 / .reg'));
        const bannerActions = el('div', 'ql-form-banner-actions');
        if (hasPageProvider) {
          const pageSnap = getCurrentPageSnapshot();
          fillCurrentPageBtn = el('button', 'ql-btn is-sm', '填入当前页');
          fillCurrentPageBtn.type = 'button';
          fillCurrentPageBtn.setAttribute('data-action', 'fill-current-page');
          fillCurrentPageBtn.title = pageSnap ? '自动填入当前网页的标题和网址' : UNSUPPORTED_PAGE_TIP;
          fillCurrentPageBtn.disabled = !pageSnap;
          bannerActions.appendChild(fillCurrentPageBtn);
        }
        if (supportsBookmarkImport()) {
          const bookmarkBtn = el('button', 'ql-btn is-sm', '导入书签');
          bookmarkBtn.type = 'button';
          bookmarkBtn.setAttribute('data-action', 'open-bookmark-import');
          bookmarkBtn.title = '按需授权并从浏览器书签批量导入';
          bookmarkBtn.addEventListener('click', () => {
            openBookmarkImporter();
          });
          bannerActions.appendChild(bookmarkBtn);
        }
        const regBtn = el('button', 'ql-btn is-sm', '导入 .reg');
        regBtn.type = 'button';
        regBtn.addEventListener('click', () => {
          openRegImporter('form');
        });
        bannerActions.appendChild(regBtn);
        regBanner.appendChild(bannerActions);
        form.appendChild(regBanner);
      }

      // 名称
      const nameField = el('div', 'ql-field');
      nameField.appendChild(el('label', 'ql-label', '名称'));
      const nameInput = el('input', 'ql-input');
      nameInput.type = 'text';
      nameInput.maxLength = 40;
      nameInput.placeholder = '例如：Obsidian 笔记 / VS Code';
      nameInput.value = formState.name;
      nameInput.required = true;
      nameInput.addEventListener('input', (e) => {
        formState.name = e.target.value;
      });
      nameField.appendChild(nameInput);
      form.appendChild(nameField);

      // URL / 自定义协议
      const urlField = el('div', 'ql-field');
      const urlLabel = el('label', 'ql-label');
      urlLabel.appendChild(el('span', '', '自定义协议或链接'));
      const schemeTag = el('span', 'ql-badge-tag ql-hidden');
      urlLabel.appendChild(schemeTag);
      urlField.appendChild(urlLabel);

      const urlInput = el('input', 'ql-input');
      urlInput.type = 'text';
      urlInput.placeholder = '例如：obsidian://open?vault=Notes 或 vscode://';
      urlInput.value = formState.url;
      urlInput.required = true;
      urlField.appendChild(urlInput);

      const errorText = el('div', 'ql-error-text ql-hidden');
      urlField.appendChild(errorText);

      function updateUrlBadge() {
        const v = urlInput.value.trim();
        if (!v) {
          schemeTag.classList.add('ql-hidden');
          schemeTag.classList.remove('is-error', 'is-warn');
          errorText.classList.add('ql-hidden');
          return;
        }
        const check = protocol.validateUrl(v);
        if (check.valid) {
          schemeTag.classList.remove('ql-hidden', 'is-error', 'is-warn');
          if (!existing && hasDuplicateUrl(check.url)) {
            schemeTag.classList.add('is-warn');
            schemeTag.textContent = '已存在相同链接';
          } else {
            schemeTag.textContent = check.kind === 'custom' ? `自定义协议 ${check.scheme}://` : '网页链接';
          }
          errorText.classList.add('ql-hidden');
        } else {
          schemeTag.classList.remove('ql-hidden', 'is-warn');
          schemeTag.classList.add('is-error');
          schemeTag.textContent = '格式有误';
          errorText.textContent = check.reason;
          errorText.classList.remove('ql-hidden');
        }
      }

      if (fillCurrentPageBtn) {
        fillCurrentPageBtn.addEventListener('click', () => {
          runSafe(async () => {
            const page = await resolveLiveCurrentPage();
            if (!page) {
              showToast(UNSUPPORTED_PAGE_TIP);
              return;
            }
            formState.name = page.name;
            formState.url = page.url;
            nameInput.value = page.name;
            urlInput.value = page.url;
            updateUrlBadge();
            if (hasDuplicateUrl(page.url)) {
              showToast('当前列表已有此链接，可确认或修改后保存');
            } else {
              showToast('已填入当前页标题与链接');
            }
          });
        });
      }

      urlInput.addEventListener('input', (e) => {
        formState.url = e.target.value;
        updateUrlBadge();
      });
      updateUrlBadge();
      form.appendChild(urlField);

      // 图标类型
      const iconField = el('div', 'ql-field');
      iconField.appendChild(el('label', 'ql-label', '图标样式'));
      const seg = el('div', 'ql-seg');
      const iconDetailBox = el('div');

      const types = [
        { key: 'auto', label: '首字徽章' },
        { key: 'emoji', label: 'Emoji' },
        { key: 'image', label: '图片图标' }
      ];

      function renderIconDetail() {
        iconDetailBox.textContent = '';
        if (formState.iconType === 'emoji') {
          const emojiInput = el('input', 'ql-input');
          emojiInput.type = 'text';
          emojiInput.placeholder = '输入任意 Emoji，如 📝';
          emojiInput.value = iconDraft.emoji;
          emojiInput.addEventListener('input', (e) => {
            iconDraft.emoji = e.target.value;
          });
          iconDetailBox.appendChild(emojiInput);

          const chips = el('div', 'ql-emoji-chips');
          QUICK_EMOJIS.forEach((em) => {
            const chip = el('button', 'ql-chip', em);
            chip.type = 'button';
            chip.setAttribute('aria-label', '选择图标 ' + em);
            chip.addEventListener('click', () => {
              iconDraft.emoji = em;
              emojiInput.value = em;
            });
            chips.appendChild(chip);
          });
          iconDetailBox.appendChild(chips);
        } else if (formState.iconType === 'image') {
          const row = el('div', 'ql-upload-row');
          const imgInput = el('input', 'ql-input');
          imgInput.type = 'text';
          imgInput.placeholder = '粘贴图片 URL 或右侧上传本地图';
          imgInput.value = iconDraft.image;
          imgInput.addEventListener('input', (e) => {
            iconDraft.image = e.target.value;
          });

          const fileInput = document.createElement('input');
          fileInput.type = 'file';
          fileInput.accept = 'image/*';
          fileInput.className = 'ql-hidden';
          fileInput.addEventListener('change', async (e) => {
            state.filePicking = false;
            notifyLock();
            const file = e.target.files && e.target.files[0];
            fileInput.value = '';
            if (!file) return;
            try {
              const dataUrl = await resizeImageToDataUrl(file, 64);
              iconDraft.image = dataUrl;
              imgInput.value = dataUrl;
              showToast('图标已压缩并载入');
            } catch (err) {
              showToast(err.message || '图片处理失败');
            }
          });

          const uploadBtn = el('button', 'ql-btn is-sm', '上传图');
          uploadBtn.type = 'button';
          uploadBtn.title = mode === 'popup' ? '将在新标签页打开以便选择本地图片' : '选择本地图片并自动压缩';
          uploadBtn.addEventListener('click', () => {
            triggerFilePicker(fileInput, 'form');
          });

          row.appendChild(imgInput);
          row.appendChild(uploadBtn);
          row.appendChild(fileInput);
          iconDetailBox.appendChild(row);
        }
      }

      types.forEach((t) => {
        const isSelected = formState.iconType === t.key;
        const btn = el('button', 'ql-seg-btn' + (isSelected ? ' is-active' : ''), t.label);
        btn.type = 'button';
        btn.setAttribute('aria-pressed', String(isSelected));
        btn.addEventListener('click', () => {
          formState.iconType = t.key;
          Array.from(seg.children).forEach((c, idx) => {
            const active = types[idx].key === t.key;
            c.classList.toggle('is-active', active);
            c.setAttribute('aria-pressed', String(active));
          });
          renderIconDetail();
        });
        seg.appendChild(btn);
      });

      iconField.appendChild(seg);
      iconField.appendChild(iconDetailBox);
      renderIconDetail();
      form.appendChild(iconField);

      // 底部操作按钮
      const footer = el('div', 'ql-form-footer');
      const leftGroup = el('div', 'ql-form-footer-group');
      const rightGroup = el('div', 'ql-form-footer-group');

      if (existing) {
        function createMoveButton(symbol, label, delta, boundaryMsg, movedMsg) {
          const btn = el('button', 'ql-btn is-sm', symbol);
          btn.type = 'button';
          btn.title = label;
          btn.setAttribute('aria-label', label);
          btn.addEventListener('click', () => {
            runSafe(async () => {
              const oldIdx = state.items.findIndex((x) => x.id === existing.id);
              state.items = await store.moveItem(existing.id, delta);
              const newIdx = state.items.findIndex((x) => x.id === existing.id);
              showToast(newIdx === oldIdx ? boundaryMsg : movedMsg);
            });
          });
          return btn;
        }

        const upBtn = createMoveButton('↑', '前移一位', -1, '已在最前位置', '已前移一位');
        const downBtn = createMoveButton('↓', '后移一位', 1, '已在最后位置', '已后移一位');

        const delBtn = el('button', 'ql-btn is-sm is-danger', state.confirmDelete ? '确认删除' : '删除');
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => {
          if (!state.confirmDelete) {
            state.confirmDelete = true;
            delBtn.textContent = '确认删除';
            return;
          }
          runSafe(async () => {
            state.items = await store.removeItem(existing.id);
            clearStaleSearch();
            returnToList({ toast: '已删除' });
          });
        });

        leftGroup.appendChild(upBtn);
        leftGroup.appendChild(downBtn);
        leftGroup.appendChild(delBtn);
      }

      const cancelBtn = el('button', 'ql-btn', '取消');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        returnToList();
      });

      const saveBtn = el('button', 'ql-btn is-primary', '保存');
      saveBtn.type = 'submit';

      rightGroup.appendChild(cancelBtn);
      rightGroup.appendChild(saveBtn);

      footer.appendChild(leftGroup);
      footer.appendChild(rightGroup);
      form.appendChild(footer);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = formState.name.trim();
        const urlCheck = protocol.validateUrl(formState.url);
        if (!name) {
          errorText.textContent = '请填写名称';
          errorText.classList.remove('ql-hidden');
          return;
        }
        if (!urlCheck.valid) {
          errorText.textContent = urlCheck.reason;
          errorText.classList.remove('ql-hidden');
          return;
        }
        const activeIconValue =
          formState.iconType === 'emoji'
            ? iconDraft.emoji.trim()
            : formState.iconType === 'image'
            ? iconDraft.image.trim()
            : '';

        if (formState.iconType === 'image' && activeIconValue && !protocol.validateImageUrl(activeIconValue)) {
          errorText.textContent = '图片地址无效，请填 http(s) 图片链接或上传本地图片';
          errorText.classList.remove('ql-hidden');
          return;
        }

        try {
          const payload = {
            name,
            url: urlCheck.url,
            iconType: formState.iconType,
            iconValue: activeIconValue
          };
          let toastMsg;
          if (existing) {
            const res = await store.updateItem(existing.id, payload);
            state.items = res.items;
            clearStaleSearch();
            toastMsg = '已更新 ' + name;
          } else {
            const res = await store.addItem(payload);
            state.items = res.items;
            toastMsg = '已添加 ' + name;
          }
          returnToList({ toast: toastMsg });
        } catch (err) {
          errorText.textContent = err.message || '保存失败';
          errorText.classList.remove('ql-hidden');
        }
      });

      body.appendChild(form);
      mountToast(body);

      setTimeout(() => nameInput.focus(), 20);
      return body;
    }

    function renderSettingsView() {
      const body = el('div', 'ql-body');
      const wrap = el('div', 'ql-form');

      function addSegField(labelText, optionsList, currentValue, onSelect, isTwo) {
        const field = el('div', 'ql-field');
        field.appendChild(el('label', 'ql-label', labelText));
        const seg = el('div', 'ql-seg' + (isTwo ? ' is-two' : ''));
        optionsList.forEach((opt) => {
          const isSelected = currentValue === opt.value;
          const btn = el('button', 'ql-seg-btn' + (isSelected ? ' is-active' : ''), opt.label);
          btn.type = 'button';
          if (opt.title) btn.title = opt.title;
          btn.setAttribute('aria-pressed', String(isSelected));
          btn.addEventListener('click', () => {
            runSafe(() => onSelect(opt.value));
          });
          seg.appendChild(btn);
        });
        field.appendChild(seg);
        wrap.appendChild(field);
      }

      function createSettingSaver(key) {
        return async (val) => {
          state.settings = await store.saveSettings({ [key]: val });
          notifySettings();
          render();
        };
      }

      addSegField(
        '边缘停靠位置（也可直接上下拖动拉手）',
        [
          { value: 'right', label: '靠右边缘' },
          { value: 'left', label: '靠左边缘' }
        ],
        state.settings.side,
        createSettingSaver('side'),
        true
      );

      addSegField(
        '边缘栏呼出方式',
        [
          { value: true, label: '悬停自动滑出' },
          { value: false, label: '仅点击展开' }
        ],
        state.settings.hoverOpen,
        createSettingSaver('hoverOpen'),
        true
      );

      addSegField(
        '主题外观',
        [
          { value: 'auto', label: '跟随系统' },
          { value: 'light', label: '浅色' },
          { value: 'dark', label: '深色' }
        ],
        state.settings.theme,
        createSettingSaver('theme'),
        false
      );

      if (supportsOptionalFaviconSetting()) {
        const autoFaviconActive = Boolean(state.settings.autoFavicon && state.faviconGranted);
        addSegField(
          '自动显示网页图标',
          [
            { value: false, label: '关闭（首字徽章）' },
            {
              value: true,
              label: '开启（自动图标）',
              title:
                mode === 'popup' && !state.faviconGranted
                  ? '将在新标签页打开以便授权网页图标权限'
                  : '使用浏览器本地缓存的网站图标（按需申请 favicon 权限）'
            }
          ],
          autoFaviconActive,
          async (enable) => {
            if (!enable) {
              if (state.settings.autoFavicon) {
                state.settings = await store.saveSettings({ autoFavicon: false });
                notifySettings();
                showToast('已关闭自动显示网页图标');
                render();
              }
              return;
            }
            if (state.faviconGranted) {
              if (!state.settings.autoFavicon) {
                state.settings = await store.saveSettings({ autoFavicon: true });
                notifySettings();
                showToast('已开启自动显示网页图标');
                render();
              }
              return;
            }
            if (mode === 'popup') {
              if (openInTabForFileAction('settings')) {
                return;
              }
            }
            const granted = await requestFaviconPermission();
            if (granted) {
              state.faviconGranted = true;
              await store.setFaviconPermissionGranted(true);
              state.settings = await store.saveSettings({ autoFavicon: true });
              notifySettings();
              showToast('已授权并开启自动显示网页图标');
            } else {
              state.faviconGranted = false;
              await store.setFaviconPermissionGranted(false);
              if (state.settings.autoFavicon) {
                state.settings = await store.saveSettings({ autoFavicon: false });
                notifySettings();
              }
              showToast('未授予网页图标权限，已保持关闭');
            }
            render();
          },
          true
        );
      }

      addSegField(
        '自定义协议打开方式',
        [
          { value: 'direct', label: '原页直连（不开新页）' },
          { value: 'relay', label: '同源中转（自动返回）' }
        ],
        state.settings.launchMode,
        createSettingSaver('launchMode'),
        true
      );

      const resetRow = el('div', 'ql-btn-wrap');
      const resetBtn = el('button', 'ql-btn is-sm', '重置中转页授权记录');
      resetBtn.type = 'button';
      resetBtn.title = '如果浏览器清除了“始终允许”偏好，点此恢复首次授权引导';
      resetBtn.addEventListener('click', () => {
        runSafe(async () => {
          await store.clearKnownSchemes();
          showToast('已重置授权记录，下次打开协议将停留引导勾选');
        });
      });
      resetRow.appendChild(resetBtn);
      wrap.appendChild(resetRow);

      wrap.appendChild(el('div', 'ql-divider'));

      // 当前网站隐藏与黑名单管理
      if (currentHostname || (state.settings.hiddenHosts && state.settings.hiddenHosts.length > 0)) {
        const siteField = el('div', 'ql-field');
        siteField.appendChild(el('label', 'ql-label', '站点边缘栏显示控制（全屏视频会自动隐藏）'));

        if (currentHostname) {
          const isHiddenNow = store.isHostHidden(state.settings, currentHostname);
          const toggleSiteBtn = el(
            'button',
            'ql-btn is-sm' + (isHiddenNow ? ' is-primary' : ''),
            isHiddenNow ? `在 ${currentHostname} 恢复显示` : `在 ${currentHostname} 隐藏边缘栏`
          );
          toggleSiteBtn.type = 'button';
          toggleSiteBtn.addEventListener('click', () => {
            runSafe(async () => {
              state.settings = await store.toggleHiddenHost(currentHostname);
              notifySettings();
              showToast(
                store.isHostHidden(state.settings, currentHostname)
                  ? `已在 ${currentHostname} 隐藏，随时可从扩展图标恢复`
                  : `已在 ${currentHostname} 恢复边缘栏`
              );
              render();
            });
          });
          siteField.appendChild(toggleSiteBtn);
        }

        const hiddenList = state.settings.hiddenHosts || [];
        if (hiddenList.length > 0) {
          const chips = el('div', 'ql-host-chips');
          hiddenList.forEach((h) => {
            const tag = el('span', 'ql-host-tag');
            tag.appendChild(el('span', '', h));
            const rmBtn = el('button', 'ql-host-remove', '×');
            rmBtn.type = 'button';
            rmBtn.title = `取消隐藏 ${h}`;
            rmBtn.setAttribute('aria-label', `取消隐藏 ${h}`);
            rmBtn.addEventListener('click', () => {
              runSafe(async () => {
                state.settings = await store.toggleHiddenHost(h, false);
                notifySettings();
                showToast(`已恢复 ${h} 的边缘栏`);
                render();
              });
            });
            tag.appendChild(rmBtn);
            chips.appendChild(tag);
          });
          siteField.appendChild(chips);
        }

        wrap.appendChild(siteField);
        wrap.appendChild(el('div', 'ql-divider'));
      }

      // 备份与恢复
      const backupField = el('div', 'ql-field');
      backupField.appendChild(el('label', 'ql-label', '数据迁移与快速导入（也支持直接拖入 .reg 文件）'));
      const btnRow = el('div', 'ql-btn-wrap');

      const importRegBtn = el('button', 'ql-btn is-sm is-primary', '导入 .reg');
      importRegBtn.type = 'button';
      importRegBtn.title =
        mode === 'popup'
          ? '将在新标签页打开以便选择 .reg 文件'
          : '支持 URL 协议管理器与 Windows regedit 导出的 .reg 文件';
      importRegBtn.addEventListener('click', () => {
        openRegImporter('settings');
      });

      const exportBtn = el('button', 'ql-btn is-sm', '导出 JSON');
      exportBtn.type = 'button';
      exportBtn.addEventListener('click', () => {
        const payload = store.buildExportPayload(state.items, state.settings);
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'quicklaunch-dock-backup.json';
        a.className = 'ql-hidden';
        panel.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        showToast('已导出备份文件');
      });

      const importInput = document.createElement('input');
      importInput.type = 'file';
      importInput.accept = '.json,application/json';
      importInput.className = 'ql-hidden';
      importInput.addEventListener('change', async (e) => {
        state.filePicking = false;
        notifyLock();
        const file = e.target.files && e.target.files[0];
        importInput.value = '';
        if (!file) return;
        if (typeof file.size === 'number' && file.size > MAX_REG_FILE_BYTES) {
          showToast('备份文件超过 5MB，无法导入');
          return;
        }
        try {
          const text = await file.text();
          const loaded = await store.importFromJson(text);
          state.items = loaded.items;
          state.settings = loaded.settings;
          notifySettings();
          showToast(`已成功导入 ${loaded.items.length} 项配置`);
          render();
        } catch (err) {
          showToast('导入失败：' + (err.message || '格式错误'));
        }
      });

      const importBtn = el('button', 'ql-btn is-sm', '导入 JSON');
      importBtn.type = 'button';
      importBtn.title = mode === 'popup' ? '将在新标签页打开以便选择备份文件' : '从 JSON 备份文件导入';
      importBtn.addEventListener('click', () => {
        triggerFilePicker(importInput, 'settings');
      });

      const sampleBtn = el('button', 'ql-btn is-sm', '添加示例');
      sampleBtn.type = 'button';
      sampleBtn.addEventListener('click', () => {
        runSafe(async () => {
          state.items = await store.addSampleItems();
          showToast('已添加常用软件示例');
        });
      });

      btnRow.appendChild(importRegBtn);
      if (supportsBookmarkImport()) {
        const importBookmarksBtn = el('button', 'ql-btn is-sm', '导入书签');
        importBookmarksBtn.type = 'button';
        importBookmarksBtn.setAttribute('data-action', 'open-bookmark-import');
        importBookmarksBtn.title =
          mode === 'tab'
            ? '按需授权读取浏览器书签并筛选导入'
            : '将在新标签页打开以便授权并导入浏览器书签';
        importBookmarksBtn.addEventListener('click', () => {
          openBookmarkImporter();
        });
        btnRow.appendChild(importBookmarksBtn);
      }
      btnRow.appendChild(exportBtn);
      btnRow.appendChild(importBtn);
      btnRow.appendChild(sampleBtn);
      btnRow.appendChild(importInput);
      backupField.appendChild(btnRow);
      wrap.appendChild(backupField);

      const tipText =
        state.settings.launchMode === 'relay'
          ? '同源中转模式：每种协议全站只需勾选一次“始终允许”，之后拉起软件约 1 秒自动关闭中转页并切回原网页。'
          : '原页直连模式（默认）：在网页边缘点击直接拉起软件，绝不新开标签页、浏览器保持原网页；通过工具栏弹窗或独立标签页启动自定义协议时仍会使用同源中转页。如希望跨网站只确认一次，可切至“同源中转”。';
      const tip = el('div', 'ql-tip-box', tipText);
      wrap.appendChild(tip);

      body.appendChild(wrap);
      mountToast(body);
      return body;
    }

    function renderRegImportView() {
      const draft = state.regDraft;
      const body = el('div', 'ql-body');
      if (!draft || !Array.isArray(draft.entries)) {
        state.view = 'list';
        return renderListView();
      }

      const wrap = el('div', 'ql-form');

      const summary = el('div', 'ql-reg-summary');
      const countText =
        `共识别 ${draft.entries.length} 个协议` +
        (draft.skippedKeys > 0 ? `（忽略 ${draft.skippedKeys} 项非协议）` : '');
      summary.appendChild(el('span', '', countText));

      const toggleAllBtn = el('button', 'ql-btn is-sm', '全选/反选');
      toggleAllBtn.type = 'button';
      toggleAllBtn.addEventListener('click', () => {
        const allSelected = draft.entries.every((x) => x.selected);
        draft.entries.forEach((x) => {
          x.selected = !allSelected;
        });
        render();
      });
      summary.appendChild(toggleAllBtn);
      wrap.appendChild(summary);

      const listEl = el('div', 'ql-reg-list');
      let submitBtn = null;

      function updateSubmitLabel() {
        if (!submitBtn) return;
        const selectedCount = draft.entries.filter((x) => x.selected).length;
        submitBtn.textContent = `导入所选 (${selectedCount})`;
        submitBtn.disabled = selectedCount === 0;
      }

      draft.entries.forEach((entry) => {
        const row = el('div', 'ql-reg-item');

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'ql-reg-check';
        checkbox.checked = entry.selected;
        checkbox.addEventListener('change', (e) => {
          entry.selected = e.target.checked;
          updateSubmitLabel();
        });

        const fields = el('div', 'ql-reg-fields');

        const nameRow = el('div', 'ql-reg-name-row');
        const iconPreview = el('span', 'ql-reg-icon-badge');
        if (entry.iconType === 'emoji' && entry.iconValue) {
          iconPreview.textContent = entry.iconValue;
        } else {
          const badge = protocol.getBadgeInfo(entry.name, entry.url);
          iconPreview.textContent = badge.char;
          iconPreview.style.background = badge.gradient;
          iconPreview.style.color = '#fff';
          iconPreview.style.border = 'none';
        }
        const nameInput = el('input', 'ql-input');
        nameInput.type = 'text';
        nameInput.maxLength = 40;
        nameInput.value = entry.name;
        nameInput.placeholder = '显示名称';
        nameInput.addEventListener('input', (e) => {
          entry.name = e.target.value;
        });
        nameRow.appendChild(iconPreview);
        nameRow.appendChild(nameInput);

        const urlInput = el('input', 'ql-input ql-reg-url-input');
        urlInput.type = 'text';
        urlInput.value = entry.url;
        urlInput.placeholder = '协议链接（可追加参数）';
        urlInput.addEventListener('input', (e) => {
          entry.url = e.target.value;
        });

        const meta = el('div', 'ql-reg-meta');
        meta.appendChild(el('span', 'ql-reg-scheme', entry.exists ? '当前列表已有此链接' : '可微调名称或追加参数'));
        if (entry.exists) {
          meta.appendChild(el('span', 'ql-tag-muted', '已存在'));
        } else {
          meta.appendChild(el('span', 'ql-tag-muted', entry.scope));
        }

        fields.appendChild(nameRow);
        fields.appendChild(urlInput);
        fields.appendChild(meta);

        row.appendChild(checkbox);
        row.appendChild(fields);
        listEl.appendChild(row);
      });

      wrap.appendChild(listEl);

      const footer = el('div', 'ql-form-footer');
      const rePickBtn = el('button', 'ql-btn is-sm', '重选文件');
      rePickBtn.type = 'button';
      rePickBtn.addEventListener('click', () => {
        openRegImporter('settings');
      });

      const rightGroup = el('div', 'ql-form-footer-group');
      const cancelBtn = el('button', 'ql-btn', '取消');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        returnToList();
      });

      submitBtn = el('button', 'ql-btn is-primary', '导入所选');
      submitBtn.type = 'button';
      updateSubmitLabel();
      submitBtn.addEventListener('click', () => {
        const selectedEntries = draft.entries.filter((x) => x.selected);
        if (selectedEntries.length === 0) {
          showToast('请至少勾选一个协议');
          return;
        }
        const chosen = [];
        for (const x of selectedEntries) {
          const urlCheck = protocol.validateUrl(x.url);
          if (!urlCheck.valid) {
            showToast(`链接无效（${x.name || x.url}）：${urlCheck.reason}`);
            return;
          }
          chosen.push({
            name: (x.name || '').trim() || urlCheck.scheme,
            url: urlCheck.url,
            iconType: x.iconType || 'auto',
            iconValue: x.iconValue || ''
          });
        }
        runSafe(async () => {
          const res = await store.addItemsBatch(chosen);
          state.items = res.items;
          returnToList({ toast: `已从 .reg 导入 ${res.added.length} 个快捷方式` });
        });
      });

      rightGroup.appendChild(cancelBtn);
      rightGroup.appendChild(submitBtn);
      footer.appendChild(rePickBtn);
      footer.appendChild(rightGroup);
      wrap.appendChild(footer);

      body.appendChild(wrap);
      mountToast(body);
      return body;
    }

    function renderBookmarkImportView() {
      const body = el('div', 'ql-body');
      const wrap = el('div', 'ql-form');
      const draft = state.bookmarkDraft || createEmptyBookmarkDraft(true);
      state.bookmarkDraft = draft;

      if (draft.loading) {
        const prompt = el('div', 'ql-bookmark-prompt');
        prompt.appendChild(el('div', 'ql-empty-title', '正在读取浏览器书签...'));
        wrap.appendChild(prompt);
        body.appendChild(wrap);
        mountToast(body);
        return body;
      }

      if (draft.needsPermission) {
        const prompt = el('div', 'ql-bookmark-prompt');
        prompt.appendChild(el('div', 'ql-empty-title', '按需授权读取浏览器书签'));
        prompt.appendChild(
          el(
            'div',
            'ql-empty-desc',
            '仅在本次导入时读取书签文件夹与 http/https 网页链接，不会修改浏览器书签，拒绝授权也不影响其他功能。'
          )
        );
        const actionRow = el('div', 'ql-empty-actions');
        const grantBtn = el('button', 'ql-btn is-primary', '授权并读取书签');
        grantBtn.type = 'button';
        grantBtn.setAttribute('data-action', 'request-bookmarks-permission');
        grantBtn.addEventListener('click', () => {
          runSafe(() => requestAndLoadBookmarks());
        });
        const cancelBtn = el('button', 'ql-btn', '返回');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', () => {
          returnToList();
        });
        actionRow.appendChild(grantBtn);
        actionRow.appendChild(cancelBtn);
        prompt.appendChild(actionRow);
        wrap.appendChild(prompt);
        body.appendChild(wrap);
        mountToast(body);
        return body;
      }

      if (!Array.isArray(draft.entries) || draft.entries.length === 0) {
        const prompt = el('div', 'ql-bookmark-prompt');
        prompt.appendChild(el('div', 'ql-empty-title', '未找到可导入的网页书签'));
        prompt.appendChild(
          el('div', 'ql-empty-desc', '仅支持导入有效的 http / https 网页书签，已自动忽略文件夹、分隔线与内部协议。')
        );
        const actionRow = el('div', 'ql-empty-actions');
        const reloadBtn = el('button', 'ql-btn is-primary', '重新读取');
        reloadBtn.type = 'button';
        reloadBtn.addEventListener('click', () => {
          runSafe(() => loadBookmarkDraft());
        });
        const cancelBtn = el('button', 'ql-btn', '返回');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', () => {
          returnToList();
        });
        actionRow.appendChild(reloadBtn);
        actionRow.appendChild(cancelBtn);
        prompt.appendChild(actionRow);
        wrap.appendChild(prompt);
        body.appendChild(wrap);
        mountToast(body);
        return body;
      }

      function getVisibleEntries() {
        const kw = (draft.search || '').trim().toLowerCase();
        return draft.entries.filter((entry) => {
          if (draft.folderFilter && entry.folder !== draft.folderFilter) {
            return false;
          }
          if (!kw) return true;
          return (
            entry.name.toLowerCase().includes(kw) ||
            entry.url.toLowerCase().includes(kw) ||
            entry.folder.toLowerCase().includes(kw)
          );
        });
      }

      const controls = el('div', 'ql-bookmark-controls');

      const folderSelect = el('select', 'ql-select');
      folderSelect.setAttribute('aria-label', '按文件夹筛选书签');
      const allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = `全部文件夹 (${draft.entries.length})`;
      folderSelect.appendChild(allOpt);
      (draft.folders || []).forEach((folder) => {
        const opt = document.createElement('option');
        opt.value = folder.name;
        opt.textContent = `${folder.name} (${folder.count})`;
        folderSelect.appendChild(opt);
      });
      folderSelect.value = draft.folderFilter || '';

      const searchInput = el('input', 'ql-input');
      searchInput.type = 'search';
      searchInput.placeholder = '搜索书签名称、网址或文件夹...';
      searchInput.setAttribute('aria-label', '搜索书签');
      searchInput.value = draft.search || '';

      controls.appendChild(folderSelect);
      controls.appendChild(searchInput);
      wrap.appendChild(controls);

      const summary = el('div', 'ql-reg-summary');
      const summaryText = el('span', '');
      const toggleAllBtn = el('button', 'ql-btn is-sm', '全选/反选');
      toggleAllBtn.type = 'button';
      summary.appendChild(summaryText);
      summary.appendChild(toggleAllBtn);
      wrap.appendChild(summary);

      const listEl = el('div', 'ql-reg-list');
      wrap.appendChild(listEl);

      let submitBtn = null;

      function updateSummaryAndSubmit() {
        const visible = getVisibleEntries();
        const totalSelected = draft.entries.filter((x) => x.selected).length;
        const skippedNote = draft.skippedCount > 0 ? `，已跳过 ${draft.skippedCount} 项非网页` : '';
        summaryText.textContent = `显示 ${visible.length} / ${draft.entries.length} 个书签（已选 ${totalSelected}${skippedNote}）`;
        if (submitBtn) {
          submitBtn.textContent = `导入所选 (${totalSelected})`;
          submitBtn.disabled = totalSelected === 0;
        }
      }

      function renderBookmarkRows() {
        listEl.textContent = '';
        const visible = getVisibleEntries();
        if (visible.length === 0) {
          const empty = el('div', 'ql-empty');
          empty.appendChild(el('div', 'ql-empty-desc', '当前筛选条件下没有匹配的书签'));
          listEl.appendChild(empty);
          updateSummaryAndSubmit();
          return;
        }

        visible.forEach((entry) => {
          const row = el('div', 'ql-reg-item');

          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.className = 'ql-reg-check';
          checkbox.checked = entry.selected;
          checkbox.setAttribute('aria-label', '选择书签 ' + entry.name);
          checkbox.addEventListener('change', (e) => {
            entry.selected = e.target.checked;
            updateSummaryAndSubmit();
          });

          const fields = el('div', 'ql-reg-fields');

          const nameRow = el('div', 'ql-reg-name-row');
          const iconPreview = el('span', 'ql-reg-icon-badge');
          const badge = protocol.getBadgeInfo(entry.name, entry.url);
          iconPreview.textContent = badge.char;
          iconPreview.style.background = badge.gradient;
          iconPreview.style.color = '#fff';
          iconPreview.style.border = 'none';

          const nameInput = el('input', 'ql-input');
          nameInput.type = 'text';
          nameInput.maxLength = 40;
          nameInput.value = entry.name;
          nameInput.placeholder = '显示名称';
          nameInput.addEventListener('input', (e) => {
            entry.name = e.target.value;
          });
          nameRow.appendChild(iconPreview);
          nameRow.appendChild(nameInput);

          const urlLine = el('div', 'ql-bookmark-url', entry.url);
          urlLine.title = entry.url;

          const meta = el('div', 'ql-reg-meta');
          meta.appendChild(el('span', 'ql-reg-scheme', entry.folder));
          if (entry.exists) {
            meta.appendChild(el('span', 'ql-tag-muted', '已存在'));
          }

          fields.appendChild(nameRow);
          fields.appendChild(urlLine);
          fields.appendChild(meta);

          row.appendChild(checkbox);
          row.appendChild(fields);
          listEl.appendChild(row);
        });

        updateSummaryAndSubmit();
      }

      folderSelect.addEventListener('change', (e) => {
        draft.folderFilter = e.target.value;
        renderBookmarkRows();
      });

      searchInput.addEventListener('input', (e) => {
        draft.search = e.target.value;
        renderBookmarkRows();
      });

      toggleAllBtn.addEventListener('click', () => {
        const visible = getVisibleEntries();
        if (visible.length === 0) return;
        const allSelected = visible.every((x) => x.selected);
        visible.forEach((x) => {
          x.selected = !allSelected;
        });
        renderBookmarkRows();
      });

      const footer = el('div', 'ql-form-footer');
      const reloadBtn = el('button', 'ql-btn is-sm', '重新读取');
      reloadBtn.type = 'button';
      reloadBtn.addEventListener('click', () => {
        runSafe(() => loadBookmarkDraft());
      });

      const rightGroup = el('div', 'ql-form-footer-group');
      const cancelBtn = el('button', 'ql-btn', '取消');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        returnToList();
      });

      submitBtn = el('button', 'ql-btn is-primary', '导入所选');
      submitBtn.type = 'button';
      submitBtn.addEventListener('click', () => {
        const selectedEntries = draft.entries.filter((x) => x.selected);
        if (selectedEntries.length === 0) {
          showToast('请至少勾选一个书签');
          return;
        }
        const chosen = [];
        for (const x of selectedEntries) {
          const captured = resolveCurrentPageCapture({ title: x.name, url: x.url }, protocol);
          if (!captured) {
            showToast(`链接无效（${x.name || x.url}）`);
            return;
          }
          chosen.push({
            name: captured.name,
            url: captured.url,
            iconType: 'auto',
            iconValue: ''
          });
        }
        runSafe(async () => {
          const res = await store.addItemsBatch(chosen);
          state.items = res.items;
          returnToList({ toast: `已导入 ${res.added.length} 个书签` });
        });
      });

      rightGroup.appendChild(cancelBtn);
      rightGroup.appendChild(submitBtn);
      footer.appendChild(reloadBtn);
      footer.appendChild(rightGroup);
      wrap.appendChild(footer);

      renderBookmarkRows();

      body.appendChild(wrap);
      mountToast(body);
      return body;
    }

    function render() {
      itemsHostRef = null;
      layoutBtnRef = null;
      panel.textContent = '';
      panel.appendChild(renderHeader());
      if (state.view === 'form') {
        panel.appendChild(renderFormView());
      } else if (state.view === 'settings') {
        panel.appendChild(renderSettingsView());
      } else if (state.view === 'reg-import') {
        panel.appendChild(renderRegImportView());
      } else if (state.view === 'bookmark-import') {
        panel.appendChild(renderBookmarkImportView());
      } else {
        panel.appendChild(renderListView());
      }
      notifyLock();
    }

    function refreshListInPlace() {
      const needsSearchBar = state.items.length > 0;
      if (!itemsHostRef || needsSearchBar !== hasSearchBarRendered) {
        render();
        return;
      }
      syncLayoutButton(layoutBtnRef);
      renderItemsContainer(itemsHostRef);
    }

    function focusPrimary() {
      if (searchInputRef) {
        searchInputRef.focus();
        return true;
      }
      const firstFocusable = panel.querySelector(
        'input:not([type="hidden"]):not(.ql-hidden), button:not(:disabled), [tabindex]:not([tabindex="-1"])'
      );
      if (firstFocusable) {
        firstFocusable.focus();
        return true;
      }
      return false;
    }

    function canDismissOnEscape() {
      return !state.pinned && !state.filePicking && state.view === 'list' && !state.search.trim();
    }

    function handleEscape() {
      if (state.view !== 'list') {
        returnToList({ resetActiveIndex: true, focus: true });
        return true;
      }
      if (state.search.trim()) {
        state.search = '';
        state.activeIndex = 0;
        render();
        focusPrimary();
        return true;
      }
      return false;
    }

    function onPanelKeydown(e) {
      if (e.key === 'Escape' && handleEscape()) {
        e.stopPropagation();
      }
    }
    panel.addEventListener('keydown', onPanelKeydown);

    async function init() {
      try {
        const data = await store.loadAll();
        state.items = data.items;
        state.settings = data.settings;
        state.faviconGranted = Boolean(data.faviconGranted);
        if (supportsOptionalFaviconSetting()) {
          const liveGranted = await queryFaviconPermission();
          state.faviconGranted = liveGranted;
          if (liveGranted !== Boolean(data.faviconGranted)) {
            await store.setFaviconPermissionGranted(liveGranted);
          }
          if (!liveGranted && state.settings.autoFavicon) {
            state.settings = await store.saveSettings({ autoFavicon: false });
          }
        }
        if (hasPageProvider) {
          await resolveLiveCurrentPage();
        }
        notifySettings();
        if (state.view === 'bookmark-import') {
          if (mode === 'dock') {
            state.view = 'list';
          } else {
            const hasBookmarkPerm = await queryBookmarksPermission();
            if (hasBookmarkPerm) {
              await loadBookmarkDraft();
            } else {
              state.bookmarkDraft = createEmptyBookmarkDraft(true);
              render();
            }
          }
        } else {
          render();
        }
        if (typeof opts.onReady === 'function') {
          opts.onReady();
        }
        if (mode === 'popup' && !didPopupAutoFocus && searchInputRef) {
          didPopupAutoFocus = true;
          setTimeout(() => searchInputRef && searchInputRef.focus(), 20);
        }
      } catch (err) {
        render();
        if (typeof opts.onReady === 'function') {
          opts.onReady();
        }
        showToast((err && err.message) || '读取配置失败');
      }
    }

    const unsubscribe = store.onChange((data) => {
      if (!data || typeof data !== 'object') return;
      const itemsChanged = Object.prototype.hasOwnProperty.call(data, 'items');
      const settingsChanged = Object.prototype.hasOwnProperty.call(data, 'settings');
      const faviconGrantedChanged = Object.prototype.hasOwnProperty.call(data, 'faviconGranted');
      const prevLayout = state.settings && state.settings.layout;
      const prevAutoFavicon = Boolean(state.settings && state.settings.autoFavicon);
      const prevFaviconGranted = Boolean(state.faviconGranted);

      if (itemsChanged) {
        state.items = data.items;
      }
      if (settingsChanged) {
        state.settings = data.settings;
        notifySettings();
      }
      if (faviconGrantedChanged) {
        state.faviconGranted = Boolean(data.faviconGranted);
      }
      const layoutChanged = settingsChanged && state.settings.layout !== prevLayout;
      const faviconDisplayChanged =
        (settingsChanged && Boolean(state.settings.autoFavicon) !== prevAutoFavicon) ||
        (faviconGrantedChanged && Boolean(state.faviconGranted) !== prevFaviconGranted);
      if (state.view === 'list' && (itemsChanged || layoutChanged || faviconDisplayChanged)) {
        refreshListInPlace();
      } else if (state.view === 'settings' && faviconDisplayChanged) {
        render();
      } else if (
        state.view === 'bookmark-import' &&
        itemsChanged &&
        state.bookmarkDraft &&
        Array.isArray(state.bookmarkDraft.entries)
      ) {
        const existingUrls = new Set(state.items.map((x) => x.url.toLowerCase()));
        state.bookmarkDraft.entries.forEach((entry) => {
          entry.exists = existingUrls.has(entry.url.toLowerCase());
        });
        render();
      }
    });

    init();

    return {
      handleEscape,
      focusPrimary,
      canDismissOnEscape,
      destroy() {
        unsubscribe();
        panel.removeEventListener('keydown', onPanelKeydown);
        window.removeEventListener('dragend', resetFileDragOverlay);
        window.removeEventListener('drop', resetFileDragOverlay);
        regFileInput.remove();
        panel.remove();
      },
      getSettings() {
        return state.settings;
      }
    };
  }

  global.QLDock = global.QLDock || {};
  global.QLDock.mountPanel = mountPanel;
  global.QLDock.resolveAutoFaviconUrl = resolveAutoFaviconUrl;
  global.QLDock.supportsOptionalFaviconSetting = supportsOptionalFaviconSetting;
  global.QLDock.supportsBookmarkImport = supportsBookmarkImport;
  global.QLDock.resolveCurrentPageCapture = resolveCurrentPageCapture;
  global.QLDock.flattenBookmarkTree = flattenBookmarkTree;
  global.QLDock.scoreShortcutItem = scoreShortcutItem;
  global.QLDock.filterAndRankItems = filterAndRankItems;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      mountPanel,
      resolveAutoFaviconUrl,
      supportsOptionalFaviconSetting,
      supportsBookmarkImport,
      resolveCurrentPageCapture,
      flattenBookmarkTree,
      scoreShortcutItem,
      filterAndRankItems
    };
  }
})(globalThis);
