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

function createAsyncCrossContextHarness(delayMs = 12) {
  const storageData = {};
  const changeListeners = [];
  const messageListeners = [];
  let storageError = null;

  const sharedStorage = {
    local: {
      get(keys, cb) {
        setTimeout(() => {
          const out = {};
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) {
            if (Object.prototype.hasOwnProperty.call(storageData, k)) {
              out[k] = structuredClone(storageData[k]);
            }
          }
          cb(out);
        }, delayMs);
      },
      set(payload, cb) {
        setTimeout(() => {
          if (storageError) {
            bgChrome.runtime.lastError = { message: storageError };
            if (cb) cb();
            bgChrome.runtime.lastError = null;
            return;
          }
          const changes = {};
          for (const [k, v] of Object.entries(payload)) {
            changes[k] = { oldValue: storageData[k], newValue: structuredClone(v) };
            storageData[k] = structuredClone(v);
          }
          if (cb) cb();
          for (const fn of changeListeners) {
            fn(changes, 'local');
          }
        }, delayMs);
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
  };

  const bgChrome = {
    runtime: {
      lastError: null,
      getURL(rel) {
        return 'chrome-extension://mock-ext-id/' + rel.replace(/^\/+/, '');
      },
      onMessage: {
        addListener(fn) {
          messageListeners.push(fn);
        }
      }
    },
    tabs: {
      create(opts, cb) {
        if (cb) cb({ id: 201, url: opts.url, active: opts.active });
      },
      remove(_id, cb) {
        if (cb) cb();
      },
      update(id, props, cb) {
        if (cb) cb({ id, ...props });
      },
      query(_q, cb) {
        if (cb) cb([{ id: 303, active: true }]);
      }
    },
    storage: sharedStorage
  };

  const bgCode = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  vm.runInNewContext(bgCode, {
    chrome: bgChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error
  });

  const protocolCode = fs.readFileSync(path.join(ROOT, 'shared/protocol.js'), 'utf8');
  const storeCode = fs.readFileSync(path.join(ROOT, 'shared/store.js'), 'utf8');

  function createIsolatedStoreContext(tabId, { withSendMessage = true } = {}) {
    const ctxChrome = {
      runtime: {
        lastError: null,
        getURL(rel) {
          return 'chrome-extension://mock-ext-id/' + rel.replace(/^\/+/, '');
        }
      },
      storage: sharedStorage
    };
    if (withSendMessage) {
      ctxChrome.runtime.sendMessage = (msg, cb) => {
        let responded = false;
        let asyncPending = false;
        const sendResponse = (resp) => {
          responded = true;
          if (cb) cb(resp);
        };
        const sender = { tab: { id: tabId } };
        for (const fn of messageListeners) {
          if (fn(msg, sender, sendResponse) === true) {
            asyncPending = true;
          }
        }
        if (!responded && !asyncPending && cb) cb(undefined);
      };
    }

    const sandbox = {
      chrome: ctxChrome,
      URL,
      URLSearchParams,
      Set,
      Promise,
      Error,
      setTimeout,
      clearTimeout
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(protocolCode, sandbox, { filename: 'shared/protocol.js' });
    vm.runInNewContext(storeCode, sandbox, { filename: 'shared/store.js' });
    return sandbox.QLDock.store;
  }

  return {
    storageData,
    createIsolatedStoreContext,
    setStorageError(msg) {
      storageError = msg;
    }
  };
}

test('跨上下文并发写入经 background.js 队列串行化（无丢失更新）', async () => {
  const harness = createAsyncCrossContextHarness(10);
  const storeA = harness.createIsolatedStoreContext(101);
  const storeB = harness.createIsolatedStoreContext(102);

  // 1. proveBug1StoreRace 场景：并发 markSchemeKnown 与并发 saveSettings 均不丢失更新
  await Promise.all([
    storeA.markSchemeKnown('vscode'),
    storeB.markSchemeKnown('obsidian')
  ]);
  const schemes = await storeA.getKnownSchemes();
  assert.equal(schemes.vscode, true);
  assert.equal(schemes.obsidian, true);

  await Promise.all([
    storeA.saveSettings({ topPercent: 75 }),
    storeB.saveSettings({ theme: 'dark' })
  ]);
  const settingsAfterRace = (await storeA.loadAll()).settings;
  assert.equal(settingsAfterRace.topPercent, 75);
  assert.equal(settingsAfterRace.theme, 'dark');

  // 2. 并发 addItem + toggleHiddenHost 不互相覆盖
  const [added1, added2] = await Promise.all([
    storeA.addItem({ name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' }),
    storeB.addItem({ name: 'Obsidian', url: 'obsidian://', iconType: 'emoji', iconValue: '📝' }),
    storeA.toggleHiddenHost('alpha.example.com', true),
    storeB.toggleHiddenHost('beta.example.com', true)
  ]);
  const stateAfterAdds = await storeA.loadAll();
  assert.equal(stateAfterAdds.items.length, 2);
  assert.deepEqual(
    Array.from(stateAfterAdds.items, (x) => x.name),
    ['VS Code', 'Obsidian']
  );
  assert.deepEqual(Array.from(stateAfterAdds.settings.hiddenHosts).sort(), ['alpha.example.com', 'beta.example.com']);

  // 3. 并发 updateItem、reorderItems 与 removeItem 确定性串行执行
  const added3 = await storeA.addItem({ name: 'Steam', url: 'steam://open/main', iconType: 'auto' });
  await Promise.all([
    storeA.updateItem(added1.item.id, { name: 'VS Code Insiders' }),
    storeB.reorderItems(added3.item.id, added1.item.id),
    storeA.removeItem(added2.item.id)
  ]);
  const stateAfterMixed = await storeB.loadAll();
  assert.deepEqual(
    Array.from(stateAfterMixed.items, (x) => x.name),
    ['Steam', 'VS Code Insiders']
  );

  // 4. 错误透传（无效参数、不存在 ID、坏 JSON、存储配额超限）且不阻塞后续队列
  await assert.rejects(() => storeA.addItem({ name: '', url: 'vscode://' }), /名称或链接格式无效/);
  await assert.rejects(() => storeB.updateItem('missing_id', { name: 'X' }), /未找到对应的快捷方式/);
  await assert.rejects(() => storeA.importFromJson('{bad'), /JSON/);

  harness.setStorageError('QUOTA_BYTES quota exceeded');
  await assert.rejects(() => storeA.saveSettings({ side: 'left' }), /本地存储空间已满/);
  harness.setStorageError(null);

  // 队列在错误后继续正常工作
  const recovered = await storeB.saveSettings({ side: 'left' });
  assert.equal(recovered.side, 'left');

  // 5. 无 chrome.runtime.sendMessage 时走本地回退
  const localOnlyStore = harness.createIsolatedStoreContext(103, { withSendMessage: false });
  const localRes = await localOnlyStore.saveSettings({ layout: 'list' });
  assert.equal(localRes.layout, 'list');
  assert.equal((await storeA.loadAll()).settings.layout, 'list');
});

test('store.onChange 单调序号守卫：乱序 loadAll 返回时丢弃旧快照，且 unsubscribe 后不再回调', async () => {
  const changeListeners = [];
  const pendingGets = [];

  globalThis.chrome = {
    runtime: { lastError: null },
    storage: {
      local: {
        get(_keys, cb) {
          pendingGets.push(cb);
        },
        set(_payload, cb) {
          if (cb) cb();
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

  const received = [];
  const unsub = store.onChange((data) => {
    received.push(data.settings.theme);
  });

  // 连续触发两次存储变更事件
  for (const fn of changeListeners) {
    fn({ [store.STORAGE_KEY_SETTINGS]: { newValue: { theme: 'light' } } }, 'local');
  }
  for (const fn of changeListeners) {
    fn({ [store.STORAGE_KEY_SETTINGS]: { newValue: { theme: 'dark' } } }, 'local');
  }
  assert.equal(pendingGets.length, 2);

  // 让第 2 次（更新）先返回，第 1 次（陈旧）后返回
  pendingGets[1]({ [store.STORAGE_KEY_SETTINGS]: { theme: 'dark' } });
  await new Promise((r) => setTimeout(r, 0));
  pendingGets[0]({ [store.STORAGE_KEY_SETTINGS]: { theme: 'light' } });
  await new Promise((r) => setTimeout(r, 0));

  assert.deepEqual(received, ['dark']);

  // 触发第 3 次变更后立即取消订阅，随后第 3 次返回应被忽略
  for (const fn of changeListeners) {
    fn({ [store.STORAGE_KEY_SETTINGS]: { newValue: { theme: 'auto' } } }, 'local');
  }
  assert.equal(pendingGets.length, 3);
  unsub();
  pendingGets[2]({ [store.STORAGE_KEY_SETTINGS]: { theme: 'auto' } });
  await new Promise((r) => setTimeout(r, 0));

  assert.deepEqual(received, ['dark']);
});

function createMinimalDom() {
  class FakeClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _syncFromString(str) {
      this.set = new Set(String(str || '').split(/\s+/).filter(Boolean));
    }
    add(...cls) {
      cls.forEach((c) => this.set.add(c));
    }
    remove(...cls) {
      cls.forEach((c) => this.set.delete(c));
    }
    toggle(c, force) {
      if (force === undefined) {
        if (this.set.has(c)) this.set.delete(c);
        else this.set.add(c);
      } else if (force) {
        this.set.add(c);
      } else {
        this.set.delete(c);
      }
    }
    contains(c) {
      return this.set.has(c);
    }
    toString() {
      return Array.from(this.set).join(' ');
    }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = {};
      this.style = {};
      this.listeners = {};
      this.classList = new FakeClassList(this);
      this._textContent = '';
      this.value = '';
      this.title = '';
      this.type = '';
      this.scrollTop = 0;
      this.clickCount = 0;
    }
    get className() {
      return this.classList.toString();
    }
    set className(val) {
      this.classList._syncFromString(val);
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join('');
    }
    set textContent(val) {
      this.children.forEach((c) => {
        c.parentNode = null;
      });
      this.children = [];
      this._textContent = val === null || val === undefined ? '' : String(val);
    }
    appendChild(child) {
      if (child && child.isFragment) {
        const moved = child.children.slice();
        child.children = [];
        for (const c of moved) {
          c.parentNode = this;
          this.children.push(c);
        }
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
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    }
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }
    addEventListener(type, fn, opts) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push({ fn, once: Boolean(opts && opts.once) });
    }
    removeEventListener(type, fn) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter((item) => item.fn !== fn);
    }
    dispatchEvent(evt) {
      const list = (this.listeners[evt.type] || []).slice();
      for (const item of list) {
        if (item.once) this.removeEventListener(evt.type, item.fn);
        item.fn(evt);
      }
    }
    click() {
      this.clickCount += 1;
      this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
    }
    focus() {
      doc.activeElement = this;
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    getRootNode() {
      return doc;
    }
    matches(selector) {
      const s = selector.trim();
      if (s.startsWith('.')) {
        return s.slice(1).split('.').every((cls) => this.classList.contains(cls));
      }
      if (s.includes('[')) {
        const [tagPart, attrPart] = s.split('[');
        if (tagPart && this.tagName !== tagPart.toUpperCase()) return false;
        const m = /^([^=]+)="([^"]*)"\]$/.exec(attrPart);
        if (m) return this.getAttribute(m[1]) === m[2];
      }
      return this.tagName === s.toUpperCase();
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.matches(selector)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  const doc = {
    activeElement: null,
    createElement(tag) {
      return new FakeElement(tag);
    },
    createDocumentFragment() {
      const frag = new FakeElement('#fragment');
      frag.isFragment = true;
      return frag;
    }
  };
  const win = {
    listeners: {},
    addEventListener(type, fn, opts) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push({ fn, once: Boolean(opts && opts.once) });
    },
    removeEventListener(type, fn) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter((item) => item.fn !== fn);
    },
    dispatchEvent(evt) {
      const list = (this.listeners[evt.type] || []).slice();
      for (const item of list) {
        if (item.once) this.removeEventListener(evt.type, item.fn);
        item.fn(evt);
      }
    }
  };

  return { doc, win, container: new FakeElement('div') };
}

test('panel.js 设置视图响应外部存储更新，且不打断文件选择器或表单编辑', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win, container } = createMinimalDom();

  const protocolCode = fs.readFileSync(path.join(ROOT, 'shared/protocol.js'), 'utf8');
  const storeCode = fs.readFileSync(path.join(ROOT, 'shared/store.js'), 'utf8');
  const panelCode = fs.readFileSync(path.join(ROOT, 'shared/panel.js'), 'utf8');

  const sandbox = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    Set,
    Promise,
    Error,
    setTimeout,
    clearTimeout
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(protocolCode, sandbox, { filename: 'shared/protocol.js' });
  vm.runInNewContext(storeCode, sandbox, { filename: 'shared/store.js' });
  vm.runInNewContext(panelCode, sandbox, { filename: 'shared/panel.js' });

  const panelStore = sandbox.QLDock.store;
  const panelApi = sandbox.QLDock.mountPanel(container, {
    mode: 'dock',
    initialView: 'settings',
    currentHostname: 'docs.example.com'
  });

  await new Promise((r) => setTimeout(r, 20));

  // 1. 外部上下文修改 theme、launchMode、side 与 hiddenHosts -> 打开的设置页自动刷新
  await panelStore.saveSettings({ theme: 'dark', launchMode: 'relay', side: 'left' });
  await panelStore.toggleHiddenHost('news.example.com', true);
  await new Promise((r) => setTimeout(r, 20));

  const activeSegLabels = container
    .querySelectorAll('.ql-seg-btn.is-active')
    .map((b) => b.textContent);
  assert.ok(activeSegLabels.includes('深色'), '设置页应更新为深色主题');
  assert.ok(activeSegLabels.includes('靠左边缘'), '设置页应更新为靠左边缘');
  assert.ok(activeSegLabels.includes('同源中转（自动返回）'), '设置页应更新为同源中转');
  const hostChips = container.querySelectorAll('.ql-host-tag').map((el) => el.textContent);
  assert.ok(hostChips.some((t) => t.includes('news.example.com')), '设置页应显示外部新增的隐藏域名');

  // 2. 文件选择进行中（state.filePicking = true）时不重渲染销毁 input，结束后自动补刷
  const jsonImportInput = container.querySelectorAll('input').find((el) => el.type === 'file' && el.accept === '.json,application/json');
  const importJsonBtn = container.querySelectorAll('button').find((b) => b.textContent === '导入 JSON');
  assert.ok(jsonImportInput && importJsonBtn);

  importJsonBtn.click(); // 触发 triggerFilePicker -> state.filePicking = true
  await panelStore.saveSettings({ theme: 'light' });
  await new Promise((r) => setTimeout(r, 20));

  // 文件选择器仍打开，不应销毁原来的 importInput 节点
  const currentJsonInput = container.querySelectorAll('input').find((el) => el.type === 'file' && el.accept === '.json,application/json');
  assert.equal(currentJsonInput, jsonImportInput, '文件选择器打开期间不应重渲染销毁文件输入控件');

  // 用户取消文件选择 -> 自动刷新之前暂存的外部设置变更
  jsonImportInput.dispatchEvent({ type: 'cancel', target: jsonImportInput });
  await new Promise((r) => setTimeout(r, 20));

  const labelsAfterCancel = container
    .querySelectorAll('.ql-seg-btn.is-active')
    .map((b) => b.textContent);
  assert.ok(labelsAfterCancel.includes('浅色'), '取消文件选择后应自动应用外部浅色主题更新');

  // 3. 切到表单编辑视图后，外部存储变更不得清空正在输入的表单内容
  panelApi.handleEscape(); // 回到 list
  await new Promise((r) => setTimeout(r, 10));
  const addBtn = container.querySelector('.ql-icon-btn.is-primary');
  assert.ok(addBtn);
  addBtn.click();
  await new Promise((r) => setTimeout(r, 10));

  const nameInput = container.querySelectorAll('input').find((el) => el.type === 'text');
  assert.ok(nameInput);
  nameInput.value = 'Draft Shortcut';
  nameInput.dispatchEvent({ type: 'input', target: nameInput });

  await panelStore.saveSettings({ theme: 'dark' });
  await new Promise((r) => setTimeout(r, 20));

  const nameInputAfterUpdate = container.querySelectorAll('input').find((el) => el.type === 'text');
  assert.equal(nameInputAfterUpdate, nameInput, '表单编辑期间外部更新不应重渲染表单');
  assert.equal(nameInputAfterUpdate.value, 'Draft Shortcut');

  panelApi.destroy();
});
