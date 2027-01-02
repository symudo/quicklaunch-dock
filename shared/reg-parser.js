(function (global) {
  'use strict';

  const CLASS_PREFIXES = [
    { prefix: 'HKEY_CURRENT_USER\\SOFTWARE\\CLASSES\\', scope: 'HKCU' },
    { prefix: 'HKEY_LOCAL_MACHINE\\SOFTWARE\\CLASSES\\', scope: 'HKLM' },
    { prefix: 'HKEY_CLASSES_ROOT\\', scope: 'HKCR' }
  ];

  const IGNORED_CLASS_ROOTS = new Set([
    'clsid',
    'interface',
    'typelib',
    'appid',
    'wow6432node',
    'systemfileassociations',
    'directory',
    'drive',
    'folder',
    'allfilesystemobjects',
    'applications',
    'mime',
    'installer',
    'directshow',
    'activatableclasses',
    'extensions',
    'packagedcom'
  ]);

  const decoderCache = Object.create(null);

  function getDecoder(encoding) {
    if (!decoderCache[encoding]) {
      decoderCache[encoding] = new TextDecoder(encoding);
    }
    return decoderCache[encoding];
  }

  const SCHEME_EMOJI_MAP = {
    vscode: '💻',
    'vscode-insiders': '💻',
    cursor: '💻',
    windsurf: '💻',
    jetbrains: '💻',
    idea: '💻',
    obsidian: '📝',
    notion: '📓',
    typora: '📝',
    logseq: '📝',
    joplin: '📝',
    craft: '📝',
    anytype: '📝',
    steam: '🎮',
    'com.epicgames.launcher': '🎮',
    epic: '🎮',
    battlenet: '🎮',
    weixin: '💬',
    wechat: '💬',
    dingtalk: '💼',
    feishu: '💼',
    lark: '💼',
    qq: '🐧',
    tim: '💬',
    tg: '✈️',
    telegram: '✈️',
    discord: '🎧',
    slack: '💬',
    msteams: '💼',
    zoommtg: '📹',
    spotify: '🎵',
    cloudmusic: '🎵',
    orpheus: '🎵',
    qqmusic: '🎵',
    potplayer: '🎬',
    vlc: '🎬',
    figma: '🎨',
    postman: '🚀',
    insomnia: '🚀',
    everything: '🔍',
    raycast: '⚡',
    utools: '⚡',
    mailto: '📧',
    thunder: '⚡',
    magnet: '🧲'
  };

  /**
   * @param {string} scheme
   * @returns {{ iconType: QLDockIconType, iconValue: string }}
   */
  function suggestIconForScheme(scheme) {
    const key = String(scheme || '').trim().toLowerCase();
    const emoji = SCHEME_EMOJI_MAP[key];
    if (emoji) {
      return { iconType: 'emoji', iconValue: emoji };
    }
    return { iconType: 'auto', iconValue: '' };
  }

  function getProtocolHelper() {
    if (global.QLDock && global.QLDock.protocol) {
      return global.QLDock.protocol;
    }
    if (typeof require === 'function') {
      return require('./protocol.js');
    }
    throw new Error('QLDock.protocol not loaded');
  }

  /**
   * @param {string | ArrayBuffer | Uint8Array} input
   * @returns {string}
   */
  function decodeRegBytes(input) {
    if (typeof input === 'string') {
      return input.replace(/^\uFEFF/, '');
    }
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.length === 0) return '';

    // UTF-16LE BOM (Windows regedit & url-protocol-manager 默认导出格式)
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return getDecoder('utf-16le').decode(bytes.subarray(2));
    }
    // UTF-16BE BOM
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return getDecoder('utf-16be').decode(bytes.subarray(2));
    }
    // UTF-8 BOM
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return getDecoder('utf-8').decode(bytes.subarray(3));
    }
    // 兜底检测无 BOM 的 UTF-16LE（前若干字节奇数位普遍为 0x00）
    if (bytes.length >= 8) {
      let zeroOdd = 0;
      const sample = Math.min(bytes.length - (bytes.length % 2), 64);
      for (let i = 1; i < sample; i += 2) {
        if (bytes[i] === 0) zeroOdd++;
      }
      if (zeroOdd >= Math.floor(sample / 2) * 0.75) {
        return getDecoder('utf-16le').decode(bytes);
      }
    }
    return getDecoder('utf-8').decode(bytes);
  }

  function unescapeRegString(str) {
    if (str.indexOf('\\') === -1) return str;
    let out = '';
    for (let i = 0; i < str.length; i++) {
      if (str[i] === '\\' && i + 1 < str.length) {
        i++;
        out += str[i];
      } else {
        out += str[i];
      }
    }
    return out;
  }

  function decodeHexUtf16Z(hexStr) {
    const clean = hexStr.replace(/\s+/g, '');
    if (!clean) return '';
    const parts = clean.split(',').filter(Boolean);
    const bytes = new Uint8Array(parts.length);
    for (let i = 0; i < parts.length; i++) {
      const n = parseInt(parts[i], 16);
      if (!Number.isFinite(n)) return '';
      bytes[i] = n & 0xff;
    }
    if (bytes.length < 2) return '';
    const evenLen = bytes.length - (bytes.length % 2);
    const decoded = getDecoder('utf-16le').decode(bytes.subarray(0, evenLen));
    return decoded.replace(/\u0000+$/, '');
  }

  function classifySectionPath(secPath) {
    const upper = secPath.toUpperCase();
    let matched = null;
    for (const item of CLASS_PREFIXES) {
      if (upper.startsWith(item.prefix)) {
        matched = {
          scope: item.scope,
          rest: secPath.slice(item.prefix.length)
        };
        break;
      }
    }
    if (!matched) return null;

    const rest = matched.rest.replace(/^\\+|\\+$/g, '');
    if (!rest) return null;

    const slashIdx = rest.indexOf('\\');
    const scheme = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
    const relSubPath = slashIdx >= 0 ? rest.slice(slashIdx + 1) : '';

    // 排除文件扩展名（如 .txt）、非法 scheme 名称以及标准 Windows 非协议容器根键
    if (!scheme || scheme.startsWith('.') || !/^[a-zA-Z][a-zA-Z0-9+.-]*$/.test(scheme)) {
      return null;
    }
    const schemeLower = scheme.toLowerCase();
    if (IGNORED_CLASS_ROOTS.has(schemeLower)) {
      return null;
    }

    return {
      scope: matched.scope,
      scheme,
      schemeLower,
      relSubPath
    };
  }

  function parseValueLine(line) {
    let name = '';
    let rhs = '';

    if (line.startsWith('@=')) {
      name = '';
      rhs = line.slice(2).trim();
    } else if (line.startsWith('"')) {
      let endIdx = -1;
      for (let i = 1; i < line.length; i++) {
        if (line[i] === '\\') {
          i++;
          continue;
        }
        if (line[i] === '"') {
          endIdx = i;
          break;
        }
      }
      if (endIdx < 0) return null;
      name = unescapeRegString(line.slice(1, endIdx));
      const after = line.slice(endIdx + 1).trim();
      if (!after.startsWith('=')) return null;
      rhs = after.slice(1).trim();
    } else {
      return null;
    }

    // 忽略删除值标记（如 "URL Protocol"=-）
    if (rhs === '-') {
      return { name, kind: 'delete', value: '' };
    }

    if (rhs.startsWith('"') && rhs.endsWith('"') && rhs.length >= 2) {
      return { name, kind: 'sz', value: unescapeRegString(rhs.slice(1, -1)) };
    }

    const lowerRhs = rhs.toLowerCase();
    if (lowerRhs.startsWith('hex(2):')) {
      return { name, kind: 'expand_sz', value: decodeHexUtf16Z(rhs.slice(7)) };
    }

    return { name, kind: 'other', value: rhs };
  }

  function extractExeBaseName(command) {
    if (typeof command !== 'string') return '';
    const trimmed = command.trim();
    if (!trimmed) return '';
    let exePath = '';
    if (trimmed.startsWith('"')) {
      const end = trimmed.indexOf('"', 1);
      exePath = end > 1 ? trimmed.slice(1, end) : '';
    } else {
      exePath = trimmed.split(/\s+/)[0] || '';
    }
    if (!exePath) return '';
    const fileName = exePath.split(/[\\/]/).pop() || '';
    const base = fileName.replace(/\.(exe|bat|cmd|lnk|com)$/i, '').trim();
    if (!base || /^(cmd|powershell|pwsh|wscript|cscript|rundll32|explorer|mshta)$/i.test(base)) {
      return '';
    }
    return base;
  }

  /**
   * @param {string} scheme
   * @param {string} description
   * @param {string} command
   * @returns {string}
   */
  function deriveDisplayName(scheme, description, command) {
    if (typeof description === 'string' && description.trim()) {
      let cleaned = description.trim();
      cleaned = cleaned.replace(/^URL\s*:\s*/i, '').trim();
      cleaned = cleaned.replace(/\s+(URL\s+)?Protocol$/i, '').trim();
      if (cleaned && cleaned.length <= 40) {
        return cleaned;
      }
    }
    const exeName = extractExeBaseName(command);
    if (exeName) {
      return exeName.slice(0, 40);
    }
    return (scheme.charAt(0).toUpperCase() + scheme.slice(1)).slice(0, 40);
  }

  function isRelevantValueLine(t, relLower) {
    if (t.startsWith('@=')) return true;
    if (t.charCodeAt(0) !== 34) return false;
    if (t.charCodeAt(1) === 34) return true;
    if (relLower !== '') return false;
    if (t.length < 14) return false;
    const c1 = t.charCodeAt(1);
    if (c1 !== 85 && c1 !== 117) return false;
    return t.slice(1, 14).toLowerCase() === 'url protocol"';
  }

  function applyValueLine(t, current) {
    if (!isRelevantValueLine(t, current.relLower)) return;
    const val = parseValueLine(t);
    if (!val) return;

    if (val.kind === 'delete') {
      if (current.relLower === '' && val.name.toLowerCase() === 'url protocol') {
        current.grp.hasMarker = false;
      }
      return;
    }

    if (current.relLower === '') {
      if (val.name.toLowerCase() === 'url protocol') {
        current.grp.hasMarker = true;
      } else if (val.name === '' && (val.kind === 'sz' || val.kind === 'expand_sz')) {
        if (!current.grp.description && val.value) {
          current.grp.description = val.value;
        }
      }
    } else if (current.relLower === 'shell\\open\\command') {
      if (val.name === '' && (val.kind === 'sz' || val.kind === 'expand_sz')) {
        if (!current.grp.command && val.value) {
          current.grp.command = val.value;
        }
      }
    }
  }

  /**
   * @typedef {Object} RegSectionGroup
   * @property {string} scope
   * @property {string} scheme
   * @property {boolean} hasMarker
   * @property {string} description
   * @property {string} command
   * @property {number} sectionCount
   */

  /**
   * @param {string} text
   * @returns {QLDockRegParseResult}
   */
  function parseRegText(text) {
    let src = String(text || '');
    if (src.indexOf('\n') === -1 && src.indexOf('\r') !== -1) {
      src = src.replace(/\r/g, '\n');
    }

    /** @type {Map<string, RegSectionGroup>} */
    const groupsMap = new Map();
    /** @type {{ grp: RegSectionGroup, relLower: string } | null} */
    let current = null;
    let skippedKeys = 0;
    let pending = '';
    let skipContinuation = false;

    function handleSectionHeader(t) {
      const secPath = t.slice(1, -1).trim();
      if (secPath.startsWith('-')) {
        current = null;
        skippedKeys++;
        return;
      }
      const classified = classifySectionPath(secPath);
      if (!classified) {
        current = null;
        skippedKeys++;
        return;
      }
      const key = `${classified.scope}:${classified.schemeLower}`;
      let grp = groupsMap.get(key);
      if (!grp) {
        grp = {
          scope: classified.scope,
          scheme: classified.scheme,
          hasMarker: false,
          description: '',
          command: '',
          sectionCount: 0
        };
        groupsMap.set(key, grp);
      }
      grp.sectionCount++;
      const relLower = classified.relSubPath.toLowerCase();
      current =
        relLower === '' || relLower === 'shell\\open\\command'
          ? { grp, relLower }
          : null;
    }

    const len = src.length;
    let pos = 0;

    while (pos < len) {
      const nl = src.indexOf('\n', pos);
      let end = nl === -1 ? len : nl;
      if (end > pos && src.charCodeAt(end - 1) === 13) {
        end--;
      }
      const nextPos = nl === -1 ? len : nl + 1;

      if (!current) {
        let i = pos;
        while (i < end && (src.charCodeAt(i) === 32 || src.charCodeAt(i) === 9)) {
          i++;
        }
        if (i < end && src.charCodeAt(i) === 91) {
          const t = src.slice(i, end).trim();
          if (t.endsWith(']')) {
            handleSectionHeader(t);
          }
        }
        pos = nextPos;
        continue;
      }

      let rawLine = src.slice(pos, end);
      pos = nextPos;

      if (skipContinuation) {
        const trimmedRight = rawLine.replace(/[ \t]+$/, '');
        if (!trimmedRight.endsWith('\\')) {
          skipContinuation = false;
        }
        continue;
      }

      if (pending) {
        rawLine = rawLine.replace(/^[ \t]+/, '');
        const trimmedRight = rawLine.replace(/[ \t]+$/, '');
        if (trimmedRight.endsWith('\\')) {
          pending += trimmedRight.slice(0, -1);
          continue;
        }
        const fullLine = (pending + rawLine).trim();
        pending = '';
        if (fullLine) {
          applyValueLine(fullLine, current);
        }
        continue;
      }

      const t = rawLine.trim();
      if (!t || t.startsWith(';')) {
        continue;
      }

      if (t.startsWith('[') && t.endsWith(']')) {
        handleSectionHeader(t);
        continue;
      }

      const trimmedRight = rawLine.replace(/[ \t]+$/, '');
      if (!isRelevantValueLine(t, current.relLower)) {
        if (trimmedRight.endsWith('\\')) {
          skipContinuation = true;
        }
        continue;
      }

      if (trimmedRight.endsWith('\\')) {
        pending = trimmedRight.slice(0, -1);
        continue;
      }

      applyValueLine(t, current);
    }

    if (pending && current) {
      const fullLine = pending.trim();
      if (fullLine) {
        applyValueLine(fullLine, current);
      }
    }

    const protocol = getProtocolHelper();
    const mergedByScheme = new Map();

    for (const grp of groupsMap.values()) {
      if (!grp.hasMarker) {
        skippedKeys += grp.sectionCount;
        continue;
      }
      const urlCandidate = `${grp.scheme}://`;
      const check = protocol.validateUrl(urlCandidate);
      if (!check.valid || check.kind !== 'custom') {
        skippedKeys += grp.sectionCount;
        continue;
      }

      const schemeLower = grp.scheme.toLowerCase();
      const existing = mergedByScheme.get(schemeLower);
      if (!existing) {
        const iconHint = suggestIconForScheme(grp.scheme);
        mergedByScheme.set(schemeLower, {
          scheme: grp.scheme,
          url: check.url,
          name: deriveDisplayName(grp.scheme, grp.description, grp.command),
          description: grp.description,
          command: grp.command,
          scope: grp.scope,
          iconType: iconHint.iconType,
          iconValue: iconHint.iconValue
        });
      } else {
        // 同一 .reg 同时含 HKCU/HKLM 同名协议时，补齐更丰富的描述或命令
        if (!existing.description && grp.description) {
          existing.description = grp.description;
          existing.name = deriveDisplayName(existing.scheme, existing.description, existing.command);
        }
        if (!existing.command && grp.command) {
          existing.command = grp.command;
          if (!existing.description) {
            existing.name = deriveDisplayName(existing.scheme, existing.description, existing.command);
          }
        }
      }
    }

    return {
      protocols: Array.from(mergedByScheme.values()),
      skippedKeys
    };
  }

  /**
   * @param {string | ArrayBuffer | Uint8Array} bufferOrBytes
   * @returns {QLDockRegParseResult}
   */
  function parseRegBuffer(bufferOrBytes) {
    const text = decodeRegBytes(bufferOrBytes);
    return parseRegText(text);
  }

  /** @type {QLDockRegParserApi} */
  const api = {
    decodeRegBytes,
    parseRegText,
    parseRegBuffer,
    deriveDisplayName,
    suggestIconForScheme
  };

  global.QLDock = global.QLDock || {};
  global.QLDock.regParser = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(globalThis);
