(function (global) {
  'use strict';

  const QUICK_EMOJIS = ['💻', '📝', '🎮', '💬', '🎵', '📂', '⚡', '🔧', '🌐', '📧'];
  const FORM_DRAFT_STORAGE_PREFIX = 'qldock_form_draft_v1_';
  const FORM_DRAFT_TTL_MS = 10 * 60 * 1000;

  function normalizeFormDraft(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const iconType =
      raw.iconType === 'emoji' || raw.iconType === 'image' || raw.iconType === 'auto'
        ? raw.iconType
        : 'auto';
    const rawIconDraft = raw.iconDraft && typeof raw.iconDraft === 'object' ? raw.iconDraft : {};
    return {
      name: typeof raw.name === 'string' ? raw.name : '',
      url: typeof raw.url === 'string' ? raw.url : '',
      iconType,
      iconDraft: {
        emoji: typeof rawIconDraft.emoji === 'string' ? rawIconDraft.emoji : '',
        image: typeof rawIconDraft.image === 'string' ? rawIconDraft.image : ''
      }
    };
  }

  function pruneExpiredFormDrafts(storage, now) {
    if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') return;
    const current = typeof now === 'number' ? now : Date.now();
    const expiredKeys = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (typeof key !== 'string' || !key.startsWith(FORM_DRAFT_STORAGE_PREFIX)) continue;
      let isExpired = false;
      try {
        const parsed = JSON.parse(storage.getItem(key));
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          typeof parsed.createdAt !== 'number' ||
          !Number.isFinite(parsed.createdAt) ||
          current - parsed.createdAt > FORM_DRAFT_TTL_MS
        ) {
          isExpired = true;
        }
      } catch (_) {
        isExpired = true;
      }
      if (isExpired) {
        expiredKeys.push(key);
      }
    }
    for (let i = 0; i < expiredKeys.length; i++) {
      try {
        storage.removeItem(expiredKeys[i]);
      } catch (_) {
        // 忽略单个键清理异常
      }
    }
  }

  function saveFormDraftToStorage(draft) {
    const normalized = normalizeFormDraft(draft);
    if (!normalized) return null;
    try {
      const storage = global.localStorage;
      if (!storage || typeof storage.setItem !== 'function') return null;
      const now = Date.now();
      pruneExpiredFormDrafts(storage, now);
      const draftId = now.toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      storage.setItem(
        FORM_DRAFT_STORAGE_PREFIX + draftId,
        JSON.stringify(Object.assign({ createdAt: now }, normalized))
      );
      return draftId;
    } catch (_) {
      return null;
    }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  const SYMBOLIC_ICON_PATHS = {
    sun: [
      { tag: 'circle', attrs: { cx: '8', cy: '8', r: '3' } },
      { tag: 'path', attrs: { d: 'M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1' } }
    ],
    moon: [
      { tag: 'path', attrs: { d: 'M13.2 9.9A5.6 5.6 0 0 1 6.1 2.8a5.8 5.8 0 1 0 7.1 7.1z' } }
    ],
    back: [
      { tag: 'path', attrs: { d: 'M10 3.2L5.2 8 10 12.8' } }
    ],
    pin: [
      { tag: 'path', attrs: { d: 'M5.5 2.5h5l-.8 3.6 2 1.9v1.2H4.3V8l2-1.9-.8-3.6zM8 9.2v4.3' } }
    ],
    settings: [
      { tag: 'path', attrs: { d: 'M2.2 4.5h3.2M9.4 4.5h4.4M2.2 11.5h6.4M12.6 11.5h1.2' } },
      { tag: 'circle', attrs: { cx: '7.4', cy: '4.5', r: '1.8' } },
      { tag: 'circle', attrs: { cx: '10.6', cy: '11.5', r: '1.8' } }
    ],
    plus: [
      { tag: 'path', attrs: { d: 'M8 3.2v9.6M3.2 8h9.6' } }
    ],
    dock: [
      { tag: 'rect', attrs: { x: '2', y: '2.5', width: '12', height: '11', rx: '2' } },
      { tag: 'path', attrs: { d: 'M10.5 2.5v11' } }
    ],
    hover: [
      { tag: 'path', attrs: { d: 'M3.5 2.5l8.8 4.4-3.7 1.3-1.3 3.7-3.8-9.4z' } }
    ],
    palette: [
      { tag: 'circle', attrs: { cx: '8', cy: '8', r: '5.5' } },
      { tag: 'path', attrs: { d: 'M8 2.5v11a5.5 5.5 0 0 0 0-11z', fill: 'currentColor', stroke: 'none' } }
    ],
    globe: [
      { tag: 'circle', attrs: { cx: '8', cy: '8', r: '5.5' } },
      { tag: 'path', attrs: { d: 'M2.7 8h10.6M8 2.5c1.6 1.5 2.4 3.4 2.4 5.5S9.6 12 8 13.5C6.4 12 5.6 10.1 5.6 8S6.4 4 8 2.5z' } }
    ],
    link: [
      { tag: 'path', attrs: { d: 'M6.5 9.5l3-3M5.3 11.4l-1 1a2.5 2.5 0 0 1-3.5-3.5l1.6-1.6a2.5 2.5 0 0 1 3.5 0M10.7 4.6l1-1a2.5 2.5 0 0 1 3.5 3.5l-1.6 1.6a2.5 2.5 0 0 1-3.5 0' } }
    ],
    eye: [
      { tag: 'path', attrs: { d: 'M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z' } },
      { tag: 'circle', attrs: { cx: '8', cy: '8', r: '1.8' } }
    ],
    backup: [
      { tag: 'path', attrs: { d: 'M2.5 9.8v2.5a1.2 1.2 0 0 0 1.2 1.2h8.6a1.2 1.2 0 0 0 1.2-1.2V9.8M8 2.5v7.2M5.2 6.9L8 9.7l2.8-2.8' } }
    ],
    bookmark: [
      { tag: 'path', attrs: { d: 'M4 2.5h8a1 1 0 0 1 1 1v10.2l-5-3.2-5 3.2V3.5a1 1 0 0 1 1-1z' } }
    ]
  };

  function createSymbolicIcon(name, fallbackText) {
    if (typeof document.createElementNS === 'function' && SYMBOLIC_ICON_PATHS[name]) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('class', 'ql-sym-icon');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.5');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      SYMBOLIC_ICON_PATHS[name].forEach((shape) => {
        const node = document.createElementNS(ns, shape.tag);
        Object.keys(shape.attrs).forEach((k) => {
          node.setAttribute(k, shape.attrs[k]);
        });
        svg.appendChild(node);
      });
      return svg;
    }
    const span = el('span', 'ql-sym-icon', fallbackText || '');
    span.setAttribute('aria-hidden', 'true');
    return span;
  }

  function isDarkEffective(theme) {
    if (theme === 'dark') return true;
    if (theme === 'light') return false;
    try {
      return Boolean(
        typeof global.matchMedia === 'function' &&
          global.matchMedia('(prefers-color-scheme: dark)').matches
      );
    } catch (_) {
      return false;
    }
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
        img.src = typeof reader.result === 'string' ? reader.result : '';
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

  /**
   * @param {QLDockPermissionsLike | null} [permissionsApi]
   * @returns {boolean}
   */
  function hasDirectFaviconPermissionApi(permissionsApi) {
    const perms =
      permissionsApi !== undefined
        ? permissionsApi
        : (global.chrome && global.chrome.permissions) || null;
    return Boolean(
      perms &&
        typeof perms.contains === 'function' &&
        typeof perms.request === 'function'
    );
  }

  /**
   * @param {QLDockRuntimeLike | null} [runtime]
   * @returns {boolean}
   */
  function supportsOptionalFaviconSetting(runtime) {
    const rt =
      runtime !== undefined
        ? runtime
        : (global.chrome && global.chrome.runtime) || (global.browser && global.browser.runtime) || null;
    return getFaviconManifestCapability(rt).optional;
  }

  /**
   * @param {string} rawUrl
   * @param {QLDockProtocolApi} protocol
   * @param {QLDockRuntimeLike | null} [runtime]
   * @param {QLDockFaviconOptions} [options]
   * @returns {string | null}
   */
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

  function resolveCurrentPageCapture(rawPage, protocol) {
    const unsupportedReason = '当前页面不支持保存（仅支持 http/https 网页）';
    if (!rawPage || typeof rawPage !== 'object' || !protocol || typeof protocol.validateUrl !== 'function') {
      return { capturable: false, name: '', url: '', host: '', reason: unsupportedReason };
    }
    const rawUrl = typeof rawPage.url === 'string' ? rawPage.url.trim() : '';
    if (!rawUrl) {
      return { capturable: false, name: '', url: '', host: '', reason: unsupportedReason };
    }
    const check = protocol.validateUrl(rawUrl);
    if (!check.valid || check.kind !== 'web') {
      return { capturable: false, name: '', url: '', host: '', reason: unsupportedReason };
    }
    let host = '';
    try {
      host = new URL(check.url).hostname || '';
    } catch (_) {
      return { capturable: false, name: '', url: '', host: '', reason: unsupportedReason };
    }
    const rawTitle = typeof rawPage.title === 'string' ? rawPage.title.trim() : '';
    const name = (rawTitle || host || check.url).slice(0, 40);
    return {
      capturable: true,
      name,
      url: check.url,
      host,
      reason: ''
    };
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
  const FRECENCY_MAX_BONUS = 450;
  const FRECENCY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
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

  let dpBufA = new Int32Array(256);
  let dpBufB = new Int32Array(256);

  function ensureDpBuffers(size) {
    if (dpBufA.length < size) {
      let cap = dpBufA.length;
      while (cap < size) cap *= 2;
      dpBufA = new Int32Array(cap);
      dpBufB = new Int32Array(cap);
    }
  }

  function isSubsequence(text, query) {
    const qLen = query.length;
    const tLen = text.length;
    if (qLen === 0) return true;
    if (qLen > tLen) return false;
    let qi = 0;
    let qCh = query.charCodeAt(0);
    for (let ti = 0; ti < tLen; ti++) {
      if (text.charCodeAt(ti) === qCh) {
        qi++;
        if (qi === qLen) return true;
        qCh = query.charCodeAt(qi);
      }
    }
    return false;
  }

  function findBestSubsequence(lowerText, compactQuery, boundaries, requireBoundary) {
    const m = compactQuery.length;
    const n = lowerText.length;
    if (m === 0 || m > n) return null;

    ensureDpBuffers(n);
    let prevBest = dpBufA;
    let curBest = dpBufB;

    const firstCh = compactQuery.charCodeAt(0);
    let hasMatch = false;
    for (let i = 0; i < n; i++) {
      if (lowerText.charCodeAt(i) === firstCh && (!requireBoundary || boundaries[i])) {
        prevBest[i] = i;
        hasMatch = true;
      } else {
        prevBest[i] = -1;
      }
    }
    if (!hasMatch) return null;

    for (let k = 1; k < m; k++) {
      const ch = compactQuery.charCodeAt(k);
      let prefixBest = -1;
      hasMatch = false;
      for (let i = 0; i < n; i++) {
        let val = -1;
        if (lowerText.charCodeAt(i) === ch) {
          if (requireBoundary) {
            if (i > 0 && prevBest[i - 1] !== -1) {
              val = prevBest[i - 1];
            }
            if (boundaries[i] && prefixBest !== -1 && prefixBest > val) {
              val = prefixBest;
            }
          } else if (prefixBest !== -1) {
            val = prefixBest;
          }
          if (val !== -1) {
            hasMatch = true;
          }
        }
        curBest[i] = val;
        if (prevBest[i] > prefixBest) {
          prefixBest = prevBest[i];
        }
      }
      if (!hasMatch) return null;
      const tmp = prevBest;
      prevBest = curBest;
      curBest = tmp;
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
    if (!isSubsequence(lowerText, compactQuery)) {
      return 0;
    }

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

  /**
   * @param {QLDockUsageRecord | null | undefined} record
   * @param {number} [nowMs]
   * @returns {number}
   */
  function computeFrecencyBonus(record, nowMs) {
    if (!record || typeof record !== 'object') return 0;
    const count = Math.floor(Number(record.count));
    if (!Number.isFinite(count) || count < 1) return 0;
    const rawTs = record.lastUsedAt;
    const lastUsedMs =
      typeof rawTs === 'number'
        ? rawTs
        : typeof rawTs === 'string' && rawTs.trim()
        ? Date.parse(rawTs)
        : rawTs instanceof Date
        ? rawTs.getTime()
        : NaN;
    if (!Number.isFinite(lastUsedMs)) return 0;

    const effectiveNow = Number.isFinite(nowMs) ? nowMs : Date.now();
    const elapsedMs = Math.max(0, effectiveNow - lastUsedMs);
    const freqLog = Math.log1p(count);
    const freqFactor = freqLog / (freqLog + 2);
    const recencyDecay = Math.pow(0.5, elapsedMs / FRECENCY_HALF_LIFE_MS);
    return FRECENCY_MAX_BONUS * freqFactor * recencyDecay;
  }

  function resolveUsageRecord(item, usageRecordOrMap) {
    if (!usageRecordOrMap || typeof usageRecordOrMap !== 'object') return null;
    if (
      typeof usageRecordOrMap.count === 'number' &&
      (typeof usageRecordOrMap.lastUsedAt === 'string' ||
        typeof usageRecordOrMap.lastUsedAt === 'number' ||
        usageRecordOrMap.lastUsedAt instanceof Date)
    ) {
      return usageRecordOrMap;
    }
    if (
      item &&
      typeof item.id === 'string' &&
      Object.prototype.hasOwnProperty.call(usageRecordOrMap, item.id)
    ) {
      return usageRecordOrMap[item.id];
    }
    return null;
  }

  /**
   * @param {QLDockItem} item
   * @param {string} query
   * @param {QLDockUsageRecord | Record<string, QLDockUsageRecord> | null} [usageRecordOrMap]
   * @param {number} [nowMs]
   * @returns {number}
   */
  function scoreShortcutItem(item, query, usageRecordOrMap, nowMs) {
    if (!item || typeof query !== 'string') return 0;
    const trimmed = query.trim();
    if (!trimmed) return 0;
    const normalizedQuery = trimmed.replace(/\s+/g, ' ').toLowerCase();
    const compactQuery = trimmed.replace(/\s+/g, '').toLowerCase();
    if (!compactQuery) return 0;

    const nameScore = scoreSearchField(item.name, normalizedQuery, compactQuery);
    let baseScore = nameScore;
    if (nameScore < SEARCH_TIER_EXACT) {
      const rawUrlScore = scoreSearchField(item.url, normalizedQuery, compactQuery);
      const urlScore = rawUrlScore > 0 ? Math.max(1, rawUrlScore - SEARCH_URL_PENALTY) : 0;
      if (urlScore > baseScore) baseScore = urlScore;
    }
    if (baseScore <= 0) return 0;

    const usageRecord = resolveUsageRecord(item, usageRecordOrMap);
    return baseScore + computeFrecencyBonus(usageRecord, nowMs);
  }

  /**
   * @param {QLDockItem[]} items
   * @param {string} query
   * @param {Record<string, QLDockUsageRecord> | null} [usageMap]
   * @param {number} [nowMs]
   * @returns {QLDockItem[]}
   */
  function filterAndRankItems(items, query, usageMap, nowMs) {
    if (!Array.isArray(items)) return [];
    const trimmed = typeof query === 'string' ? query.trim() : '';
    if (!trimmed) return items;

    const normalizedQuery = trimmed.replace(/\s+/g, ' ').toLowerCase();
    const compactQuery = trimmed.replace(/\s+/g, '').toLowerCase();
    if (!compactQuery) return items;

    const hasUsageMap = Boolean(usageMap && typeof usageMap === 'object');
    const effectiveNow = hasUsageMap ? (Number.isFinite(nowMs) ? nowMs : Date.now()) : 0;
    const scored = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const nameScore = scoreSearchField(item.name, normalizedQuery, compactQuery);
      let baseScore = nameScore;
      if (nameScore < SEARCH_TIER_EXACT) {
        const rawUrlScore = scoreSearchField(item.url, normalizedQuery, compactQuery);
        const urlScore = rawUrlScore > 0 ? Math.max(1, rawUrlScore - SEARCH_URL_PENALTY) : 0;
        if (urlScore > baseScore) baseScore = urlScore;
      }
      if (baseScore > 0) {
        const usageRecord =
          hasUsageMap && typeof item.id === 'string' && Object.prototype.hasOwnProperty.call(usageMap, item.id)
            ? usageMap[item.id]
            : null;
        const score = baseScore + (usageRecord ? computeFrecencyBonus(usageRecord, effectiveNow) : 0);
        scored.push({ item, score, index: i });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.map((entry) => entry.item);
  }

  let panelInstanceCounter = 0;

  /**
   * @param {HTMLElement} container
   * @param {QLDockPanelOptions} [options]
   * @returns {QLDockPanelApi}
   */
  function mountPanel(container, options) {
    const opts = options || {};
    const mode = opts.mode || 'dock'; // 'dock' | 'popup' | 'tab'
    const currentHostname = typeof opts.currentHostname === 'string' ? opts.currentHostname.trim() : '';
    const store = global.QLDock.store;
    const protocol = global.QLDock.protocol;
    const regParser = global.QLDock.regParser;
    const MAX_REG_FILE_BYTES = 5 * 1024 * 1024;
    const panelUid = 'ql-panel-' + (++panelInstanceCounter);
    const listboxId = panelUid + '-listbox';

    const initialView =
      opts.initialView === 'settings' || opts.initialView === 'form' ? opts.initialView : 'list';
    const initialEditingId =
      initialView === 'form' &&
      typeof opts.initialEditingId === 'string' &&
      opts.initialEditingId.trim()
        ? opts.initialEditingId.trim()
        : null;
    const initialFormDraft =
      initialView === 'form' ? normalizeFormDraft(opts.initialFormDraft) : null;

    let state = {
      items: [],
      settings: Object.assign({}, store.DEFAULT_SETTINGS),
      faviconGranted: false,
      usage: {},
      view: initialView,
      editingId: initialEditingId,
      formDraft: initialFormDraft,
      confirmDelete: false,
      search: '',
      activeIndex: 0,
      pinned: false,
      filePicking: false,
      searchFocused: false,
      regDraft: null, // { skippedKeys, entries: [{ selected, name, url, scope, exists, iconType, iconValue }] }
      toast: ''
    };

    let toastTimer = null;
    let itemsHostRef = null;
    let layoutBtnRef = null;
    let themeBtnRef = null;
    let subtitleRef = null;
    let searchInputRef = null;
    let hasSearchBarRendered = false;
    let didPopupAutoFocus = false;
    let draggedItemId = null;
    let fileDragDepth = 0;
    const canCaptureCurrentPage = mode !== 'tab' && typeof opts.getCurrentPage === 'function';
    let currentPageState = {
      resolved: false,
      capturable: false,
      name: '',
      url: '',
      host: '',
      reason: '当前页面不支持保存（仅支持 http/https 网页）'
    };
    let pageResolveSeq = 0;
    let isDestroyed = false;
    let captureBtnRefs = [];
    let footerMetaRef = null;
    let formFillMetaRef = null;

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
      const target = /** @type {HTMLInputElement} */ (e.target);
      const file = target.files && target.files[0];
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

    function openInTabForFileAction(targetView, handoff) {
      if (global.chrome && global.chrome.tabs && global.chrome.runtime && global.chrome.runtime.getURL) {
        const params = new URLSearchParams();
        params.set('tab', '1');
        params.set('view', targetView || 'settings');
        if (handoff && typeof handoff === 'object') {
          if (typeof handoff.editingId === 'string' && handoff.editingId.trim()) {
            params.set('edit', handoff.editingId.trim());
          }
          if (handoff.draft && typeof handoff.draft === 'object') {
            const draftId = saveFormDraftToStorage(handoff.draft);
            if (draftId) {
              params.set('draft', draftId);
            }
          }
        }
        const url = global.chrome.runtime.getURL('popup/popup.html') + '?' + params.toString();
        global.chrome.tabs.create({ url, active: true });
        return true;
      }
      return false;
    }

    function openSettingsTabViaBackground(targetView) {
      return new Promise((resolve) => {
        try {
          if (!global.chrome || !global.chrome.runtime || typeof global.chrome.runtime.sendMessage !== 'function') {
            resolve(false);
            return;
          }
          global.chrome.runtime.sendMessage(
            {
              type: 'QLDOCK_OPEN_SETTINGS_TAB',
              view: targetView || 'settings'
            },
            (resp) => {
              if (global.chrome.runtime && global.chrome.runtime.lastError) {
                resolve(false);
                return;
              }
              resolve(Boolean(resp && resp.ok));
            }
          );
        } catch (_) {
          resolve(false);
        }
      });
    }

    function triggerFilePicker(inputEl, targetView, handoff) {
      if (mode === 'popup') {
        if (openInTabForFileAction(targetView, handoff)) {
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

    function notifyRender() {
      if (typeof opts.onRender === 'function') {
        opts.onRender();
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
      state.formDraft = null;
      state.confirmDelete = false;
      state.regDraft = null;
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

    function syncThemeButton(btn) {
      if (!btn) return;
      const darkNow = isDarkEffective(state.settings.theme);
      const themeLabel = darkNow ? '切换为浅色主题' : '切换为深色主题';
      btn.textContent = '';
      btn.appendChild(createSymbolicIcon(darkNow ? 'sun' : 'moon', darkNow ? '☀' : '☾'));
      btn.title = themeLabel;
      btn.setAttribute('aria-label', themeLabel);
      btn.setAttribute('aria-pressed', String(darkNow));
    }

    function syncSubtitle() {
      if (!subtitleRef || state.view !== 'list') return;
      subtitleRef.textContent =
        state.items.length > 0 ? `共 ${state.items.length} 项快捷启动` : '快捷启动坞';
    }

    function syncCaptureControls() {
      if (isDestroyed) return;
      captureBtnRefs.forEach((entry) => {
        const btn = entry.btn;
        if (!currentPageState.resolved) {
          btn.disabled = false;
          btn.title = entry.defaultTitle;
        } else if (currentPageState.capturable) {
          btn.disabled = false;
          btn.title = entry.defaultTitle + '：' + currentPageState.name;
        } else {
          btn.disabled = true;
          btn.title = currentPageState.reason || '当前页面不支持保存（仅支持 http/https 网页）';
        }
      });
      if (footerMetaRef) {
        if (!currentPageState.resolved) {
          footerMetaRef.textContent = '当前网页';
          footerMetaRef.title = '';
        } else if (currentPageState.capturable) {
          footerMetaRef.textContent = currentPageState.host || currentPageState.name;
          footerMetaRef.title = currentPageState.name + '\n' + currentPageState.url;
        } else {
          footerMetaRef.textContent = '当前页不支持保存';
          footerMetaRef.title = currentPageState.reason;
        }
      }
      if (formFillMetaRef) {
        if (!currentPageState.resolved) {
          formFillMetaRef.textContent = '快速填入当前浏览网页';
        } else if (currentPageState.capturable) {
          formFillMetaRef.textContent = '当前页：' + (currentPageState.host || currentPageState.name);
        } else {
          formFillMetaRef.textContent = '当前页面不支持保存（仅支持 http/https 网页）';
        }
      }
    }

    function registerCaptureButton(btn, defaultTitle) {
      captureBtnRefs.push({ btn, defaultTitle });
      return btn;
    }

    async function resolveLiveCurrentPage() {
      if (!canCaptureCurrentPage) {
        currentPageState = {
          resolved: true,
          capturable: false,
          name: '',
          url: '',
          host: '',
          reason: '当前页面不支持保存（仅支持 http/https 网页）'
        };
        syncCaptureControls();
        return currentPageState;
      }
      const seq = ++pageResolveSeq;
      let raw = null;
      try {
        raw = await Promise.resolve(opts.getCurrentPage());
      } catch (_) {
        raw = null;
      }
      const info = resolveCurrentPageCapture(raw, protocol);
      if (isDestroyed || seq !== pageResolveSeq) {
        return Object.assign({ resolved: true }, info);
      }
      currentPageState = Object.assign({ resolved: true }, info);
      syncCaptureControls();
      return currentPageState;
    }

    function refreshCurrentPageStateAsync() {
      if (!canCaptureCurrentPage || isDestroyed) return;
      const seq = ++pageResolveSeq;
      Promise.resolve()
        .then(() => opts.getCurrentPage())
        .then(
          (raw) => {
            if (isDestroyed || seq !== pageResolveSeq) return;
            currentPageState = Object.assign({ resolved: true }, resolveCurrentPageCapture(raw, protocol));
            syncCaptureControls();
          },
          () => {
            if (isDestroyed || seq !== pageResolveSeq) return;
            currentPageState = Object.assign({ resolved: true }, resolveCurrentPageCapture(null, protocol));
            syncCaptureControls();
          }
        );
    }

    async function handleSaveCurrentPage() {
      const page = await resolveLiveCurrentPage();
      if (!page.capturable) {
        showToast(page.reason || '当前页面不支持保存');
        return;
      }
      const duplicate = state.items.some((x) => x.url.toLowerCase() === page.url.toLowerCase());
      if (duplicate) {
        showToast('当前页面已在快捷方式列表中');
        return;
      }
      const res = await store.addItem({
        name: page.name,
        url: page.url,
        iconType: 'auto',
        iconValue: ''
      });
      state.items = res.items;
      clearStaleSearch();
      refreshListInPlace();
      showToast('已保存当前页：' + page.name);
    }

    function createThemeToggleButton() {
      const themeBtn = el('button', 'ql-icon-btn');
      themeBtn.type = 'button';
      themeBtn.setAttribute('data-role', 'theme-toggle');
      themeBtn.setAttribute('data-focus-key', 'header-theme');
      syncThemeButton(themeBtn);
      themeBtn.addEventListener('click', () => {
        runSafe(async () => {
          const nextTheme = isDarkEffective(state.settings.theme) ? 'light' : 'dark';
          state.settings = await store.saveSettings({ theme: nextTheme });
          notifySettings();
          syncThemeButton(themeBtnRef);
          if (state.view === 'settings') {
            render();
          }
        });
      });
      themeBtnRef = themeBtn;
      return themeBtn;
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

    function finishAfterLaunch(item, triggerEl) {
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
      if (mode === 'dock' && !state.pinned && triggerEl && typeof triggerEl.blur === 'function') {
        triggerEl.blur();
      }
      showToast('正在打开 ' + item.name + '...');
      if (typeof opts.onLaunched === 'function') {
        opts.onLaunched(item);
      }
    }

    function recordItemUsage(item) {
      if (!item || typeof item.id !== 'string' || !item.id || typeof store.recordUsage !== 'function') {
        return;
      }
      const nowMs = Date.now();
      const prev =
        state.usage && Object.prototype.hasOwnProperty.call(state.usage, item.id)
          ? state.usage[item.id]
          : null;
      const nextCount = (prev && Number.isFinite(prev.count) ? prev.count : 0) + 1;
      state.usage = Object.assign({}, state.usage, {
        [item.id]: {
          count: nextCount,
          lastUsedAt: new Date(nowMs).toISOString()
        }
      });
      try {
        Promise.resolve(store.recordUsage(item.id, nowMs)).catch(() => {});
      } catch (_) {}
    }

    async function handleLaunch(item, triggerEl) {
      try {
        const check = protocol.validateUrl(item.url);
        if (!check.valid) {
          showToast('打开失败：' + check.reason);
          return;
        }
        // 默认“原页静默直连”模式：在网页边缘点击自定义协议时直接于当前页拉起，绝不新开标签页
        if (check.kind === 'custom' && mode === 'dock' && state.settings.launchMode !== 'relay') {
          triggerDirectProtocolInPage(check.url);
          recordItemUsage(item);
          finishAfterLaunch(item, triggerEl);
          return;
        }
        await store.openLink(item);
        recordItemUsage(item);
        finishAfterLaunch(item, triggerEl);
      } catch (err) {
        showToast('打开失败：' + (err && err.message ? err.message : '未知错误'));
      }
    }

    function renderHeader() {
      const header = el('div', 'ql-header');
      const startSlot = el('div', 'ql-header-start');
      const centerSlot = el('div', 'ql-header-center');
      const actions = el('div', 'ql-header-actions');

      const titleText =
        state.view === 'form'
          ? state.editingId
            ? '编辑快捷方式'
            : '新增快捷方式'
          : state.view === 'settings'
          ? '面板设置'
          : state.view === 'reg-import'
          ? '从 .reg 批量导入'
          : 'QuickLaunch';

      const subtitleText =
        state.view === 'form'
          ? state.editingId
            ? '修改协议或图标'
            : '新建启动条目'
          : state.view === 'settings'
          ? '偏好与数据管理'
          : state.view === 'reg-import'
          ? '批量协议预览'
          : state.items.length > 0
          ? `共 ${state.items.length} 项快捷启动`
          : '快捷启动坞';

      const brand = el('div', 'ql-brand');
      brand.appendChild(el('span', 'ql-brand-title', titleText));
      centerSlot.appendChild(brand);

      const subtitle = el('div', 'ql-header-subtitle', subtitleText);
      subtitleRef = subtitle;
      centerSlot.appendChild(subtitle);

      if (state.view !== 'list') {
        const backBtn = el('button', 'ql-icon-btn');
        backBtn.type = 'button';
        backBtn.title = '返回';
        backBtn.setAttribute('aria-label', '返回');
        backBtn.setAttribute('data-focus-key', 'header-back');
        backBtn.appendChild(createSymbolicIcon('back', '←'));
        backBtn.addEventListener('click', () => {
          returnToList();
        });
        startSlot.appendChild(backBtn);
        actions.appendChild(createThemeToggleButton());
      } else {
        const layoutBtn = el('button', 'ql-icon-btn');
        layoutBtn.type = 'button';
        layoutBtn.setAttribute('data-focus-key', 'header-layout');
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
        startSlot.appendChild(layoutBtn);
        startSlot.appendChild(createThemeToggleButton());

        if (mode === 'dock') {
          const pinLabel = state.pinned ? '取消固定面板' : '固定展开面板';
          const pinBtn = el('button', 'ql-icon-btn' + (state.pinned ? ' is-active' : ''));
          pinBtn.type = 'button';
          pinBtn.title = pinLabel;
          pinBtn.setAttribute('aria-label', pinLabel);
          pinBtn.setAttribute('aria-pressed', String(state.pinned));
          pinBtn.setAttribute('data-focus-key', 'header-pin');
          pinBtn.appendChild(createSymbolicIcon('pin', '📌'));
          pinBtn.addEventListener('click', () => {
            state.pinned = !state.pinned;
            render();
          });
          actions.appendChild(pinBtn);
        }

        const settingsBtn = el('button', 'ql-icon-btn');
        settingsBtn.type = 'button';
        settingsBtn.title = '设置与备份';
        settingsBtn.setAttribute('aria-label', '设置与备份');
        settingsBtn.setAttribute('data-focus-key', 'header-settings');
        settingsBtn.appendChild(createSymbolicIcon('settings', '⚙'));
        settingsBtn.addEventListener('click', () => {
          state.view = 'settings';
          render();
        });
        actions.appendChild(settingsBtn);

        const addBtn = el('button', 'ql-icon-btn is-primary');
        addBtn.type = 'button';
        addBtn.title = '新增快捷方式';
        addBtn.setAttribute('aria-label', '新增快捷方式');
        addBtn.setAttribute('data-focus-key', 'header-add');
        addBtn.appendChild(createSymbolicIcon('plus', '+'));
        addBtn.addEventListener('click', () => {
          state.view = 'form';
          state.editingId = null;
          state.confirmDelete = false;
          render();
        });
        actions.appendChild(addBtn);
      }

      header.appendChild(startSlot);
      header.appendChild(centerSlot);
      header.appendChild(actions);
      return header;
    }

    let filteredCacheItems = null;
    let filteredCacheSearch = null;
    let filteredCacheUsage = null;
    let filteredCacheResult = [];

    function getFilteredItems() {
      if (
        state.items === filteredCacheItems &&
        state.search === filteredCacheSearch &&
        state.usage === filteredCacheUsage
      ) {
        return filteredCacheResult;
      }
      filteredCacheItems = state.items;
      filteredCacheSearch = state.search;
      filteredCacheUsage = state.usage;
      filteredCacheResult = filterAndRankItems(state.items, state.search, state.usage);
      return filteredCacheResult;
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

    function syncComboboxState(activeOptionId, hasOptions) {
      if (!searchInputRef) return;
      searchInputRef.setAttribute('aria-expanded', hasOptions ? 'true' : 'false');
      if (hasOptions && activeOptionId) {
        searchInputRef.setAttribute('aria-activedescendant', activeOptionId);
      } else if (typeof searchInputRef.removeAttribute === 'function') {
        searchInputRef.removeAttribute('aria-activedescendant');
      }
    }

    function syncActiveItem(shouldScroll) {
      if (!itemsHostRef) {
        syncComboboxState('', false);
        return;
      }
      const nodes = itemsHostRef.querySelectorAll('.ql-row, .ql-card');
      let activeOptionId = '';
      nodes.forEach((node, idx) => {
        const isActive = idx === state.activeIndex;
        node.classList.toggle('is-active', isActive);
        const launchBtn = node.querySelector('.ql-row-launch, .ql-card-launch');
        if (launchBtn) {
          launchBtn.setAttribute('aria-selected', String(isActive));
          if (isActive) {
            launchBtn.setAttribute('aria-current', 'true');
            activeOptionId = launchBtn.id || (typeof launchBtn.getAttribute === 'function' ? launchBtn.getAttribute('id') : '') || '';
          } else if (typeof launchBtn.removeAttribute === 'function') {
            launchBtn.removeAttribute('aria-current');
          }
        }
        if (isActive && shouldScroll && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'nearest' });
        }
      });
      syncComboboxState(activeOptionId, nodes.length > 0);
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
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('aria-controls', listboxId);
        input.setAttribute('data-focus-key', 'search-input');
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
          const key = e.key;
          const isEnter = key === 'Enter';
          const isGrid = state.settings.layout !== 'list';
          const isEmptyInput = input.value.length === 0;
          const isNavKey =
            key === 'ArrowDown' ||
            key === 'ArrowUp' ||
            (isGrid && isEmptyInput && (key === 'ArrowLeft' || key === 'ArrowRight')) ||
            (isEmptyInput && (key === 'Home' || key === 'End'));

          if (!isEnter && !isNavKey) return;

          const matched = getFilteredItems();
          if (matched.length === 0) return;

          if (isEnter) {
            e.preventDefault();
            const targetIdx =
              state.activeIndex >= 0 && state.activeIndex < matched.length ? state.activeIndex : 0;
            handleLaunch(matched[targetIdx]);
            return;
          }

          e.preventDefault();
          state.activeIndex = computeNextActiveIndex(key, matched.length, isGrid);
          syncActiveItem(true);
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

      if (canCaptureCurrentPage && hasSearchBarRendered) {
        const footerBar = el('div', 'ql-list-footer');
        const meta = el('span', 'ql-list-footer-meta', '当前网页');
        footerMetaRef = meta;
        const captureBtn = el('button', 'ql-btn is-sm');
        captureBtn.type = 'button';
        captureBtn.setAttribute('data-action', 'capture-current-page');
        captureBtn.appendChild(createSymbolicIcon('bookmark', '🔖'));
        captureBtn.appendChild(el('span', '', '保存当前页'));
        captureBtn.addEventListener('click', () => {
          runSafe(handleSaveCurrentPage);
        });
        registerCaptureButton(captureBtn, '一键保存当前页');
        footerBar.appendChild(meta);
        footerBar.appendChild(captureBtn);
        frag.appendChild(footerBar);
      }

      return frag;
    }

    function renderShortcutItems(filtered, canDragSort, containerClass, prefix, buildLabelNode) {
      const wrapper = el('div', containerClass);
      wrapper.id = listboxId;
      wrapper.setAttribute('role', 'listbox');
      wrapper.setAttribute('aria-label', '快捷方式列表');
      filtered.forEach((item, idx) => {
        const isActive = idx === state.activeIndex;
        const itemEl = el('div', prefix + (isActive ? ' is-active' : ''));
        if (canDragSort) bindDragSort(itemEl, item.id);

        const launchBtn = el('button', prefix + '-launch');
        launchBtn.type = 'button';
        launchBtn.id = `${panelUid}-option-${idx}`;
        launchBtn.setAttribute('role', 'option');
        launchBtn.setAttribute('aria-selected', String(isActive));
        launchBtn.title = item.name + '\n' + item.url;
        if (isActive) launchBtn.setAttribute('aria-current', 'true');
        launchBtn.addEventListener('click', () => handleLaunch(item, launchBtn));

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
        syncComboboxState('', false);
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
        btns.appendChild(addBtn);
        if (canCaptureCurrentPage) {
          const captureBtn = el('button', 'ql-btn');
          captureBtn.type = 'button';
          captureBtn.setAttribute('data-action', 'capture-current-page');
          captureBtn.appendChild(createSymbolicIcon('bookmark', '🔖'));
          captureBtn.appendChild(el('span', '', '保存当前页'));
          captureBtn.addEventListener('click', () => {
            runSafe(handleSaveCurrentPage);
          });
          registerCaptureButton(captureBtn, '一键保存当前页');
          btns.appendChild(captureBtn);
        }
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
        btns.appendChild(regBtn);
        btns.appendChild(sampleBtn);
        empty.appendChild(btns);
        host.appendChild(empty);
        syncCaptureControls();
        return;
      }

      const kw = state.search.trim().toLowerCase();
      const filtered = getFilteredItems();
      const canDragSort = !kw && filtered.length > 1;

      if (filtered.length === 0) {
        state.activeIndex = -1;
        syncComboboxState('', false);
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
      syncComboboxState(`${panelUid}-option-${state.activeIndex}`, true);
    }

    function renderFormView() {
      const existing = state.editingId
        ? state.items.find((x) => x.id === state.editingId)
        : null;
      const draft = state.formDraft;
      state.formDraft = null;

      let formState = {
        name: draft ? draft.name : existing ? existing.name : '',
        url: draft ? draft.url : existing ? existing.url : '',
        iconType: draft ? draft.iconType : existing ? existing.iconType : 'auto'
      };

      // 按图标类型隔离草稿值，避免切换 Emoji / 图片图标时互相污染
      const iconDraft = {
        emoji: draft
          ? draft.iconDraft.emoji
          : existing && existing.iconType === 'emoji'
          ? existing.iconValue
          : '',
        image: draft
          ? draft.iconDraft.image
          : existing && existing.iconType === 'image'
          ? existing.iconValue
          : ''
      };

      const body = el('div', 'ql-body');
      const form = el('form', 'ql-form');

      if (!existing) {
        if (canCaptureCurrentPage) {
          const fillBanner = el('div', 'ql-form-banner');
          const fillMeta = el('span', 'ql-list-footer-meta', '快速填入当前浏览网页');
          formFillMetaRef = fillMeta;
          const fillBtn = el('button', 'ql-btn is-sm');
          fillBtn.type = 'button';
          fillBtn.setAttribute('data-action', 'fill-current-page');
          fillBtn.appendChild(createSymbolicIcon('bookmark', '🔖'));
          fillBtn.appendChild(el('span', '', '填入当前页'));
          fillBtn.addEventListener('click', () => {
            runSafe(async () => {
              const page = await resolveLiveCurrentPage();
              if (!page.capturable) {
                showToast(page.reason || '当前页面不支持保存');
                return;
              }
              formState.name = page.name;
              formState.url = page.url;
              nameInput.value = page.name;
              urlInput.value = page.url;
              updateUrlBadge();
              showToast('已填入当前页面信息');
            });
          });
          registerCaptureButton(fillBtn, '填入当前页标题与链接');
          fillBanner.appendChild(fillMeta);
          fillBanner.appendChild(fillBtn);
          form.appendChild(fillBanner);
        }

        const regBanner = el('div', 'ql-form-banner');
        regBanner.appendChild(el('span', '', '有导出的 .reg 注册表文件？可一键识别批量导入'));
        const regBtn = el('button', 'ql-btn is-sm', '导入 .reg');
        regBtn.type = 'button';
        regBtn.addEventListener('click', () => {
          openRegImporter('form');
        });
        regBanner.appendChild(regBtn);
        form.appendChild(regBanner);
      }

      const formCard = el('div', 'ql-boxed-list');

      // 名称
      const nameRow = el('div', 'ql-boxed-row');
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
      nameRow.appendChild(nameField);
      formCard.appendChild(nameRow);

      // URL / 自定义协议
      const urlRow = el('div', 'ql-boxed-row');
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
          errorText.classList.add('ql-hidden');
          return;
        }
        const check = protocol.validateUrl(v);
        if (check.valid) {
          const isDuplicate = state.items.some(
            (x) => (!existing || x.id !== existing.id) && x.url.toLowerCase() === check.url.toLowerCase()
          );
          schemeTag.classList.remove('ql-hidden', 'is-error', 'is-warn');
          if (isDuplicate) {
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

      urlInput.addEventListener('input', (e) => {
        formState.url = e.target.value;
        updateUrlBadge();
      });
      updateUrlBadge();
      urlRow.appendChild(urlField);
      formCard.appendChild(urlRow);

      // 图标类型
      const iconRow = el('div', 'ql-boxed-row');
      const iconField = el('div', 'ql-field');
      const iconLabelId = `${panelUid}-form-icon-type-label`;
      const iconLabel = el('label', 'ql-label', '图标样式');
      iconLabel.id = iconLabelId;
      iconField.appendChild(iconLabel);
      const seg = el('div', 'ql-seg');
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-labelledby', iconLabelId);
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
            const target = /** @type {HTMLInputElement} */ (e.target);
            const file = target.files && target.files[0];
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
            triggerFilePicker(fileInput, 'form', {
              editingId: state.editingId,
              draft: {
                name: formState.name,
                url: formState.url,
                iconType: formState.iconType,
                iconDraft: {
                  emoji: iconDraft.emoji,
                  image: iconDraft.image
                }
              }
            });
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
        btn.setAttribute('data-focus-key', `form-icon-type-${t.key}`);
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
      iconRow.appendChild(iconField);
      formCard.appendChild(iconRow);
      form.appendChild(formCard);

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
            if (state.usage && Object.prototype.hasOwnProperty.call(state.usage, existing.id)) {
              const nextUsage = Object.assign({}, state.usage);
              delete nextUsage[existing.id];
              state.usage = nextUsage;
            }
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

      function createGroup(title) {
        const group = el('div', 'ql-group');
        group.appendChild(el('div', 'ql-group-title', title));
        const list = el('div', 'ql-boxed-list');
        group.appendChild(list);
        wrap.appendChild(group);
        return list;
      }

      function createRowHead(iconName, fallbackGlyph, titleText, captionText, labelId) {
        const head = el('div', 'ql-boxed-row-head');
        const iconBox = el('span', 'ql-boxed-row-icon');
        iconBox.setAttribute('aria-hidden', 'true');
        iconBox.appendChild(createSymbolicIcon(iconName, fallbackGlyph));
        head.appendChild(iconBox);

        const textWrap = el('div', 'ql-boxed-row-text');
        const titleEl = el('label', 'ql-label ql-boxed-row-title', titleText);
        if (labelId) {
          titleEl.id = labelId;
        }
        textWrap.appendChild(titleEl);
        if (captionText) {
          textWrap.appendChild(el('span', 'ql-boxed-row-caption', captionText));
        }
        head.appendChild(textWrap);
        return head;
      }

      function addSegRow(listEl, groupKey, iconName, fallbackGlyph, labelText, captionText, optionsList, currentValue, onSelect, isTwo) {
        const row = el('div', 'ql-boxed-row');
        const labelId = `${panelUid}-seg-${groupKey}-label`;
        row.appendChild(createRowHead(iconName, fallbackGlyph, labelText, captionText, labelId));
        const seg = el('div', 'ql-seg' + (isTwo ? ' is-two' : ''));
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-labelledby', labelId);
        optionsList.forEach((opt) => {
          const isSelected = currentValue === opt.value;
          const btn = el('button', 'ql-seg-btn' + (isSelected ? ' is-active' : ''), opt.label);
          btn.type = 'button';
          if (opt.title) btn.title = opt.title;
          btn.setAttribute('aria-pressed', String(isSelected));
          btn.setAttribute('data-focus-key', `seg-${groupKey}-${String(opt.value)}`);
          btn.addEventListener('click', () => {
            runSafe(() => onSelect(opt.value));
          });
          seg.appendChild(btn);
        });
        row.appendChild(seg);
        listEl.appendChild(row);
      }

      function addSwitchRow(listEl, switchKey, iconName, fallbackGlyph, labelText, captionText, checked, onToggle) {
        const row = el('div', 'ql-boxed-row is-inline');
        row.appendChild(createRowHead(iconName, fallbackGlyph, labelText, captionText));
        const sw = el('button', 'ql-switch');
        sw.type = 'button';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(Boolean(checked)));
        sw.setAttribute('aria-label', labelText);
        if (switchKey) {
          sw.setAttribute('data-focus-key', `switch-${switchKey}`);
        }
        sw.appendChild(el('span', 'ql-switch-thumb'));
        sw.addEventListener('click', () => {
          runSafe(() => onToggle(!checked));
        });
        row.appendChild(sw);
        listEl.appendChild(row);
      }

      function createSettingSaver(key) {
        return async (val) => {
          state.settings = await store.saveSettings({ [key]: val });
          notifySettings();
          render();
        };
      }

      // 1. 边缘栏行为
      const dockGroup = createGroup('边缘栏');
      addSegRow(
        dockGroup,
        'side',
        'dock',
        '◫',
        '边缘停靠位置',
        '也可直接上下拖动拉手调整高度',
        [
          { value: 'right', label: '靠右边缘' },
          { value: 'left', label: '靠左边缘' }
        ],
        state.settings.side,
        createSettingSaver('side'),
        true
      );

      addSwitchRow(
        dockGroup,
        'hoverOpen',
        'hover',
        '↗',
        '悬停自动滑出',
        state.settings.hoverOpen ? '鼠标靠近边缘拉手自动展开' : '仅在点击拉手时展开面板',
        state.settings.hoverOpen,
        createSettingSaver('hoverOpen')
      );

      // 2. 外观与图标
      const appearanceGroup = createGroup('外观与图标');
      addSegRow(
        appearanceGroup,
        'theme',
        'palette',
        '◐',
        '主题外观',
        '跟随系统或固定浅色 / 深色风格',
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
        addSegRow(
          appearanceGroup,
          'autoFavicon',
          'globe',
          '🌐',
          '自动显示网页图标',
          '使用浏览器本地缓存的网站图标（按需授权）',
          [
            { value: false, label: '关闭（首字徽章）' },
            {
              value: true,
              label: '开启（自动图标）',
              title:
                (mode === 'popup' || mode === 'dock') && !state.faviconGranted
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
            if (mode === 'dock') {
              const opened = await openSettingsTabViaBackground('settings');
              if (!opened) {
                showToast('无法打开设置页，请刷新当前网页或通过工具栏弹窗授权');
              }
              return;
            }
            if (mode === 'popup') {
              if (openInTabForFileAction('settings')) {
                return;
              }
            }
            if (!hasDirectFaviconPermissionApi()) {
              showToast('当前环境不支持直接申请权限，请在扩展设置页中授权');
              return;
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

      // 3. 协议启动
      const protocolGroup = createGroup('协议启动');
      addSegRow(
        protocolGroup,
        'launchMode',
        'link',
        '⚡',
        '自定义协议打开方式',
        '选择原页静默直连或同源中转页',
        [
          { value: 'direct', label: '原页直连（不开新页）' },
          { value: 'relay', label: '同源中转（自动返回）' }
        ],
        state.settings.launchMode,
        createSettingSaver('launchMode'),
        true
      );

      const resetRow = el('div', 'ql-boxed-row is-inline');
      resetRow.appendChild(
        createRowHead('settings', '↺', '中转页授权记录', '清除后下次拉起将重新引导勾选')
      );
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
      protocolGroup.appendChild(resetRow);

      const resetUsageRow = el('div', 'ql-boxed-row is-inline');
      resetUsageRow.appendChild(
        createRowHead('settings', '↺', '使用频率统计', '清除启动次数与最近使用记录，恢复默认搜索排序')
      );
      const resetUsageBtn = el('button', 'ql-btn is-sm', '重置使用频率统计');
      resetUsageBtn.type = 'button';
      resetUsageBtn.title = '清除所有快捷方式的启动次数与最近使用记录，恢复默认搜索排序';
      resetUsageBtn.addEventListener('click', () => {
        runSafe(async () => {
          state.usage = await store.clearUsage();
          showToast('已重置使用频率统计');
        });
      });
      resetUsageRow.appendChild(resetUsageBtn);
      protocolGroup.appendChild(resetUsageRow);

      // 4. 当前网站隐藏与黑名单管理
      if (currentHostname || (state.settings.hiddenHosts && state.settings.hiddenHosts.length > 0)) {
        const siteGroup = createGroup('站点显示控制');

        if (currentHostname) {
          const isHiddenNow = store.isHostHidden(state.settings, currentHostname);
          const siteRow = el('div', 'ql-boxed-row is-inline');
          siteRow.appendChild(
            createRowHead('eye', '👁', currentHostname, '全屏视频时会自动隐藏边缘栏')
          );
          const toggleSiteBtn = el(
            'button',
            'ql-btn is-sm' + (isHiddenNow ? ' is-primary' : ''),
            isHiddenNow ? '恢复显示' : '隐藏边缘栏'
          );
          toggleSiteBtn.type = 'button';
          toggleSiteBtn.setAttribute('data-focus-key', 'site-toggle-current');
          toggleSiteBtn.title = isHiddenNow
            ? `在 ${currentHostname} 恢复显示`
            : `在 ${currentHostname} 隐藏边缘栏`;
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
          siteRow.appendChild(toggleSiteBtn);
          siteGroup.appendChild(siteRow);
        }

        const hiddenList = state.settings.hiddenHosts || [];
        if (hiddenList.length > 0) {
          const chipsRow = el('div', 'ql-boxed-row');
          chipsRow.appendChild(el('span', 'ql-boxed-row-caption', '已隐藏边缘栏的站点'));
          const chips = el('div', 'ql-host-chips');
          hiddenList.forEach((h) => {
            const tag = el('span', 'ql-host-tag');
            tag.appendChild(el('span', '', h));
            const rmBtn = el('button', 'ql-host-remove', '×');
            rmBtn.type = 'button';
            rmBtn.title = `取消隐藏 ${h}`;
            rmBtn.setAttribute('aria-label', `取消隐藏 ${h}`);
            rmBtn.setAttribute('data-focus-key', `site-remove-${h}`);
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
          chipsRow.appendChild(chips);
          siteGroup.appendChild(chipsRow);
        }
      }

      // 5. 备份与恢复
      const backupGroup = createGroup('数据迁移与备份');
      const backupRow = el('div', 'ql-boxed-row');
      backupRow.appendChild(
        createRowHead('backup', '⇅', '快速导入与配置备份', '也支持直接拖入 .reg 文件到面板')
      );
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
        const target = /** @type {HTMLInputElement} */ (e.target);
        const file = target.files && target.files[0];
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
          state.usage = {};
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
      btnRow.appendChild(exportBtn);
      btnRow.appendChild(importBtn);
      btnRow.appendChild(sampleBtn);
      btnRow.appendChild(importInput);
      backupRow.appendChild(btnRow);
      backupGroup.appendChild(backupRow);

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
      toggleAllBtn.setAttribute('data-focus-key', 'reg-toggle-all');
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
          entry.selected = /** @type {HTMLInputElement} */ (e.target).checked;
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

    function getPanelActiveElement() {
      const root = typeof panel.getRootNode === 'function' ? panel.getRootNode() : document;
      const active = (root && root.activeElement) || (document && document.activeElement) || null;
      if (!active || typeof panel.contains !== 'function') return null;
      return panel.contains(active) ? active : null;
    }

    function captureFocusTarget() {
      const active = getPanelActiveElement();
      if (!active) return null;
      const focusKey =
        typeof active.getAttribute === 'function' ? active.getAttribute('data-focus-key') || '' : '';
      const focusId =
        active.id || (typeof active.getAttribute === 'function' ? active.getAttribute('id') || '' : '');
      return { focusKey, focusId };
    }

    function findFocusableByAttr(attrName, attrValue) {
      if (!attrValue) return null;
      const walk = (node) => {
        if (!node) return null;
        const val =
          attrName === 'id'
            ? node.id || (typeof node.getAttribute === 'function' ? node.getAttribute('id') : null)
            : typeof node.getAttribute === 'function'
            ? node.getAttribute(attrName)
            : null;
        if (val === attrValue && !node.disabled) return node;
        const children = node.children || [];
        for (let i = 0; i < children.length; i++) {
          const found = walk(children[i]);
          if (found) return found;
        }
        return null;
      };
      return walk(panel);
    }

    function restoreFocusTarget(target, options) {
      if (!target) return;
      const match =
        findFocusableByAttr('data-focus-key', target.focusKey) ||
        findFocusableByAttr('id', target.focusId);
      if (match && typeof match.focus === 'function') {
        match.focus();
        return;
      }
      if (options && options.fallbackToPrimary && state.view === 'list') {
        focusPrimary();
      }
    }

    function render(renderOpts) {
      const focusTarget = captureFocusTarget();
      itemsHostRef = null;
      layoutBtnRef = null;
      themeBtnRef = null;
      subtitleRef = null;
      searchInputRef = null;
      captureBtnRefs = [];
      footerMetaRef = null;
      formFillMetaRef = null;
      panel.textContent = '';
      panel.appendChild(renderHeader());
      if (state.view === 'form') {
        panel.appendChild(renderFormView());
      } else if (state.view === 'settings') {
        panel.appendChild(renderSettingsView());
      } else if (state.view === 'reg-import') {
        panel.appendChild(renderRegImportView());
      } else {
        panel.appendChild(renderListView());
      }
      syncCaptureControls();
      restoreFocusTarget(focusTarget, renderOpts);
      if (state.view === 'form' && !state.editingId) {
        refreshCurrentPageStateAsync();
      }
      notifyLock();
      notifyRender();
    }

    function refreshListInPlace() {
      const needsSearchBar = state.items.length > 0;
      if (!itemsHostRef || needsSearchBar !== hasSearchBarRendered) {
        render({ fallbackToPrimary: true });
        return;
      }
      syncLayoutButton(layoutBtnRef);
      syncThemeButton(themeBtnRef);
      syncSubtitle();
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
        state.usage = data.usage || {};
        if (state.editingId && !state.items.some((item) => item.id === state.editingId)) {
          state.editingId = null;
        }
        if (supportsOptionalFaviconSetting() && hasDirectFaviconPermissionApi()) {
          const liveGranted = await queryFaviconPermission();
          state.faviconGranted = liveGranted;
          if (liveGranted !== Boolean(data.faviconGranted)) {
            await store.setFaviconPermissionGranted(liveGranted);
          }
          if (!liveGranted && state.settings.autoFavicon) {
            state.settings = await store.saveSettings({ autoFavicon: false });
          }
        }
        notifySettings();
        render();
        if (typeof opts.onReady === 'function') {
          opts.onReady();
        }
        refreshCurrentPageStateAsync();
        if (mode === 'popup' && !didPopupAutoFocus && searchInputRef) {
          didPopupAutoFocus = true;
          setTimeout(() => searchInputRef && searchInputRef.focus(), 20);
        }
      } catch (err) {
        if (state.editingId && !state.items.some((item) => item.id === state.editingId)) {
          state.editingId = null;
        }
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
      const usageChanged = Object.prototype.hasOwnProperty.call(data, 'usage');
      const prevLayout = state.settings && state.settings.layout;
      const prevTheme = state.settings && state.settings.theme;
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
      if (usageChanged) {
        state.usage = data.usage || {};
      }
      const layoutChanged = settingsChanged && state.settings.layout !== prevLayout;
      const themeChanged = settingsChanged && state.settings.theme !== prevTheme;
      const faviconDisplayChanged =
        (settingsChanged && Boolean(state.settings.autoFavicon) !== prevAutoFavicon) ||
        (faviconGrantedChanged && Boolean(state.faviconGranted) !== prevFaviconGranted);
      const searchRankingChanged = usageChanged && state.search.trim().length > 0;
      if (themeChanged) {
        syncThemeButton(themeBtnRef);
      }
      if (state.view === 'list' && (itemsChanged || layoutChanged || faviconDisplayChanged || searchRankingChanged)) {
        refreshListInPlace();
      } else if (state.view === 'settings' && (faviconDisplayChanged || themeChanged)) {
        render();
      }
    });

    init();

    return {
      handleEscape,
      focusPrimary,
      canDismissOnEscape,
      destroy() {
        isDestroyed = true;
        pageResolveSeq += 1;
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
  global.QLDock.resolveCurrentPageCapture = resolveCurrentPageCapture;
  global.QLDock.supportsOptionalFaviconSetting = supportsOptionalFaviconSetting;
  global.QLDock.computeFrecencyBonus = computeFrecencyBonus;
  global.QLDock.scoreShortcutItem = scoreShortcutItem;
  global.QLDock.filterAndRankItems = filterAndRankItems;
  global.QLDock.FORM_DRAFT_STORAGE_PREFIX = FORM_DRAFT_STORAGE_PREFIX;
  global.QLDock.FORM_DRAFT_TTL_MS = FORM_DRAFT_TTL_MS;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      mountPanel,
      resolveAutoFaviconUrl,
      resolveCurrentPageCapture,
      supportsOptionalFaviconSetting,
      computeFrecencyBonus,
      scoreShortcutItem,
      filterAndRankItems,
      FORM_DRAFT_STORAGE_PREFIX,
      FORM_DRAFT_TTL_MS
    };
  }
})(globalThis);
