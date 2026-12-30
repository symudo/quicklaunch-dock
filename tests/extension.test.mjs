import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { extractVersionNotes } from '../scripts/extract-changelog.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.cwd());

const protocol = require(path.join(ROOT, 'shared/protocol.js'));
const regParser = require(path.join(ROOT, 'shared/reg-parser.js'));
const store = require(path.join(ROOT, 'shared/store.js'));

function createMockChrome() {
  const storageData = {};
  const changeListeners = [];
  const messageListeners = [];
  const createdTabs = [];
  const removedTabs = [];
  const updatedTabs = [];

  const mockChrome = {
    runtime: {
      lastError: null,
      getURL(rel) {
        return 'chrome-extension://mock-ext-id/' + rel.replace(/^\/+/, '');
      },
      sendMessage(msg, cb, senderOverride) {
        let responded = false;
        let asyncPending = false;
        const sendResponse = (resp) => {
          responded = true;
          if (cb) cb(resp);
        };
        const sender = senderOverride || { tab: { id: 100 } };
        for (const fn of messageListeners) {
          if (fn(msg, sender, sendResponse) === true) {
            asyncPending = true;
          }
        }
        if (!responded && !asyncPending && cb) cb(undefined);
      },
      onMessage: {
        addListener(fn) {
          messageListeners.push(fn);
        }
      }
    },
    tabs: {
      create(opts, cb) {
        const tab = { id: createdTabs.length + 201, url: opts.url, active: opts.active, openerTabId: opts.openerTabId };
        createdTabs.push(tab);
        if (cb) cb(tab);
      },
      remove(tabId, cb) {
        removedTabs.push(tabId);
        if (cb) cb();
      },
      update(tabId, props, cb) {
        updatedTabs.push({ tabId, props });
        if (cb) cb({ id: tabId, ...props });
      },
      query(_queryInfo, cb) {
        if (cb) cb([{ id: 303, active: true }]);
      }
    },
    storage: {
      local: {
        get(keys, cb) {
          const out = {};
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) {
            if (Object.prototype.hasOwnProperty.call(storageData, k)) {
              out[k] = structuredClone(storageData[k]);
            }
          }
          cb(out);
        },
        set(payload, cb) {
          const changes = {};
          for (const [k, v] of Object.entries(payload)) {
            changes[k] = { oldValue: storageData[k], newValue: structuredClone(v) };
            storageData[k] = structuredClone(v);
          }
          if (cb) cb();
          for (const fn of changeListeners) {
            fn(changes, 'local');
          }
        }
      },
      onChanged: {
        addListener(fn) {
          changeListeners.push(fn);
        },
        removeListener(fn) {
          const idx = changeListeners.indexOf(fn);
          if (idx >= 0) changeListeners.splice(idx, 1);
        }
      }
    }
  };

  return { mockChrome, storageData, createdTabs, removedTabs, updatedTabs };
}

test('Manifest 文件结构与所有引用资源完整性校验', () => {
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const firefoxManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.firefox.json'), 'utf8'));

  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(firefoxManifest.manifest_version, 3);

  // Chrome 只能用 service_worker，不能包含 scripts
  assert.equal(chromeManifest.background.service_worker, 'background.js');
  assert.equal(chromeManifest.background.scripts, undefined);

  // Firefox 使用 scripts 与 gecko.id
  assert.deepEqual(firefoxManifest.background.scripts, ['background.js']);
  assert.ok(firefoxManifest.browser_specific_settings?.gecko?.id);

  // 校验两个 manifest 引用的所有本地文件存在
  for (const manifest of [chromeManifest, firefoxManifest]) {
    const files = [
      ...Object.values(manifest.icons),
      ...Object.values(manifest.action.default_icon),
      manifest.action.default_popup,
      ...(manifest.background.service_worker ? [manifest.background.service_worker] : []),
      ...(manifest.background.scripts || []),
      ...manifest.content_scripts.flatMap((cs) => cs.js || [])
    ];
    for (const rel of files) {
      assert.ok(fs.existsSync(path.join(ROOT, rel)), `缺少引用的文件: ${rel}`);
    }
  }
});

test('所有 JS 文件语法检查（无 SyntaxError）', () => {
  const jsFiles = [
    'background.js',
    'shared/protocol.js',
    'shared/reg-parser.js',
    'shared/store.js',
    'shared/styles.js',
    'shared/panel.js',
    'content/dock.js',
    'popup/popup.js',
    'launcher/launch.js'
  ];
  for (const rel of jsFiles) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotThrow(() => new vm.Script(code, { filename: rel }), `${rel} 语法错误`);
  }
});

test('protocol.validateUrl：自定义协议、网页链接与安全拦截', () => {
  // 合法自定义协议
  assert.deepEqual(protocol.validateUrl('vscode://'), {
    valid: true,
    url: 'vscode://',
    scheme: 'vscode',
    kind: 'custom'
  });
  assert.equal(protocol.validateUrl('  obsidian://open?vault=我的笔记&file=README  ').kind, 'custom');
  assert.equal(protocol.validateUrl('steam://rungameid/730').scheme, 'steam');
  assert.equal(protocol.validateUrl('dingtalk://dingtalkclient/page/link').kind, 'custom');
  assert.equal(protocol.validateUrl('mailto:dev@example.com').kind, 'custom');

  // 合法网页链接
  assert.equal(protocol.validateUrl('https://github.com/test').kind, 'web');
  assert.equal(protocol.validateUrl('http://localhost:3000').kind, 'web');

  // 危险协议与非法格式拦截
  assert.equal(protocol.validateUrl('javascript:alert(1)').valid, false);
  assert.equal(protocol.validateUrl('JAVASCRIPT:void(0)').valid, false);
  assert.equal(protocol.validateUrl('data:text/html,<script>alert(1)</script>').valid, false);
  assert.equal(protocol.validateUrl('file:///C:/Windows/notepad.exe').valid, false);
  assert.equal(protocol.validateUrl('chrome://settings').valid, false);
  assert.equal(protocol.validateUrl('vscode:').valid, false);
  assert.equal(protocol.validateUrl('no-scheme-text').valid, false);
  assert.equal(protocol.validateUrl('   ').valid, false);
  assert.equal(protocol.validateUrl('vscode://a\nb').valid, false);
});

test('protocol.validateImageUrl & getBadgeInfo', () => {
  assert.equal(protocol.validateImageUrl('https://example.com/icon.png'), true);
  assert.equal(protocol.validateImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(protocol.validateImageUrl('javascript:alert(1)'), false);
  assert.equal(protocol.validateImageUrl('not-a-url'), false);

  const badgeEn = protocol.getBadgeInfo('vscode', 'vscode://');
  assert.equal(badgeEn.char, 'V');
  assert.ok(badgeEn.gradient.startsWith('linear-gradient('));

  const badgeZh = protocol.getBadgeInfo('笔记软件', 'obsidian://');
  assert.equal(badgeZh.char, '笔');

  // 复合 Emoji（多码点 ZWJ / 国旗）不被截断
  assert.equal(protocol.takeGraphemes('👨‍💻', 1), '👨‍💻');
  assert.equal(protocol.takeGraphemes('🇨🇳🚀', 2), '🇨🇳🚀');
  assert.equal(protocol.getBadgeInfo('👨‍💻开发', 'vscode://').char, '👨‍💻');
});

test('store CRUD、排序、设置边界截断、JSON 导出导入与实时同步', async () => {
  const { mockChrome } = createMockChrome();
  globalThis.chrome = mockChrome;

  let changeCount = 0;
  const unsub = store.onChange(() => {
    changeCount += 1;
  });

  // 初始为空
  let all = await store.loadAll();
  assert.equal(all.items.length, 0);
  assert.equal(all.settings.side, 'right');
  assert.equal(all.settings.hoverOpen, true);

  // 新增
  const r1 = await store.addItem({ name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' });
  const r2 = await store.addItem({ name: 'Obsidian', url: 'obsidian://open?vault=Main', iconType: 'auto' });
  assert.equal(r2.items.length, 2);
  assert.ok(changeCount >= 2);

  // 更新
  const updated = await store.updateItem(r1.item.id, { name: 'VS Code Insiders', url: 'vscode-insiders://' });
  assert.equal(updated.item.name, 'VS Code Insiders');
  assert.equal(updated.item.url, 'vscode-insiders://');

  // 排序（第 2 项前移）& 拖拽重排 reorderItems
  const moved = await store.moveItem(r2.item.id, -1);
  assert.equal(moved[0].id, r2.item.id);
  assert.equal(moved[1].id, r1.item.id);

  const reordered = await store.reorderItems(r2.item.id, r1.item.id);
  assert.equal(reordered[0].id, r1.item.id);
  assert.equal(reordered[1].id, r2.item.id);

  // 默认 launchMode 为 direct，支持切换为 relay 及记录/清空 knownSchemes
  assert.equal((await store.loadAll()).settings.launchMode, 'direct');
  const relaySettings = await store.saveSettings({ launchMode: 'relay' });
  assert.equal(relaySettings.launchMode, 'relay');

  await store.markSchemeKnown('Obsidian');
  assert.equal((await store.getKnownSchemes()).obsidian, true);
  await store.clearKnownSchemes();
  assert.equal((await store.getKnownSchemes()).obsidian, undefined);

  // 域名隐藏黑名单
  const sHidden = await store.toggleHiddenHost('Example.COM', true);
  assert.equal(store.isHostHidden(sHidden, 'example.com'), true);
  const sRestored = await store.toggleHiddenHost('example.com', false);
  assert.equal(store.isHostHidden(sRestored, 'example.com'), false);

  // 设置校验（超出边界的 topPercent 自动夹紧）+ 并发写入不互相覆盖
  await Promise.all([
    store.saveSettings({ side: 'left', topPercent: 999 }),
    store.saveSettings({ layout: 'list', theme: 'dark' })
  ]);
  const nextSettings = (await store.loadAll()).settings;
  assert.equal(nextSettings.side, 'left');
  assert.equal(nextSettings.topPercent, 88);
  assert.equal(nextSettings.layout, 'list');
  assert.equal(nextSettings.theme, 'dark');

  // 导出再导入
  const exported = store.buildExportPayload(moved, nextSettings);
  const jsonText = JSON.stringify(exported);

  await store.removeItem(r1.item.id);
  await store.removeItem(r2.item.id);
  assert.equal((await store.loadAll()).items.length, 0);

  const restored = await store.importFromJson(jsonText);
  assert.equal(restored.items.length, 2);
  assert.equal(restored.settings.side, 'left');

  // 坏 JSON 报错
  assert.throws(() => store.parseImportPayload('{invalid'), /JSON/);
  assert.throws(() => store.parseImportPayload('{"foo":1}'), /items/);

  // 导入包含重复 id 与复合 Emoji 的 JSON：自动重生成重复 id 且保留完整复合 Emoji
  const dupPayload = JSON.stringify({
    items: [
      { id: 'dup_1', name: 'A', url: 'vscode://', iconType: 'emoji', iconValue: '👨‍💻' },
      { id: 'dup_1', name: 'B', url: 'obsidian://', iconType: 'emoji', iconValue: '🛠️' }
    ]
  });
  const parsedDup = store.parseImportPayload(dupPayload);
  assert.equal(parsedDup.items.length, 2);
  assert.notEqual(parsedDup.items[0].id, parsedDup.items[1].id);
  assert.equal(parsedDup.items[0].iconValue, '👨‍💻');
  assert.equal(parsedDup.items[1].iconValue, '🛠️');

  // 填入示例且去重
  const withSamples = await store.addSampleItems();
  assert.ok(withSamples.some((x) => x.url === 'steam://open/main'));
  const lenBefore = withSamples.length;
  const withSamplesAgain = await store.addSampleItems();
  assert.equal(withSamplesAgain.length, lenBefore);

  unsub();
});

test('background.js 消息路由：网页直开、自定义协议透传 openerTabId/known、自动关闭切回原页与危险协议拦截', async () => {
  const { mockChrome, createdTabs, removedTabs, updatedTabs } = createMockChrome();
  const bgCode = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  vm.runInNewContext(bgCode, {
    chrome: mockChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error
  });

  globalThis.chrome = mockChrome;

  // 1. 首次打开自定义协议 -> launcher/launch.html（带 openerTabId，不含 known=1）
  const resCustom = await store.openLink({ name: 'Obsidian', url: 'obsidian://open?vault=Work' });
  assert.equal(resCustom.ok, true);
  assert.equal(resCustom.kind, 'custom');
  assert.equal(createdTabs.length, 1);
  assert.equal(createdTabs[0].openerTabId, 100);
  assert.ok(createdTabs[0].url.startsWith('chrome-extension://mock-ext-id/launcher/launch.html?'));
  assert.ok(createdTabs[0].url.includes(encodeURIComponent('obsidian://open?vault=Work')));
  assert.ok(createdTabs[0].url.includes('openerTabId=100'));
  assert.equal(createdTabs[0].url.includes('known=1'), false);

  // 1.1 标记该协议已授权后再次打开 -> 自动带上 known=1
  await store.markSchemeKnown('obsidian');
  await store.openLink({ name: 'Obsidian', url: 'obsidian://open?vault=Work' });
  assert.equal(createdTabs.length, 2);
  assert.ok(createdTabs[1].url.includes('known=1'));

  // 1.2 中转页发 QLDOCK_CLOSE_LAUNCHER -> 激活原网页 openerTabId 并关闭中转页
  await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 },
      resolve,
      { tab: { id: 202 } }
    );
  });
  assert.equal(updatedTabs.length, 1);
  assert.equal(updatedTabs[0].tabId, 100);
  assert.equal(updatedTabs[0].props.active, true);
  assert.deepEqual(removedTabs, [202]);

  // 1.3 Popup 场景（sender.tab 为空）通过 tabs.query 自动获取当前激活标签页 ID (303) 作为 openerTabId
  await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_LINK', name: 'Obsidian', url: 'obsidian://open?vault=Work' },
      resolve,
      {}
    );
  });
  assert.equal(createdTabs.length, 3);
  assert.equal(createdTabs[2].openerTabId, 303);
  assert.ok(createdTabs[2].url.includes('openerTabId=303'));

  // 2. 普通网页 -> 直接新标签页打开
  const resWeb = await store.openLink({ name: 'GitHub', url: 'https://github.com' });
  assert.equal(resWeb.ok, true);
  assert.equal(resWeb.kind, 'web');
  assert.equal(createdTabs.length, 4);
  assert.equal(createdTabs[3].url, 'https://github.com');

  // 3. 恶意协议与不完整网页链接 -> 拦截拒绝
  await assert.rejects(() => store.openLink({ name: 'XSS', url: 'javascript:alert(1)' }), /不允许/);
  await assert.rejects(() => store.openLink({ name: 'BadHttp', url: 'http://' }), /格式无效|缺少域名/);
  assert.equal(createdTabs.length, 4);
});

test('extract-changelog.mjs：从 CHANGELOG.md 精准提取对应版本更新日志', () => {
  const md = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const v131 = extractVersionNotes(md, 'v1.3.1');
  assert.ok(v131.includes('修复同源中转页首次授权误关问题'));
  assert.equal(v131.includes('默认切换为「原页静默直连」模式'), false);

  const v130 = extractVersionNotes(md, 'v1.3.0');
  assert.ok(v130.includes('原页静默直连'));
  assert.equal(v130.includes('全屏视频自动隐藏边缘拉手'), false);

  const v120 = extractVersionNotes(md, 'v1.2.0');
  assert.ok(v120.includes('全屏视频自动隐藏边缘拉手'));
  assert.equal(v120.includes('导入 `.reg` 注册表文件批量快速添加'), false);

  const v110 = extractVersionNotes(md, 'v1.1.0');
  assert.ok(v110.includes('导入 `.reg` 注册表文件'));
  assert.equal(v110.includes('修复边缘抽屉严重定位错位'), false);

  const v101 = extractVersionNotes(md, 'v1.0.1');
  assert.ok(v101.includes('修复边缘抽屉严重定位错位'));
  assert.equal(v101.includes('首个正式版本发布'), false);

  const v100 = extractVersionNotes(md, 'v1.0.0');
  assert.ok(v100.includes('首个正式版本发布'));

  assert.equal(extractVersionNotes(md, 'v9.9.9'), '');
});

function encodeUtf16LeWithBom(text) {
  const body = Buffer.from(text, 'utf16le');
  return Buffer.concat([Buffer.from([0xff, 0xfe]), body]);
}

function encodeHexUtf16Z(text) {
  const buf = Buffer.from(text + '\0', 'utf16le');
  return Array.from(buf).map((b) => b.toString(16).padStart(2, '0')).join(',');
}

test('reg-parser.js：解析 url-protocol-manager 导出的 UTF-16LE BOM .reg 与多种边界场景', async () => {
  const expandCmdHex = encodeHexUtf16Z('"%ProgramFiles%\\MyTool\\MyToolApp.exe" "%1"');
  const half = Math.floor(expandCmdHex.length / 2);
  const commaPos = expandCmdHex.indexOf(',', half);
  const splitHex = expandCmdHex.slice(0, commaPos + 1) + '\\\r\n  ' + expandCmdHex.slice(commaPos + 1);

  const sampleReg = [
    'Windows Registry Editor Version 5.00',
    '; Exported by url-protocol-manager',
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\obsidian]',
    '@="URL:Obsidian Protocol"',
    '"URL Protocol"=""',
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\obsidian\\shell\\open\\command]',
    '@="\\"C:\\\\Users\\\\Demo\\\\AppData\\\\Local\\\\Obsidian\\\\Obsidian.exe\\" \\"%1\\""',
    '',
    // 同名协议也在 HKLM 出现，测试自动去重
    '[HKEY_LOCAL_MACHINE\\Software\\Classes\\Obsidian]',
    '"URL Protocol"=""',
    '',
    // 无默认描述，测试从 hex(2): 续行命令中提取可执行文件名 MyToolApp
    '[HKEY_CLASSES_ROOT\\mytool]',
    '"URL Protocol"=""',
    '',
    '[HKEY_CLASSES_ROOT\\mytool\\shell\\open\\command]',
    `@=hex(2):${splitHex}`,
    '',
    // 中文描述与转义字符
    '[HKEY_CURRENT_USER\\Software\\Classes\\my-note]',
    '@="URL:我的笔记工具"',
    '"URL Protocol"=""',
    '',
    // 删除键应被忽略
    '[-HKEY_CURRENT_USER\\Software\\Classes\\deletedproto]',
    '',
    // 非协议普通文件后缀与无 URL Protocol 标记项应跳过
    '[HKEY_CLASSES_ROOT\\.txt]',
    '@="txtfile"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\notaprotocol]',
    '@="Not a URL Protocol"',
    '',
    // 后置删除 "URL Protocol"=- 应撤销标记
    '[HKEY_CURRENT_USER\\Software\\Classes\\revokedproto]',
    '"URL Protocol"=""',
    '"URL Protocol"=-',
    '',
    // 网页/危险协议即使有标记也必须被安全过滤
    '[HKEY_CLASSES_ROOT\\javascript]',
    '"URL Protocol"=""',
    '[HKEY_CLASSES_ROOT\\http]',
    '"URL Protocol"=""'
  ].join('\r\n');

  const utf16Bytes = encodeUtf16LeWithBom(sampleReg);
  const parsed = regParser.parseRegBuffer(utf16Bytes);

  assert.equal(parsed.protocols.length, 3);
  assert.deepEqual(
    parsed.protocols.map((p) => ({ name: p.name, url: p.url, iconType: p.iconType, iconValue: p.iconValue })),
    [
      { name: 'Obsidian', url: 'obsidian://', iconType: 'emoji', iconValue: '📝' },
      { name: 'MyToolApp', url: 'mytool://', iconType: 'auto', iconValue: '' },
      { name: '我的笔记工具', url: 'my-note://', iconType: 'auto', iconValue: '' }
    ]
  );
  assert.ok(parsed.skippedKeys >= 5);

  // 测试 store.addItemsBatch 原子批量写入
  const { mockChrome } = createMockChrome();
  globalThis.chrome = mockChrome;
  const batchRes = await store.addItemsBatch(
    parsed.protocols.map((p) => ({ name: p.name, url: p.url, iconType: 'auto', iconValue: '' }))
  );
  assert.equal(batchRes.added.length, 3);
  assert.equal(batchRes.items.length, 3);
});

test('scripts/build.mjs 双端构建产物完整且 ZIP 标准可读', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/build.mjs')], { cwd: ROOT });

  const chromeZip = path.join(ROOT, 'dist/quicklaunch-dock-chrome-edge.zip');
  const firefoxZip = path.join(ROOT, 'dist/quicklaunch-dock-firefox.zip');
  assert.ok(fs.existsSync(chromeZip));
  assert.ok(fs.existsSync(firefoxZip));

  // 验证 ZIP 头部魔数 PK\x03\x04 且无 Windows 反斜杠路径
  for (const zipPath of [chromeZip, firefoxZip]) {
    const buf = fs.readFileSync(zipPath);
    assert.equal(buf.readUInt32LE(0), 0x04034b50, '非标准 ZIP 头部');
    assert.equal(buf.includes(Buffer.from('shared\\')), false, 'ZIP 内不应包含反斜杠路径');
    assert.equal(buf.includes(Buffer.from('shared/panel.js')), true, 'ZIP 内缺少 shared/panel.js');
  }

  // 验证 dist/firefox/manifest.json 确实是 Firefox 版
  const builtFfManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist/firefox/manifest.json'), 'utf8'));
  assert.deepEqual(builtFfManifest.background.scripts, ['background.js']);
  assert.equal(builtFfManifest.background.service_worker, undefined);
});

function createMinimalDom(hostname = 'example.com') {
  const docListeners = new Map();
  const winListeners = new Map();

  function addToMap(map, type, fn) {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(fn);
  }

  class MockClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _syncFromString(str) {
      this.set = new Set(String(str || '').split(/\s+/).filter(Boolean));
    }
    _syncToString() {
      this.el._className = Array.from(this.set).join(' ');
    }
    add(...cls) {
      for (const c of cls) if (c) this.set.add(c);
      this._syncToString();
    }
    remove(...cls) {
      for (const c of cls) this.set.delete(c);
      this._syncToString();
    }
    toggle(c, force) {
      const next = force !== undefined ? Boolean(force) : !this.set.has(c);
      if (next) this.set.add(c);
      else this.set.delete(c);
      this._syncToString();
      return next;
    }
    contains(c) {
      return this.set.has(c);
    }
  }

  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.id = '';
      this._className = '';
      this.classList = new MockClassList(this);
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.shadowRoot = null;
      this._textContent = '';
      this.value = '';
      this.title = '';
      this.offsetHeight = 300;
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val || '');
      this.classList._syncFromString(this._className);
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(val) {
      this._textContent = String(val ?? '');
      if (this._textContent === '') {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
      }
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    attachShadow() {
      this.shadowRoot = new MockElement('#shadow-root');
      return this.shadowRoot;
    }
    appendChild(child) {
      if (!child) return child;
      if (child.tagName === '#DOCUMENT-FRAGMENT') {
        const kids = child.children.slice();
        child.children = [];
        for (const k of kids) this.appendChild(k);
        return child;
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    addEventListener(type, fn) {
      addToMap(this.listeners, type, fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(ev) {
      const list = (this.listeners.get(ev.type) || []).slice();
      for (const fn of list) fn(ev);
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    querySelectorAll(selector) {
      const results = [];
      const cls = selector.startsWith('.') ? selector.slice(1) : null;
      const walk = (node) => {
        for (const c of node.children) {
          if (cls && c.classList.contains(cls)) results.push(c);
          walk(c);
        }
      };
      walk(this);
      return results;
    }
    focus() {}
    blur() {}
    click() {
      this.dispatchEvent({ type: 'click', button: 0, stopPropagation() {}, preventDefault() {} });
    }
  }

  const documentElement = new MockElement('html');
  const body = new MockElement('body');
  documentElement.appendChild(body);

  const document = {
    documentElement,
    body,
    fullscreenElement: null,
    createElement(tag) {
      return new MockElement(tag);
    },
    createDocumentFragment() {
      return new MockElement('#document-fragment');
    },
    getElementById(id) {
      const find = (node) => {
        if (node.id === id) return node;
        for (const c of node.children) {
          const hit = find(c);
          if (hit) return hit;
        }
        return null;
      };
      return find(documentElement);
    },
    addEventListener(type, fn) {
      addToMap(docListeners, type, fn);
    },
    removeEventListener() {}
  };

  const windowObj = {
    document,
    location: { hostname },
    innerHeight: 900,
    addEventListener(type, fn) {
      addToMap(winListeners, type, fn);
    },
    removeEventListener() {},
    setTimeout,
    clearTimeout
  };
  windowObj.top = windowObj;
  windowObj.self = windowObj;
  windowObj.window = windowObj;

  return { windowObj, document };
}

test('store.loadSettings 与 onChange：直接解析变更载荷且不触发全量 storage.get', async () => {
  const { mockChrome } = createMockChrome();
  const getCalls = [];
  const origGet = mockChrome.storage.local.get.bind(mockChrome.storage.local);
  mockChrome.storage.local.get = (keys, cb) => {
    getCalls.push(Array.isArray(keys) ? keys.slice() : [keys]);
    return origGet(keys, cb);
  };
  globalThis.chrome = mockChrome;

  // loadSettings 只读取 settings key，不读取 items key
  const settings = await store.loadSettings();
  assert.equal(settings.side, 'right');
  assert.deepEqual(getCalls, [[store.STORAGE_KEY_SETTINGS]]);

  // 订阅 settings-only 监听器与通用监听器
  const settingsEvents = [];
  const allEvents = [];
  const unsubSettings = store.onChange(
    (change) => {
      settingsEvents.push({
        itemsChanged: change.itemsChanged,
        settingsChanged: change.settingsChanged,
        theme: change.settings.theme
      });
    },
    { items: false, settings: true }
  );
  const unsubAll = store.onChange((change) => {
    allEvents.push(change);
  });

  // 先预置一条数据并重置 getCalls 计数
  await store.addItem({ name: 'VS Code', url: 'vscode://', iconType: 'auto' });
  assert.equal(settingsEvents.length, 0, 'items 变更不应触发 settings-only 监听器');
  assert.equal(allEvents.length, 1);
  assert.equal(allEvents[0].itemsChanged, true);
  assert.equal(allEvents[0].settingsChanged, false);

  // 直接触发 storage.local.set 模拟外部标签页更新设置：onChange 不应发起任何 storage.local.get
  getCalls.length = 0;
  await new Promise((resolve) => {
    mockChrome.storage.local.set(
      { [store.STORAGE_KEY_SETTINGS]: Object.assign({}, store.DEFAULT_SETTINGS, { theme: 'dark', topPercent: 60 }) },
      resolve
    );
  });
  assert.equal(getCalls.length, 0, 'onChange 应直接使用 changes.newValue，不应调用 loadAll/storage.get');
  assert.equal(settingsEvents.length, 1);
  assert.equal(settingsEvents[0].theme, 'dark');
  assert.equal(allEvents.length, 2);
  assert.equal(allEvents[1].itemsChanged, false);
  assert.equal(allEvents[1].settingsChanged, true);
  assert.equal(allEvents[1].settings.topPercent, 60);

  unsubSettings();
  unsubAll();
});

test('content/dock.js 懒挂载：隐藏域名不注入 DOM，普通页面仅挂拉手且展开时才 mountPanel', async () => {
  const dockCode = fs.readFileSync(path.join(ROOT, 'content/dock.js'), 'utf8');

  // 场景 A：当前域名在 hiddenHosts 中 -> 不注入 host、不加载 items、不调用 mountPanel
  {
    const { mockChrome, storageData } = createMockChrome();
    storageData[store.STORAGE_KEY_SETTINGS] = Object.assign({}, store.DEFAULT_SETTINGS, {
      hiddenHosts: ['hidden.example']
    });
    storageData[store.STORAGE_KEY_ITEMS] = [
      { id: '1', name: 'VS Code', url: 'vscode://', iconType: 'auto', iconValue: '' }
    ];
    const getCalls = [];
    const origGet = mockChrome.storage.local.get.bind(mockChrome.storage.local);
    mockChrome.storage.local.get = (keys, cb) => {
      getCalls.push(Array.isArray(keys) ? keys.slice() : [keys]);
      return origGet(keys, cb);
    };
    globalThis.chrome = mockChrome;

    const { windowObj, document } = createMinimalDom('hidden.example');
    let mountCount = 0;
    windowObj.QLDock = {
      store,
      PANEL_CSS: '.ql-dock-wrap {}',
      mountPanel() {
        mountCount++;
        return { handleEscape: () => false, onOpen() {} };
      }
    };

    vm.runInNewContext(dockCode, windowObj);
    await new Promise((r) => setTimeout(r, 10));

    assert.deepEqual(getCalls, [[store.STORAGE_KEY_SETTINGS]], '初始化只应读取轻量设置');
    assert.equal(document.getElementById('qldock-extension-host'), null, '隐藏域名不应注入 Shadow DOM host');
    assert.equal(mountCount, 0, '隐藏域名不应挂载面板');

    // 从设置中取消隐藏该域名 -> 此时挂载拉手，但仍不挂载完整面板
    await store.toggleHiddenHost('hidden.example', false);
    assert.ok(document.getElementById('qldock-extension-host'), '取消隐藏后应动态挂载拉手 host');
    assert.equal(mountCount, 0, '仅取消隐藏未展开时仍不应挂载完整面板');
  }

  // 场景 B：普通域名 -> 仅挂拉手，首次点击展开时才 mountPanel，再次展开触发 onOpen
  {
    const { mockChrome, storageData } = createMockChrome();
    storageData[store.STORAGE_KEY_ITEMS] = [
      { id: '1', name: 'Obsidian', url: 'obsidian://', iconType: 'auto', iconValue: '' }
    ];
    const getCalls = [];
    const origGet = mockChrome.storage.local.get.bind(mockChrome.storage.local);
    mockChrome.storage.local.get = (keys, cb) => {
      getCalls.push(Array.isArray(keys) ? keys.slice() : [keys]);
      return origGet(keys, cb);
    };
    globalThis.chrome = mockChrome;

    const { windowObj, document } = createMinimalDom('normal.example');
    let mountCount = 0;
    let onOpenCount = 0;
    windowObj.QLDock = {
      store,
      PANEL_CSS: '.ql-dock-wrap {}',
      mountPanel(_drawer, opts) {
        mountCount++;
        assert.equal(opts.mode, 'dock');
        assert.equal(typeof opts.isOpen, 'function');
        assert.equal(opts.isOpen(), true);
        return {
          handleEscape: () => false,
          onOpen() {
            onOpenCount++;
          }
        };
      }
    };

    vm.runInNewContext(dockCode, windowObj);
    await new Promise((r) => setTimeout(r, 10));

    assert.deepEqual(getCalls, [[store.STORAGE_KEY_SETTINGS]], '普通页面未展开时不应读取 items');
    const host = document.getElementById('qldock-extension-host');
    assert.ok(host, '普通页面应挂载轻量拉手 host');
    assert.equal(mountCount, 0, '未展开前不应调用 mountPanel');

    // 点击拉手展开
    const handleHit = host.shadowRoot.querySelector('.ql-handle-hit');
    handleHit.click();
    assert.equal(mountCount, 1, '首次展开应懒挂载面板');
    assert.equal(onOpenCount, 0);

    // 再次点击收起，然后重新展开 -> 复用已有面板并调用 onOpen
    handleHit.click();
    handleHit.click();
    assert.equal(mountCount, 1, '重复展开不应重复 mountPanel');
    assert.equal(onOpenCount, 1, '再次展开应调用 panelApi.onOpen 刷新挂起变更');
  }
});

test('panel.js onChange：无关设置变更与抽屉收起时不重建列表 DOM，重新展开后刷新', async () => {
  const { mockChrome, storageData } = createMockChrome();
  storageData[store.STORAGE_KEY_ITEMS] = [
    { id: 'item_1', name: 'VS Code', url: 'vscode://', iconType: 'auto', iconValue: '' }
  ];
  globalThis.chrome = mockChrome;

  const { windowObj, document } = createMinimalDom('panel.example');
  const panelCode = fs.readFileSync(path.join(ROOT, 'shared/panel.js'), 'utf8');
  windowObj.QLDock = { store, protocol, regParser };
  windowObj.chrome = mockChrome;
  vm.runInNewContext(panelCode, windowObj);

  let drawerOpen = true;
  const container = document.createElement('div');
  const panelApi = windowObj.QLDock.mountPanel(container, {
    mode: 'dock',
    currentHostname: 'panel.example',
    isOpen: () => drawerOpen
  });
  await new Promise((r) => setTimeout(r, 15));

  const initialCards = container.querySelectorAll('.ql-card');
  assert.equal(initialCards.length, 1);
  const firstCardRef = initialCards[0];

  // 1. 修改与列表渲染无关的设置（topPercent / theme / side）-> 不重建列表 DOM
  await store.saveSettings({ topPercent: 72, theme: 'dark', side: 'left', hoverOpen: false });
  await new Promise((r) => setTimeout(r, 10));
  const cardsAfterUnrelatedSettings = container.querySelectorAll('.ql-card');
  assert.equal(cardsAfterUnrelatedSettings.length, 1);
  assert.strictEqual(cardsAfterUnrelatedSettings[0], firstCardRef, '无关设置变更不应重建卡片 DOM');

  // 2. 收起抽屉后外部新增快捷方式 -> 收起期间不重建 DOM
  drawerOpen = false;
  await store.addItem({ name: 'Obsidian', url: 'obsidian://', iconType: 'auto' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(container.querySelectorAll('.ql-card').length, 1, '抽屉收起时不应重建列表 DOM');
  assert.strictEqual(container.querySelectorAll('.ql-card')[0], firstCardRef);

  // 3. 重新展开抽屉并调用 onOpen() -> 立即刷新出新增项
  drawerOpen = true;
  panelApi.onOpen();
  assert.equal(container.querySelectorAll('.ql-card').length, 2, '抽屉重新展开后应刷新挂起的列表变更');

  panelApi.destroy();
});

test('reg-parser.js：忽略子键与无关值行跳过 parseValueLine / UTF-16LE 解码', () => {
  const validCmdHex = encodeHexUtf16Z('"C:\\Apps\\Code\\Code.exe" "%1"');
  const ignoredHex = encodeHexUtf16Z('"C:\\Ignored\\ShouldNotDecode.exe" "%1"');
  const half = Math.floor(ignoredHex.length / 2);
  const commaPos = ignoredHex.indexOf(',', half);
  const splitIgnoredHex = ignoredHex.slice(0, commaPos + 1) + '\\\r\n  ' + ignoredHex.slice(commaPos + 1);

  const regText = [
    'Windows Registry Editor Version 5.00',
    '',
    '[HKEY_CLASSES_ROOT\\mycode]',
    '@="URL:MyCode Protocol"',
    '"URL Protocol"=""',
    `"FriendlyTypeName"=hex(2):${splitIgnoredHex}`,
    '',
    '[HKEY_CLASSES_ROOT\\mycode\\DefaultIcon]',
    `@=hex(2):${splitIgnoredHex}`,
    '"Extra"="escaped\\\\value\\"here"',
    '',
    '[HKEY_CLASSES_ROOT\\mycode\\shell\\open\\ddeexec]',
    `@=hex(2):${splitIgnoredHex}`,
    '',
    '[HKEY_CLASSES_ROOT\\mycode\\shell\\open\\command]',
    '"DelegateExecute"="{1234-5678}"',
    `@=hex(2):${validCmdHex}`,
    '',
    '[HKEY_CLASSES_ROOT\\notaproto]',
    '@="Plain Class"',
    '[HKEY_CLASSES_ROOT\\notaproto\\DefaultIcon]',
    `@=hex(2):${splitIgnoredHex}`
  ].join('\r\n');

  let decodeCalls = 0;
  const origDecode = TextDecoder.prototype.decode;
  TextDecoder.prototype.decode = function (...args) {
    decodeCalls++;
    return origDecode.apply(this, args);
  };
  let parsed;
  try {
    parsed = regParser.parseRegText(regText);
  } finally {
    TextDecoder.prototype.decode = origDecode;
  }

  assert.equal(decodeCalls, 1, '只应对有效 shell\\open\\command 的 hex(2) 调用一次 UTF-16LE 解码');
  assert.equal(parsed.protocols.length, 1);
  assert.equal(parsed.protocols[0].name, 'MyCode');
  assert.equal(parsed.protocols[0].command, '"C:\\Apps\\Code\\Code.exe" "%1"');
  assert.equal(parsed.skippedKeys, 2, 'notaproto 及其 DefaultIcon 子键应仍计入 skippedKeys');
});
