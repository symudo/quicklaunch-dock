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
  let activeTab = { id: 303, active: true, windowId: 1 };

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
        if (cb) cb(activeTab ? [activeTab] : []);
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

  return {
    mockChrome,
    storageData,
    createdTabs,
    removedTabs,
    updatedTabs,
    setActiveTab(tab) {
      activeTab = tab;
    }
  };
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
  assert.deepEqual(firefoxManifest.background.scripts, [
    'shared/protocol.js',
    'shared/store.js',
    'background.js'
  ]);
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
  const { mockChrome, createdTabs, removedTabs, updatedTabs, setActiveTab } = createMockChrome();
  const bgCode = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  const importedScripts = [];
  const bgContext = vm.createContext({
    chrome: mockChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error,
    importScripts(...scripts) {
      for (const rel of scripts) {
        importedScripts.push(rel);
        const scriptCode = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        vm.runInContext(scriptCode, bgContext, { filename: rel });
      }
    }
  });
  vm.runInContext(bgCode, bgContext, { filename: 'background.js' });
  assert.deepEqual(importedScripts, ['shared/protocol.js', 'shared/store.js']);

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

  // 1.2 中转页发 QLDOCK_CLOSE_LAUNCHER（中转页仍为激活标签页）-> 激活原网页 openerTabId 并关闭中转页
  const validLauncherUrl = 'chrome-extension://mock-ext-id/launcher/launch.html?url=obsidian%3A%2F%2F';
  setActiveTab({ id: 202, active: true, windowId: 1 });
  await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 },
      resolve,
      { tab: { id: 202, windowId: 1 }, url: validLauncherUrl }
    );
  });
  assert.equal(updatedTabs.length, 1);
  assert.equal(updatedTabs[0].tabId, 100);
  assert.equal(updatedTabs[0].props.active, true);
  assert.deepEqual(removedTabs, [202]);

  // 1.2.1 非中转页（如普通网页）伪造 QLDOCK_CLOSE_LAUNCHER -> 直接拒绝且不关闭标签页
  const spoofResp = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 },
      resolve,
      { tab: { id: 299, windowId: 1 }, url: 'https://evil.example/page' }
    );
  });
  assert.equal(spoofResp.ok, false);
  assert.deepEqual(removedTabs, [202]);

  // 1.3 Popup 场景（sender.tab 为空）通过 tabs.query 自动获取当前激活标签页 ID (303) 作为 openerTabId
  setActiveTab({ id: 303, active: true, windowId: 1 });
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

  // 3. 恶意协议、file:// 与不完整网页链接 -> 拦截拒绝并返回 shared/protocol.js 规范错误信息
  await assert.rejects(
    () => store.openLink({ name: 'XSS', url: 'javascript:alert(1)' }),
    { message: protocol.validateUrl('javascript:alert(1)').reason }
  );
  await assert.rejects(
    () => store.openLink({ name: 'LocalFile', url: 'file:///C:/Windows/notepad.exe' }),
    { message: protocol.validateUrl('file:///C:/Windows/notepad.exe').reason }
  );
  await assert.rejects(
    () => store.openLink({ name: 'BadHttp', url: 'http://' }),
    { message: protocol.validateUrl('http://').reason }
  );
  assert.equal(createdTabs.length, 4);

  // 4. Firefox background.scripts 预加载场景（无 importScripts）也能正常路由与校验
  const ffEnv = createMockChrome();
  const ffContext = vm.createContext({
    chrome: ffEnv.mockChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error
  });
  for (const rel of ['shared/protocol.js', 'shared/store.js', 'background.js']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, ffContext, { filename: rel });
  }
  const ffRejectResp = await new Promise((resolve) => {
    ffEnv.mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_LINK', name: 'LocalFile', url: 'file:///etc/hosts' },
      resolve
    );
  });
  assert.equal(ffRejectResp.ok, false);
  assert.equal(ffRejectResp.error, protocol.validateUrl('file:///etc/hosts').reason);
});

test('background.js closeLauncherTab：仅在中转页处于焦点时激活 openerTabId，后台或跨窗口关闭不抢占焦点', async () => {
  const { mockChrome, removedTabs, updatedTabs, setActiveTab } = createMockChrome();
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

  const validLauncherUrl = 'chrome-extension://mock-ext-id/launcher/launch.html?url=vscode%3A%2F%2F';

  // 1. 中转页为当前激活标签页 -> 激活 openerTabId 并关闭中转页
  setActiveTab({ id: 210, active: true, windowId: 1 });
  await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 },
      resolve,
      { tab: { id: 210, windowId: 1 }, url: validLauncherUrl }
    );
  });
  assert.equal(updatedTabs.length, 1);
  assert.equal(updatedTabs[0].tabId, 100);
  assert.equal(updatedTabs[0].props.active, true);
  assert.deepEqual(removedTabs, [210]);

  // 2. 用户已切换到同窗口其他标签页（215 为激活页）-> 仅关闭中转页 211，不调用 tabs.update
  setActiveTab({ id: 215, active: true, windowId: 1 });
  await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 },
      resolve,
      { tab: { id: 211, windowId: 1 }, url: validLauncherUrl }
    );
  });
  assert.equal(updatedTabs.length, 1);
  assert.deepEqual(removedTabs, [210, 211]);

  // 3. 用户已切换到另一个浏览器窗口（窗口 2 的标签页 401 为焦点页）-> 仅关闭中转页 212，不调用 tabs.update
  setActiveTab({ id: 401, active: true, windowId: 2 });
  await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 },
      resolve,
      { tab: { id: 212, windowId: 1 }, url: validLauncherUrl }
    );
  });
  assert.equal(updatedTabs.length, 1);
  assert.deepEqual(removedTabs, [210, 211, 212]);
});

function runLauncherEnv({ search, knownSchemes = {}, silentSendMessage = false }) {
  const { mockChrome, storageData } = createMockChrome();
  if (Object.keys(knownSchemes).length > 0) {
    storageData.qldock_known_schemes_v1 = { ...knownSchemes };
  }
  globalThis.chrome = mockChrome;

  const sentMessages = [];
  const pendingCallbacks = [];
  const origSendMessage = mockChrome.runtime.sendMessage.bind(mockChrome.runtime);
  mockChrome.runtime.sendMessage = (msg, cb) => {
    sentMessages.push({ ...msg });
    if (silentSendMessage) {
      if (cb) pendingCallbacks.push(cb);
      return;
    }
    origSendMessage(msg, cb);
  };

  function makeElement(initialDisplay = '') {
    const listeners = {};
    return {
      textContent: '',
      disabled: false,
      style: { display: initialDisplay },
      classList: {
        classes: new Set(),
        add(c) {
          this.classes.add(c);
        }
      },
      addEventListener(type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      async trigger(type) {
        for (const fn of listeners[type] || []) {
          await fn();
        }
      }
    };
  }

  const elements = {
    title: makeElement(''),
    urlBox: makeElement(''),
    status: makeElement(''),
    retryBtn: makeElement(''),
    markKnownBtn: makeElement('none'),
    pauseBtn: makeElement('none'),
    revokeKnownBtn: makeElement('none'),
    closeBtn: makeElement('')
  };

  const docListeners = {};
  const document = {
    hidden: false,
    getElementById(id) {
      return elements[id];
    },
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    dispatchEvent(type) {
      for (const fn of docListeners[type] || []) {
        fn();
      }
    }
  };

  let now = 0;
  let nextTimerId = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, delay = 0) => {
    const id = nextTimerId++;
    timers.set(id, { fn, runAt: now + delay });
    return id;
  };
  const fakeClearTimeout = (id) => {
    timers.delete(id);
  };
  const advanceTime = async (ms) => {
    now += ms;
    while (true) {
      let nextEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.runAt <= now && (!nextEntry || entry.runAt < nextEntry.entry.runAt)) {
          nextEntry = { id, entry };
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry.id);
      await nextEntry.entry.fn();
    }
  };

  let windowClosed = false;
  let windowCloseCount = 0;
  const windowObj = {
    location: { search, href: '' },
    chrome: mockChrome,
    QLDock: { protocol, store },
    close() {
      windowClosed = true;
      windowCloseCount += 1;
    }
  };

  const launchCode = fs.readFileSync(path.join(ROOT, 'launcher/launch.js'), 'utf8');
  vm.runInNewContext(launchCode, {
    window: windowObj,
    document,
    URLSearchParams,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    Promise
  });

  return {
    elements,
    document,
    windowObj,
    storageData,
    sentMessages,
    pendingCallbacks,
    advanceTime,
    isWindowClosed: () => windowClosed,
    getWindowCloseCount: () => windowCloseCount
  };
}

test('launcher/launch.js 首次打开协议：切走标签页不误标已授权也不关闭，显式点击按钮才记住或关闭', async () => {
  // 1. visibilitychange (document.hidden = true) 不写入 qldock_known_schemes_v1 也不关闭标签页
  const env1 = runLauncherEnv({
    search: '?url=' + encodeURIComponent('UninstalledApp://open?x=1') + '&name=TestApp&openerTabId=100'
  });

  assert.equal(env1.elements.markKnownBtn.style.display, '');
  assert.equal(env1.elements.closeBtn.style.display, '');
  assert.equal(env1.elements.pauseBtn.style.display, 'none');
  assert.ok(env1.elements.status.textContent.includes('始终允许'));
  assert.ok(env1.elements.status.textContent.includes('已勾选，以后自动关'));

  env1.document.hidden = true;
  env1.document.dispatchEvent('visibilitychange');
  await env1.advanceTime(5000);

  assert.equal(env1.windowObj.location.href, 'UninstalledApp://open?x=1');
  assert.equal(env1.storageData.qldock_known_schemes_v1, undefined);
  assert.equal(env1.sentMessages.length, 0);
  assert.equal(env1.isWindowClosed(), false);

  // 2. 点击 markKnownBtn 显式确认 -> 保存规范化协议名并发送 QLDOCK_CLOSE_LAUNCHER
  await env1.elements.markKnownBtn.trigger('click');
  assert.deepEqual(env1.storageData.qldock_known_schemes_v1, { uninstalledapp: true });
  assert.deepEqual(env1.sentMessages, [{ type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 }]);

  // 3. 点击 closeBtn -> 仅关闭中转页，不写入 qldock_known_schemes_v1
  const env2 = runLauncherEnv({
    search: '?url=' + encodeURIComponent('AnotherApp://launch') + '&name=Another&openerTabId=100'
  });
  await env2.elements.closeBtn.trigger('click');
  assert.equal(env2.storageData.qldock_known_schemes_v1, undefined);
  assert.deepEqual(env2.sentMessages, [{ type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 }]);
});

test('launcher/launch.js 已授权协议（known=1）：保留 950ms 自动关闭与暂停关闭按钮', async () => {
  // 1. 未点击暂停 -> 950ms 后自动关闭
  const envAuto = runLauncherEnv({
    search: '?url=' + encodeURIComponent('obsidian://open?vault=Work') + '&name=Obsidian&openerTabId=100&known=1'
  });
  assert.equal(envAuto.elements.pauseBtn.style.display, '');
  assert.equal(envAuto.elements.markKnownBtn.style.display, 'none');
  await envAuto.advanceTime(949);
  assert.equal(envAuto.sentMessages.length, 0);
  await envAuto.advanceTime(1);
  assert.deepEqual(envAuto.sentMessages, [{ type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 }]);

  // 2. 点击 pauseBtn -> 取消自动关闭
  const envPaused = runLauncherEnv({
    search: '?url=' + encodeURIComponent('obsidian://open?vault=Work') + '&name=Obsidian&openerTabId=100&known=1'
  });
  await envPaused.elements.pauseBtn.trigger('click');
  assert.equal(envPaused.elements.pauseBtn.style.display, 'none');
  await envPaused.advanceTime(2000);
  assert.equal(envPaused.sentMessages.length, 0);
});

test('extract-changelog.mjs：从 CHANGELOG.md 精准提取对应版本更新日志', () => {
  const md = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const v140 = extractVersionNotes(md, 'v1.4.0');
  assert.ok(v140.includes('完整键盘导航与无障碍增强'));
  assert.equal(v140.includes('修复同源中转页首次授权误关问题'), false);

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

test('reg-parser.js：过滤 CLSID/Interface/TypeLib 容器子树、非命令子键与多行 hex(2) 续行且 skippedKeys 计数一致', () => {
  const ignoredHex = encodeHexUtf16Z('%SystemRoot%\\System32\\shell32.dll');
  const ignoredHalf = Math.floor(ignoredHex.length / 2);
  const ignoredComma = ignoredHex.indexOf(',', ignoredHalf);
  const splitIgnoredHex =
    ignoredHex.slice(0, ignoredComma + 1) + '\\\r\n  ' + ignoredHex.slice(ignoredComma + 1);

  const cmdHex = encodeHexUtf16Z('"%LocalAppData%\\Programs\\MyCli\\MyCli.exe" "%1"');
  const cmdHalf = Math.floor(cmdHex.length / 2);
  const cmdComma = cmdHex.indexOf(',', cmdHalf);
  const splitCmdHex =
    cmdHex.slice(0, cmdComma + 1) + '\\\r\n  ' + cmdHex.slice(cmdComma + 1);

  const sampleReg = [
    'Windows Registry Editor Version 5.00',
    '',
    // 标准 Windows 非协议容器根键（CLSID / Interface / TypeLib / AppID / WOW6432Node）共 5 个节
    '[HKEY_CLASSES_ROOT\\CLSID\\{00000000-0000-0000-0000-000000000001}\\InprocServer32]',
    `@=hex(2):${splitIgnoredHex}`,
    '"ThreadingModel"="Apartment"',
    '',
    '[HKEY_CLASSES_ROOT\\Interface\\{00000000-0000-0000-0000-000000000002}]',
    '@="IMockInterface"',
    '',
    '[HKEY_CLASSES_ROOT\\TypeLib\\{00000000-0000-0000-0000-000000000003}\\1.0]',
    '@="Mock Type Library"',
    '',
    '[HKEY_LOCAL_MACHINE\\Software\\Classes\\AppID\\{00000000-0000-0000-0000-000000000004}]',
    '@="MockAppId"',
    '',
    '[HKEY_CLASSES_ROOT\\WOW6432Node\\CLSID\\{00000000-0000-0000-0000-000000000005}]',
    '"URL Protocol"=""',
    '',
    // 非协议普通键及其多层嵌套子键（共 3 个节，应全部计入 skippedKeys）
    '[HKEY_CLASSES_ROOT\\CustomDocType]',
    '@="Custom Document"',
    '',
    '[HKEY_CLASSES_ROOT\\CustomDocType\\DefaultIcon]',
    `@=hex(2):${splitIgnoredHex}`,
    '',
    '[HKEY_CLASSES_ROOT\\CustomDocType\\shell\\open\\command]',
    '@="\\"C:\\\\Apps\\\\Viewer.exe\\" \\"%1\\""',
    '',
    // 有效协议：根键含无关多行 hex(2) 值，随后为大小写混合的 URL Protocol 标记与嵌套非命令子键
    '[HKEY_CLASSES_ROOT\\mycli]',
    `"IgnoredExpand"=hex(2):${splitIgnoredHex}`,
    '"url protocol"=""',
    '@="URL:My CLI Tool Protocol"',
    '',
    '[HKEY_CLASSES_ROOT\\mycli\\DefaultIcon]',
    '@="C:\\\\Programs\\\\MyCli\\\\MyCli.exe,0"',
    '',
    '[HKEY_CLASSES_ROOT\\mycli\\shell\\open]',
    '"FriendlyAppName"="MyCli"',
    '',
    '[HKEY_CLASSES_ROOT\\mycli\\shell\\open\\command]',
    `"IgnoredCmdMeta"=hex(2):${splitIgnoredHex}`,
    `@=hex(2):${splitCmdHex}`,
    '',
    // 有效协议在根键撤销 "URL Protocol"=-，其根键与子键（共 2 个节）应全部计入 skippedKeys
    '[HKEY_CURRENT_USER\\Software\\Classes\\revokedcli]',
    '"URL Protocol"=""',
    '"URL Protocol"=-',
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\revokedcli\\DefaultIcon]',
    '@="C:\\\\Programs\\\\Revoked\\\\app.exe,0"'
  ].join('\r\n');

  const parsed = regParser.parseRegBuffer(encodeUtf16LeWithBom(sampleReg));

  assert.equal(parsed.protocols.length, 1);
  assert.deepEqual(
    {
      scheme: parsed.protocols[0].scheme,
      url: parsed.protocols[0].url,
      name: parsed.protocols[0].name,
      description: parsed.protocols[0].description,
      command: parsed.protocols[0].command,
      scope: parsed.protocols[0].scope
    },
    {
      scheme: 'mycli',
      url: 'mycli://',
      name: 'My CLI Tool',
      description: 'URL:My CLI Tool Protocol',
      command: '"%LocalAppData%\\Programs\\MyCli\\MyCli.exe" "%1"',
      scope: 'HKCR'
    }
  );
  // 5 个容器子树节 + 3 个 CustomDocType 节 + 2 个 revokedcli 节 = 10
  assert.equal(parsed.skippedKeys, 10);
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
  assert.deepEqual(builtFfManifest.background.scripts, [
    'shared/protocol.js',
    'shared/store.js',
    'background.js'
  ]);
  assert.equal(builtFfManifest.background.service_worker, undefined);
});

test('store 作用域读取与 onChange 增量同步：设置写入不读取/规范化 items，变更监听零额外读取', async () => {
  const { mockChrome } = createMockChrome();
  const getCalls = [];
  const origGet = mockChrome.storage.local.get.bind(mockChrome.storage.local);
  mockChrome.storage.local.get = (keys, cb) => {
    getCalls.push(Array.isArray(keys) ? keys.slice() : [keys]);
    return origGet(keys, cb);
  };
  globalThis.chrome = mockChrome;

  let validateUrlCalls = 0;
  const origValidateUrl = protocol.validateUrl;
  protocol.validateUrl = (...args) => {
    validateUrlCalls += 1;
    return origValidateUrl(...args);
  };

  try {
    // 预置 5 个快捷方式
    await store.addItemsBatch([
      { name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' },
      { name: 'Obsidian', url: 'obsidian://', iconType: 'emoji', iconValue: '📝' },
      { name: 'Steam', url: 'steam://open/main', iconType: 'emoji', iconValue: '🎮' },
      { name: 'GitHub', url: 'https://github.com', iconType: 'auto' },
      { name: 'Mail', url: 'mailto:dev@example.com', iconType: 'auto' }
    ]);

    // 模拟 20 个已打开标签页订阅 onChange
    const receivedByTab = [];
    const unsubs = Array.from({ length: 20 }, (_, idx) =>
      store.onChange((delta) => {
        receivedByTab.push({ idx, delta });
      })
    );

    // 1. saveSettings 仅读取 qldock_settings_v1（共 1 次 get），0 次 normalizeItem，20 个监听器 0 次额外 get
    getCalls.length = 0;
    validateUrlCalls = 0;
    receivedByTab.length = 0;

    await store.saveSettings({ topPercent: 55 });
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_SETTINGS]]);
    assert.equal(validateUrlCalls, 0);
    assert.equal(receivedByTab.length, 20);
    for (const entry of receivedByTab) {
      assert.equal(Object.prototype.hasOwnProperty.call(entry.delta, 'items'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(entry.delta, 'settings'), true);
      assert.equal(entry.delta.settings.topPercent, 55);
    }

    // 2. toggleHiddenHost 仅读取 qldock_settings_v1，0 次 normalizeItem
    getCalls.length = 0;
    validateUrlCalls = 0;
    receivedByTab.length = 0;

    await store.toggleHiddenHost('example.com', true);
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_SETTINGS]]);
    assert.equal(validateUrlCalls, 0);
    assert.equal(receivedByTab.length, 20);
    assert.equal(receivedByTab[0].delta.settings.hiddenHosts.includes('example.com'), true);

    // 取消 19 个标签页监听，保留 1 个监听验证 items mutator 行为
    for (let i = 1; i < unsubs.length; i++) unsubs[i]();

    // 3. addItem 仅读取 qldock_items_v1，监听器 0 次 get，且不二次规范化已规范化数组
    getCalls.length = 0;
    receivedByTab.length = 0;
    const added = await store.addItem({ name: 'Notion', url: 'notion://', iconType: 'auto' });
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_ITEMS]]);
    assert.equal(receivedByTab.length, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(receivedByTab[0].delta, 'items'), true);
    assert.equal(Object.prototype.hasOwnProperty.call(receivedByTab[0].delta, 'settings'), false);
    assert.equal(receivedByTab[0].delta.items.length, 6);

    // 4. updateItem / moveItem / reorderItems 仅读取 qldock_items_v1；removeItem 仅读取 qldock_items_v1 与 qldock_usage_v1
    const firstId = added.items[0].id;
    const secondId = added.items[1].id;

    getCalls.length = 0;
    await store.updateItem(added.item.id, { name: 'Notion App' });
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_ITEMS]]);

    getCalls.length = 0;
    await store.moveItem(secondId, -1);
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_ITEMS]]);

    getCalls.length = 0;
    await store.reorderItems(firstId, secondId);
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_ITEMS]]);

    // 取消最后一个监听器以精确检验写入阶段不做二次 normalizeItem
    unsubs[0]();
    getCalls.length = 0;
    validateUrlCalls = 0;
    await store.removeItem(added.item.id);
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_ITEMS, store.STORAGE_KEY_USAGE]]);
    // 仅有 loadItems() 对现有 6 项规范化 1 次，不会在写入时再跑 5 次
    assert.equal(validateUrlCalls, 6);

    // 5. importFromJson：带 settings 时 0 次 get；不带 settings 时仅读 qldock_settings_v1
    getCalls.length = 0;
    const withSettings = await store.importFromJson(
      JSON.stringify({
        settings: { side: 'left', layout: 'list', theme: 'dark' },
        items: [{ name: 'VS Code', url: 'vscode://', iconType: 'auto' }]
      })
    );
    assert.deepEqual(getCalls, []);
    assert.equal(withSettings.items.length, 1);
    assert.equal(withSettings.settings.side, 'left');

    getCalls.length = 0;
    const withoutSettings = await store.importFromJson(
      JSON.stringify({
        items: [{ name: 'Obsidian', url: 'obsidian://', iconType: 'auto' }]
      })
    );
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_SETTINGS]]);
    assert.equal(withoutSettings.items.length, 1);
    assert.equal(withoutSettings.settings.side, 'left');
  } finally {
    protocol.validateUrl = origValidateUrl;
  }
});

function createMockDom() {
  class MockClassList {
    constructor(node) {
      this.node = node;
    }
    _list() {
      return (this.node.className || '').split(/\s+/).filter(Boolean);
    }
    add(...cls) {
      const set = new Set(this._list());
      for (const c of cls) if (c) set.add(c);
      this.node.className = Array.from(set).join(' ');
    }
    remove(...cls) {
      const set = new Set(this._list());
      for (const c of cls) set.delete(c);
      this.node.className = Array.from(set).join(' ');
    }
    toggle(c, force) {
      const set = new Set(this._list());
      const next = force === undefined ? !set.has(c) : Boolean(force);
      if (next) set.add(c);
      else set.delete(c);
      this.node.className = Array.from(set).join(' ');
      return next;
    }
    contains(c) {
      return this._list().includes(c);
    }
  }

  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.className = '';
      this.classList = new MockClassList(this);
      this.style = {};
      this.attributes = {};
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this._textContent = '';
      this.textContentClearCount = 0;
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(val) {
      this._textContent = val === undefined || val === null ? '' : String(val);
      if (this._textContent === '') {
        this.textContentClearCount += 1;
        this.children.length = 0;
      }
    }
    appendChild(child) {
      if (child && child.isFragment) {
        for (const c of child.children) {
          c.parentNode = this;
          this.children.push(c);
        }
        child.children.length = 0;
        return child;
      }
      if (child) {
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    }
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
      }
    }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    focus() {}
    querySelectorAll() {
      return [];
    }
  }

  function findByClass(root, cls) {
    if (!root) return null;
    if (root.classList && root.classList.contains(cls)) return root;
    for (const c of root.children || []) {
      const found = findByClass(c, cls);
      if (found) return found;
    }
    return null;
  }

  const document = {
    createElement(tag) {
      return new MockElement(tag);
    },
    createDocumentFragment() {
      return {
        isFragment: true,
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        }
      };
    }
  };

  const window = {
    addEventListener() {},
    removeEventListener() {}
  };

  return { document, window, container: new MockElement('div'), findByClass };
}

test('panel.js mountPanel 选择性刷新：非 layout 设置变更不重建列表 DOM，layout 与 items 变更按需刷新', async () => {
  const { mockChrome } = createMockChrome();
  globalThis.chrome = mockChrome;

  // 预置快捷方式
  await store.addItemsBatch([
    { name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' },
    { name: 'Obsidian', url: 'obsidian://', iconType: 'emoji', iconValue: '📝' }
  ]);

  const { document, window, container, findByClass } = createMockDom();
  const panelCode = fs.readFileSync(path.join(ROOT, 'shared/panel.js'), 'utf8');
  const sandbox = {
    QLDock: { store, protocol, regParser },
    document,
    window,
    chrome: mockChrome,
    setTimeout,
    clearTimeout,
    Set,
    Promise,
    Error,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    JSON,
    encodeURIComponent
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(panelCode, sandbox, { filename: 'shared/panel.js' });

  const settingsNotifications = [];
  const mounted = sandbox.QLDock.mountPanel(container, {
    mode: 'dock',
    onSettingsChange(s) {
      settingsNotifications.push(s);
    }
  });

  // 等待 init() 异步 loadAll 完成渲染
  await new Promise((r) => setTimeout(r, 10));

  const body = findByClass(container, 'ql-body');
  assert.ok(body, '应渲染 ql-body');
  const itemsHost = body.children[0];
  assert.ok(itemsHost, '应存在 itemsHost 容器');
  const header = findByClass(container, 'ql-header');
  const layoutBtn = findByClass(header, 'ql-icon-btn');
  assert.equal(layoutBtn.textContent, '☰');

  const initialGridNode = itemsHost.children[0];
  assert.ok(initialGridNode.classList.contains('ql-grid'));

  // 重置计数
  itemsHost.textContentClearCount = 0;
  settingsNotifications.length = 0;

  // 1. 非 layout 设置变更（topPercent / theme / side / hoverOpen / launchMode / hiddenHosts）
  // 应触发 notifySettings，但 0 次重建列表 DOM
  await store.saveSettings({ topPercent: 55 });
  await store.saveSettings({ theme: 'dark' });
  await store.saveSettings({ side: 'left' });
  await store.saveSettings({ hoverOpen: false });
  await store.saveSettings({ launchMode: 'relay' });
  await store.toggleHiddenHost('example.com', true);

  assert.equal(settingsNotifications.length, 6);
  assert.equal(itemsHost.textContentClearCount, 0);
  assert.equal(itemsHost.children[0], initialGridNode, '列表 DOM 节点应保持原样未被销毁重建');
  assert.equal(mounted.getSettings().topPercent, 55);
  assert.equal(mounted.getSettings().theme, 'dark');
  assert.equal(mounted.getSettings().hiddenHosts.includes('example.com'), true);

  // 2. 切换 layout: grid -> list 应触发 notifySettings、更新按钮并重建列表容器
  await store.saveSettings({ layout: 'list' });
  assert.equal(settingsNotifications.length, 7);
  assert.equal(itemsHost.textContentClearCount, 1);
  assert.equal(layoutBtn.textContent, '⊞');
  assert.ok(itemsHost.children[0].classList.contains('ql-list'));

  // 3. 切换 layout: list -> grid 应再次更新按钮并重建列表容器
  await store.saveSettings({ layout: 'grid' });
  assert.equal(settingsNotifications.length, 8);
  assert.equal(itemsHost.textContentClearCount, 2);
  assert.equal(layoutBtn.textContent, '☰');
  assert.ok(itemsHost.children[0].classList.contains('ql-grid'));

  // 4. items 变更应重建列表容器，且不重复调用 notifySettings
  await store.addItem({ name: 'Steam', url: 'steam://open/main', iconType: 'emoji', iconValue: '🎮' });
  assert.equal(settingsNotifications.length, 8);
  assert.equal(itemsHost.textContentClearCount, 3);
  assert.equal(itemsHost.children[0].children.length, 3);

  mounted.destroy();
});

function createDockTestHarness({ hostname = 'example.com', initialStorage = {}, deferInitialGet = false, mountPanelSpy = null, enableResizeObserver = false } = {}) {
  const storageData = structuredClone(initialStorage);
  const storageReads = [];
  const changeListeners = [];
  const pendingGets = [];
  const resizeObservers = [];

  class FakeClassList {
    constructor() {
      this._set = new Set();
    }
    add(...names) {
      for (const n of names) if (n) this._set.add(n);
    }
    remove(...names) {
      for (const n of names) this._set.delete(n);
    }
    toggle(name, force) {
      if (force === undefined) {
        if (this._set.has(name)) {
          this._set.delete(name);
          return false;
        }
        this._set.add(name);
        return true;
      }
      if (force) {
        this._set.add(name);
        return true;
      }
      this._set.delete(name);
      return false;
    }
    contains(name) {
      return this._set.has(name);
    }
  }

  class FakeElement {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.id = '';
      this._className = '';
      this.classList = new FakeClassList();
      const styleBacking = { cssText: '', display: '', top: '', bottom: '' };
      this.styleWrites = { top: 0, bottom: 0 };
      const styleWrites = this.styleWrites;
      this.style = {
        get cssText() { return styleBacking.cssText; },
        set cssText(v) { styleBacking.cssText = v; },
        get display() { return styleBacking.display; },
        set display(v) { styleBacking.display = v; },
        get top() { return styleBacking.top; },
        set top(v) { styleWrites.top += 1; styleBacking.top = v; },
        get bottom() { return styleBacking.bottom; },
        set bottom(v) { styleWrites.bottom += 1; styleBacking.bottom = v; }
      };
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this._textContent = '';
      this.shadowRoot = null;
      this.activeElement = null;
      this.offsetHeightReads = 0;
      this.mockOffsetHeight = 0;
    }
    get className() {
      return this._className;
    }
    set className(v) {
      this._className = String(v || '');
      this.classList = new FakeClassList();
      for (const part of this._className.split(/\s+/)) {
        if (part) this.classList.add(part);
      }
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(v) {
      this._textContent = String(v ?? '');
      if (this._textContent === '') {
        this.children = [];
        const root = this._getRootNode();
        if (root && root.activeElement && !root.contains(root.activeElement)) {
          root.activeElement = null;
        }
      }
    }
    get offsetHeight() {
      this.offsetHeightReads += 1;
      return this.mockOffsetHeight;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    appendChild(child) {
      if (child && child.isFragment) {
        for (const c of child.children) {
          c.parentNode = this;
          this.children.push(c);
        }
        child.children = [];
        return child;
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    _getRootNode() {
      let cur = this;
      while (cur.parentNode) cur = cur.parentNode;
      return cur;
    }
    contains(node) {
      if (!node) return false;
      if (node === this) return true;
      return this.children.some((c) => c.contains(node));
    }
    focus() {
      const root = this._getRootNode();
      if (root && root.tagName === '#SHADOW-ROOT') {
        root.activeElement = this;
      }
      this.dispatchEvent({ type: 'focus', bubbles: false });
      this.dispatchEvent({ type: 'focusin', bubbles: true });
    }
    blur() {
      const root = this._getRootNode();
      if (root && root.activeElement === this) {
        root.activeElement = null;
      }
      this.dispatchEvent({ type: 'blur', bubbles: false });
      this.dispatchEvent({ type: 'focusout', bubbles: true, relatedTarget: null });
    }
    click() {
      this.dispatchEvent({ type: 'click', bubbles: true });
    }
    remove() {
      if (this.parentNode) {
        const root = this._getRootNode();
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
        if (root && root.activeElement && !root.contains(root.activeElement)) {
          root.activeElement = null;
        }
      }
    }
    attachShadow() {
      this.shadowRoot = new FakeElement('#shadow-root');
      return this.shadowRoot;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this.listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      ev.preventDefault = ev.preventDefault || (() => { ev.defaultPrevented = true; });
      ev.stopPropagation = ev.stopPropagation || (() => { ev.propagationStopped = true; });
      const arr = this.listeners.get(ev.type) || [];
      for (const fn of arr.slice()) fn(ev);
      if (ev.bubbles && !ev.propagationStopped && this.parentNode) {
        this.parentNode.dispatchEvent(ev);
      }
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const res = [];
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      const walk = (node) => {
        for (const c of node.children) {
          if (cls && c.classList.contains(cls)) res.push(c);
          walk(c);
        }
      };
      walk(this);
      return res;
    }
  }

  const docEl = new FakeElement('html');
  const docListeners = new Map();
  const winListeners = new Map();

  const mockDocument = {
    documentElement: docEl,
    body: docEl,
    fullscreenElement: null,
    webkitFullscreenElement: null,
    createElement(tag) {
      return new FakeElement(tag);
    },
    createDocumentFragment() {
      const frag = new FakeElement('#document-fragment');
      frag.isFragment = true;
      return frag;
    },
    getElementById(id) {
      return docEl.children.find((c) => c.id === id) || null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const arr = docListeners.get(ev.type) || [];
      for (const fn of arr.slice()) fn(ev);
    }
  };

  let firstGetDeferred = deferInitialGet;
  const mockChrome = {
    runtime: { lastError: null },
    storage: {
      local: {
        get(keys, cb) {
          const list = Array.isArray(keys) ? keys : [keys];
          storageReads.push(Array.from(list));
          const out = {};
          for (const k of list) {
            if (Object.prototype.hasOwnProperty.call(storageData, k)) {
              out[k] = structuredClone(storageData[k]);
            }
          }
          if (firstGetDeferred) {
            firstGetDeferred = false;
            pendingGets.push(() => cb(out));
          } else {
            queueMicrotask(() => cb(out));
          }
        },
        set(payload, cb) {
          const changes = {};
          for (const [k, v] of Object.entries(payload)) {
            changes[k] = { oldValue: storageData[k], newValue: structuredClone(v) };
            storageData[k] = structuredClone(v);
          }
          if (cb) queueMicrotask(cb);
          for (const fn of changeListeners.slice()) {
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

  const sandbox = {
    document: mockDocument,
    chrome: mockChrome,
    innerHeight: 800,
    innerWidth: 1280,
    location: { hostname },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchWindowEvent(ev) {
      const arr = winListeners.get(ev.type) || [];
      for (const fn of arr.slice()) fn(ev);
    },
    URL,
    Intl,
    Set,
    Map,
    Promise,
    Error,
    Array,
    Object,
    Number,
    Boolean,
    String,
    Math,
    Date,
    JSON,
    RegExp,
    setTimeout,
    clearTimeout,
    console
  };
  if (enableResizeObserver) {
    sandbox.ResizeObserver = class MockResizeObserver {
      constructor(cb) {
        this.cb = cb;
        this.observed = new Set();
        this.observeCalls = 0;
        this.unobserveCalls = 0;
        this.disconnectCalls = 0;
        resizeObservers.push(this);
      }
      observe(target) {
        this.observeCalls += 1;
        this.observed.add(target);
      }
      unobserve(target) {
        this.unobserveCalls += 1;
        this.observed.delete(target);
      }
      disconnect() {
        this.disconnectCalls += 1;
        this.observed.clear();
      }
      trigger(entries = []) {
        this.cb(entries, this);
      }
    };
  }
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }

  let mountPanelCalls = 0;
  const origMountPanel = sandbox.QLDock.mountPanel;
  sandbox.QLDock.mountPanel = function (container, options) {
    mountPanelCalls += 1;
    if (mountPanelSpy) {
      return mountPanelSpy(container, options, origMountPanel);
    }
    return origMountPanel(container, options);
  };

  const dockCode = fs.readFileSync(path.join(ROOT, 'content/dock.js'), 'utf8');
  vm.runInContext(dockCode, ctx, { filename: 'content/dock.js' });

  const host = docEl.children.find((c) => c.id === 'qldock-extension-host');
  const shadow = host.shadowRoot;
  const wrap = shadow.querySelector('.ql-dock-wrap');
  const handleHit = shadow.querySelector('.ql-handle-hit');
  const drawer = shadow.querySelector('.ql-dock-drawer');

  return {
    sandbox,
    mockDocument,
    mockChrome,
    storageData,
    storageReads,
    changeListeners,
    pendingGets,
    host,
    shadow,
    wrap,
    handleHit,
    drawer,
    resizeObservers,
    getMountPanelCalls: () => mountPanelCalls,
    flushInitialGet() {
      while (pendingGets.length > 0) pendingGets.shift()();
    },
    async settle(ms = 20) {
      await new Promise((r) => setTimeout(r, ms));
    }
  };
}

test('store.loadSettings 与 store.onSettingsChange 仅读取 qldock_settings_v1', async () => {
  const { mockChrome, storageData } = createMockChrome();
  storageData[store.STORAGE_KEY_ITEMS] = [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'auto', iconValue: '' }];
  storageData[store.STORAGE_KEY_SETTINGS] = { side: 'left', topPercent: 30, theme: 'dark', hoverOpen: false, hiddenHosts: ['blocked.test'] };

  const readKeys = [];
  const origGet = mockChrome.storage.local.get;
  mockChrome.storage.local.get = (keys, cb) => {
    readKeys.push(Array.isArray(keys) ? keys.slice() : [keys]);
    return origGet(keys, cb);
  };
  globalThis.chrome = mockChrome;

  const settings = await store.loadSettings();
  assert.equal(settings.side, 'left');
  assert.equal(settings.topPercent, 30);
  assert.equal(settings.theme, 'dark');
  assert.equal(settings.hoverOpen, false);
  assert.deepEqual(readKeys, [[store.STORAGE_KEY_SETTINGS]]);

  const received = [];
  const unsub = store.onSettingsChange((s) => received.push(s));

  // 仅更新 items 不应触发 onSettingsChange 或读取 storage
  readKeys.length = 0;
  await new Promise((resolve) => mockChrome.storage.local.set({ [store.STORAGE_KEY_ITEMS]: [] }, resolve));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(received.length, 0);
  assert.equal(readKeys.length, 0);

  // 更新 settings 应仅读取 qldock_settings_v1 并触发回调
  await store.saveSettings({ side: 'right', theme: 'light' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(received.length, 1);
  assert.equal(received[0].side, 'right');
  assert.equal(received[0].theme, 'light');
  assert.ok(readKeys.every((keys) => keys.length === 1 && keys[0] === store.STORAGE_KEY_SETTINGS));

  unsub();
});

test('content/dock.js 懒挂载：正常页面仅读 settings，首次悬停/点击才挂载 panel 并重算高度', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    deferInitialGet: true,
    initialStorage: {
      qldock_items_v1: [
        { id: '1', name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' },
        { id: '2', name: 'Obsidian', url: 'obsidian://', iconType: 'emoji', iconValue: '📝' }
      ],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 75,
        hoverOpen: true,
        theme: 'light',
        hiddenHosts: []
      }
    }
  });

  // 初始 loadSettings 完成前 host 必须隐藏，防止黑名单站点闪烁
  assert.equal(harness.host.style.display, 'none');
  assert.equal(harness.getMountPanelCalls(), 0);
  assert.equal(harness.drawer.children.length, 0);

  harness.flushInitialGet();
  await harness.settle();

  // 仅读取 qldock_settings_v1，未读取 qldock_items_v1，抽屉为空，host 变为可见
  assert.deepEqual(harness.storageReads, [['qldock_settings_v1']]);
  assert.equal(harness.host.style.display, '');
  assert.equal(harness.host.getAttribute('data-theme'), 'light');
  assert.equal(harness.handleHit.style.top, '75%');
  assert.equal(harness.getMountPanelCalls(), 0);
  assert.equal(harness.drawer.children.length, 0);
  assert.equal(harness.drawer.offsetHeightReads, 0);
  assert.equal(harness.changeListeners.length, 1);

  // 点击展开：立即挂载 panel（仅一次），取消挂载前监听，并等待 onReady 后用渲染高度重算定位
  harness.drawer.mockOffsetHeight = 460;
  harness.handleHit.dispatchEvent({ type: 'click' });
  assert.equal(harness.getMountPanelCalls(), 1);
  assert.equal(harness.wrap.classList.contains('is-open'), true);
  // 挂载前 onSettingsChange 已取消，由 mountPanel 的 onChange 接管（总监听器数仍为 1）
  assert.equal(harness.changeListeners.length, 1);
  const readsBeforeReady = harness.drawer.offsetHeightReads;
  assert.ok(readsBeforeReady >= 1);

  await harness.settle();
  // init() 完成后 onReady() 应再次调用 positionDrawer() 读取渲染后的 offsetHeight
  assert.ok(harness.drawer.offsetHeightReads > readsBeforeReady);
  assert.equal(harness.drawer.querySelectorAll('.ql-card').length, 2);

  // 关闭后再次点击展开，不重复调用 mountPanel
  harness.handleHit.dispatchEvent({ type: 'click' });
  assert.equal(harness.wrap.classList.contains('is-open'), false);
  harness.handleHit.dispatchEvent({ type: 'click' });
  assert.equal(harness.wrap.classList.contains('is-open'), true);
  assert.equal(harness.getMountPanelCalls(), 1);
});

test('content/dock.js 在 hiddenHosts 域名保持隐藏且永不调用 mountPanel', async () => {
  const harness = createDockTestHarness({
    hostname: 'secret.example.com',
    deferInitialGet: true,
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'auto', iconValue: '' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: ['secret.example.com']
      }
    }
  });

  // 加载前隐藏
  assert.equal(harness.host.style.display, 'none');

  harness.flushInitialGet();
  await harness.settle();

  // 加载后依然隐藏，未读 items，未挂载 panel
  assert.equal(harness.host.style.display, 'none');
  assert.deepEqual(harness.storageReads, [['qldock_settings_v1']]);
  assert.equal(harness.getMountPanelCalls(), 0);
  assert.equal(harness.drawer.children.length, 0);

  // 即使触发悬停或点击也不挂载
  harness.handleHit.dispatchEvent({ type: 'mouseenter' });
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle(130);
  assert.equal(harness.getMountPanelCalls(), 0);
  assert.equal(harness.wrap.classList.contains('is-open'), false);
});

test('content/dock.js 抽屉关闭时 window resize 不读取 drawer.offsetHeight 也不改写内联样式', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await harness.settle();

  assert.equal(harness.drawer.offsetHeightReads, 0);
  assert.equal(harness.drawer.style.top, '');
  assert.equal(harness.drawer.style.bottom, '');

  // 关闭状态下连续触发多次 resize
  harness.sandbox.innerHeight = 600;
  harness.sandbox.dispatchWindowEvent({ type: 'resize' });
  harness.sandbox.innerHeight = 900;
  harness.sandbox.dispatchWindowEvent({ type: 'resize' });

  assert.equal(harness.drawer.offsetHeightReads, 0);
  assert.equal(harness.drawer.style.top, '');
  assert.equal(harness.drawer.style.bottom, '');

  // 打开抽屉后再 resize，应当读取 offsetHeight 并更新定位样式
  harness.drawer.mockOffsetHeight = 360;
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  const readsAfterOpen = harness.drawer.offsetHeightReads;
  harness.sandbox.innerHeight = 720;
  harness.sandbox.dispatchWindowEvent({ type: 'resize' });
  assert.ok(harness.drawer.offsetHeightReads > readsAfterOpen);
  assert.ok(harness.drawer.style.top.endsWith('px'));
});

test('content/dock.js positionDrawer() 在短视口与极端 topPercent（8% / 88%）下将抽屉钳位在视口安全区内', async () => {
  const vh = 500;
  const mockHeight = 460;
  const expectedEstHeight = Math.min(520, Math.round(vh * 0.82), Math.max(mockHeight, 260)); // 410
  const maxOffset = vh - expectedEstHeight - 12; // 78

  // 极端顶部：topPercent = 8
  const topHarness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_settings_v1: {
        side: 'right',
        topPercent: 8,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await topHarness.settle();
  topHarness.sandbox.innerHeight = vh;
  topHarness.drawer.mockOffsetHeight = mockHeight;
  topHarness.handleHit.dispatchEvent({ type: 'click' });
  await topHarness.settle();

  const topPx = parseInt(topHarness.drawer.style.top, 10);
  assert.ok(Number.isFinite(topPx) && topPx >= 12, `期望 top >= 12，实际 ${topHarness.drawer.style.top}`);
  assert.ok(topPx <= maxOffset, `期望 top <= ${maxOffset}，实际 ${topHarness.drawer.style.top}`);
  assert.equal(topHarness.drawer.style.bottom, 'auto');

  // 极端底部：topPercent = 88
  const bottomHarness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_settings_v1: {
        side: 'right',
        topPercent: 88,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await bottomHarness.settle();
  bottomHarness.sandbox.innerHeight = vh;
  bottomHarness.drawer.mockOffsetHeight = mockHeight;
  bottomHarness.handleHit.dispatchEvent({ type: 'click' });
  await bottomHarness.settle();

  const bottomPx = parseInt(bottomHarness.drawer.style.bottom, 10);
  assert.ok(Number.isFinite(bottomPx) && bottomPx >= 12, `期望 bottom >= 12，实际 ${bottomHarness.drawer.style.bottom}`);
  assert.ok(bottomPx <= maxOffset, `期望 bottom <= ${maxOffset}，实际 ${bottomHarness.drawer.style.bottom}`);
  assert.equal(bottomHarness.drawer.style.top, 'auto');

  // 中下部短视口上限钳位：topPercent = 56 时不应超过 vh - estHeight - 12
  await new Promise((resolve) => {
    bottomHarness.mockChrome.storage.local.set(
      {
        qldock_settings_v1: {
          side: 'right',
          topPercent: 56,
          hoverOpen: true,
          theme: 'auto',
          hiddenHosts: []
        }
      },
      resolve
    );
  });
  await bottomHarness.settle();
  const clampedBottomPx = parseInt(bottomHarness.drawer.style.bottom, 10);
  assert.equal(clampedBottomPx, maxOffset);
  assert.equal(bottomHarness.drawer.style.top, 'auto');
});

test('content/dock.js 未挂载标签页响应外部 qldock_settings_v1 更新且不读取 qldock_items_v1', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'Steam', url: 'steam://open/main', iconType: 'auto', iconValue: '' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await harness.settle();
  assert.equal(harness.getMountPanelCalls(), 0);
  assert.equal(harness.host.style.display, '');

  // 从外部上下文（如 Popup）更新 settings：切换为左侧、深色、topPercent=24、加入 hiddenHosts
  await new Promise((resolve) => {
    harness.mockChrome.storage.local.set(
      {
        qldock_settings_v1: {
          side: 'left',
          topPercent: 24,
          hoverOpen: false,
          theme: 'dark',
          hiddenHosts: ['example.com']
        }
      },
      resolve
    );
  });
  await harness.settle();

  assert.equal(harness.host.getAttribute('data-theme'), 'dark');
  assert.equal(harness.wrap.classList.contains('is-left'), true);
  assert.equal(harness.handleHit.style.top, '24%');
  assert.equal(harness.host.style.display, 'none');
  assert.equal(harness.getMountPanelCalls(), 0);
  assert.ok(harness.storageReads.every((keys) => !keys.includes('qldock_items_v1')));

  // 再从 hiddenHosts 移除，恢复可见，但 hoverOpen 为 false 时悬停不应挂载
  await new Promise((resolve) => {
    harness.mockChrome.storage.local.set(
      {
        qldock_settings_v1: {
          side: 'left',
          topPercent: 24,
          hoverOpen: false,
          theme: 'dark',
          hiddenHosts: []
        }
      },
      resolve
    );
  });
  await harness.settle();

  assert.equal(harness.host.style.display, '');
  harness.handleHit.dispatchEvent({ type: 'mouseenter' });
  await harness.settle(130);
  assert.equal(harness.getMountPanelCalls(), 0);
  assert.ok(harness.storageReads.every((keys) => !keys.includes('qldock_items_v1')));
});

test('content/dock.js 悬停意图在 100ms 延迟期间立即预挂载面板并按时展开', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await harness.settle();
  assert.equal(harness.getMountPanelCalls(), 0);

  // 触发 mouseenter：在 100ms 展开定时器到期前应立即触发 mountPanel（加载与悬停延迟重叠）
  harness.handleHit.dispatchEvent({ type: 'mouseenter' });
  assert.equal(harness.getMountPanelCalls(), 1);
  assert.equal(harness.wrap.classList.contains('is-open'), false);

  await harness.settle(140);
  assert.equal(harness.wrap.classList.contains('is-open'), true);
  assert.equal(harness.drawer.querySelectorAll('.ql-card').length, 1);
  assert.equal(harness.getMountPanelCalls(), 1);
});

test('shared/styles.js：包含无障碍 focus-visible、抽屉 visibility、scroll-padding-bottom 与激活高亮样式', () => {
  const { PANEL_CSS } = require(path.join(ROOT, 'shared/styles.js'));
  const dockWrapMatch = PANEL_CSS.match(/\.ql-dock-wrap\s*\{([^}]*)\}/);
  assert.ok(dockWrapMatch, '.ql-dock-wrap 规则块应存在');
  assert.doesNotMatch(
    dockWrapMatch[1],
    /transform\s*:/i,
    '.ql-dock-wrap 严禁设置 transform，否则会破坏后代 position: fixed 定位'
  );
  assert.match(PANEL_CSS, /\.ql-dock-drawer\s*\{[^}]*visibility:\s*hidden/s);
  assert.match(PANEL_CSS, /\.ql-dock-wrap\.is-open\s+\.ql-dock-drawer\s*\{[^}]*visibility:\s*visible/s);
  assert.match(PANEL_CSS, /\.ql-body\s*\{[^}]*scroll-padding-bottom:\s*\d+px/s);
  assert.match(PANEL_CSS, /\.ql-card:focus-within\s+\.ql-card-edit/);
  assert.match(PANEL_CSS, /\.ql-handle-hit:focus-visible/);
  assert.match(PANEL_CSS, /\.ql-card-launch:focus-visible/);
  assert.match(PANEL_CSS, /\.ql-row-launch:focus-visible/);
  assert.match(PANEL_CSS, /\.ql-icon-btn:focus-visible/);
  assert.match(PANEL_CSS, /\.ql-card\.is-active/);
  assert.match(PANEL_CSS, /\.ql-row\.is-active/);
});

function createMiniDom() {
  let activeElement = null;

  class ClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _syncFromClassName(str) {
      this.set = new Set(String(str || '').split(/\s+/).filter(Boolean));
    }
    _syncToClassName() {
      this.el._className = Array.from(this.set).join(' ');
    }
    add(...cls) {
      cls.forEach((c) => this.set.add(c));
      this._syncToClassName();
    }
    remove(...cls) {
      cls.forEach((c) => this.set.delete(c));
      this._syncToClassName();
    }
    toggle(c, force) {
      const next = force === undefined ? !this.set.has(c) : Boolean(force);
      if (next) this.set.add(c);
      else this.set.delete(c);
      this._syncToClassName();
      return next;
    }
    contains(c) {
      return this.set.has(c);
    }
  }

  class MiniElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.style = {};
      this._className = '';
      this.classList = new ClassList(this);
      this.value = '';
      this.type = '';
      this.title = '';
      this.id = '';
      this.inert = false;
      this.disabled = false;
      this.scrolledIntoView = 0;
      this.shadowRoot = null;
    }
    get className() {
      return this._className;
    }
    set className(v) {
      this._className = String(v || '');
      this.classList._syncFromClassName(this._className);
    }
    get textContent() {
      if (this._text !== undefined) return this._text;
      return this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this._text = String(v ?? '');
      this.children = [];
    }
    appendChild(child) {
      if (child.tagName === '#FRAGMENT') {
        for (const c of child.children) {
          c.parentNode = this;
          this.children.push(c);
        }
        child.children = [];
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
      this.attributes.set(k, String(v));
      if (k === 'id') this.id = String(v);
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
    }
    addEventListener(type, fn, options) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push({ fn, once: Boolean(options && options.once) });
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.findIndex((entry) => entry.fn === fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(event) {
      event.target = event.target || this;
      event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
      event.stopPropagation = event.stopPropagation || (() => { event.propagationStopped = true; });
      const list = this.listeners.get(event.type);
      if (list) {
        for (const entry of [...list]) {
          const idx = list.indexOf(entry);
          if (idx < 0) continue;
          if (entry.once) list.splice(idx, 1);
          entry.fn(event);
        }
      }
      if (event.bubbles && !event.propagationStopped && this.parentNode) {
        this.parentNode.dispatchEvent(event);
      }
      return !event.defaultPrevented;
    }
    click(detail = 1) {
      this.dispatchEvent({ type: 'click', detail, bubbles: true });
    }
    focus() {
      activeElement = this;
      this.dispatchEvent({ type: 'focus', bubbles: false });
      this.dispatchEvent({ type: 'focusin', bubbles: true });
    }
    blur() {
      if (activeElement === this) activeElement = null;
      this.dispatchEvent({ type: 'blur', bubbles: false });
      this.dispatchEvent({ type: 'focusout', bubbles: true, relatedTarget: null });
    }
    scrollIntoView() {
      this.scrolledIntoView += 1;
    }
    contains(node) {
      if (node === this) return true;
      return this.children.some((c) => c.contains(node));
    }
    attachShadow() {
      this.shadowRoot = new MiniElement('#shadow-root');
      return this.shadowRoot;
    }
    _matches(sel) {
      return sel.split(',').some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s.startsWith('.')) {
          const classes = s.split('.').filter(Boolean);
          return classes.every((c) => this.classList.contains(c));
        }
        if (s === 'input') return this.tagName === 'INPUT';
        if (s === 'button') return this.tagName === 'BUTTON';
        if (s.startsWith('button')) return this.tagName === 'BUTTON' && !this.disabled;
        if (s.startsWith('input')) return this.tagName === 'INPUT' && !this.classList.contains('ql-hidden');
        return false;
      });
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c._matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const rootEl = new MiniElement('html');
  const headEl = new MiniElement('head');
  const bodyEl = new MiniElement('body');
  rootEl.appendChild(headEl);
  rootEl.appendChild(bodyEl);

  const findById = (node, id) => {
    if (node.id === id) return node;
    for (const child of node.children) {
      const hit = findById(child, id);
      if (hit) return hit;
    }
    return null;
  };

  const doc = {
    documentElement: rootEl,
    head: headEl,
    body: bodyEl,
    fullscreenElement: null,
    createElement: (tag) => new MiniElement(tag),
    createDocumentFragment: () => new MiniElement('#fragment'),
    getElementById: (id) => findById(rootEl, id),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
      event.stopPropagation = event.stopPropagation || (() => { event.propagationStopped = true; });
      for (const fn of [...(docListeners.get(event.type) || [])]) fn(event);
    }
  };

  const win = {
    innerHeight: 800,
    location: { hostname: 'example.com', search: '' },
    addEventListener(type, fn, options) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push({ fn, once: Boolean(options && options.once) });
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.findIndex((entry) => entry.fn === fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      event.target = event.target || win;
      event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
      event.stopPropagation = event.stopPropagation || (() => { event.propagationStopped = true; });
      const list = winListeners.get(event.type);
      if (list) {
        for (const entry of [...list]) {
          const idx = list.indexOf(entry);
          if (idx < 0) continue;
          if (entry.once) list.splice(idx, 1);
          entry.fn(event);
        }
      }
      return !event.defaultPrevented;
    }
  };

  return {
    doc,
    win,
    MiniElement,
    getActiveElement: () => activeElement,
    getWinListenerCount: (type) => (winListeners.get(type) || []).length
  };
}

test('panel.js：语义化原生按钮、无嵌套交互控件、ARIA 属性与搜索方向键选择（网格与列表）', async () => {
  const { mockChrome, createdTabs } = createMockChrome();
  const { doc, win } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  // 加载 background.js 以处理 store.openLink
  const bgCtx = {
    chrome: mockChrome,
    QLDock: ctx.QLDock,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error
  };
  bgCtx.globalThis = bgCtx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'), bgCtx);

  // 预置 4 个快捷项用于测试 3 列网格与列表方向键导航
  await ctx.QLDock.store.addItemsBatch([
    { name: 'VS Code', url: 'https://code.visualstudio.com', iconType: 'auto' },
    { name: 'Obsidian', url: 'https://obsidian.md', iconType: 'auto' },
    { name: 'Steam', url: 'https://store.steampowered.com', iconType: 'auto' },
    { name: 'GitHub', url: 'https://github.com', iconType: 'auto' }
  ]);

  const container = doc.createElement('div');
  const api = ctx.QLDock.mountPanel(container, { mode: 'popup' });
  await new Promise((r) => setTimeout(r, 40));

  // 1. 网格视图：每张卡片为非交互 div，内部为两个兄弟 <button>（launch 与 edit），无嵌套按钮
  const cards = container.querySelectorAll('.ql-card');
  assert.equal(cards.length, 4);
  assert.equal(cards[0].classList.contains('is-active'), true);
  for (const card of cards) {
    assert.equal(card.tagName, 'DIV');
    const launchBtn = card.querySelector('.ql-card-launch');
    const editBtn = card.querySelector('.ql-card-edit');
    assert.equal(launchBtn.tagName, 'BUTTON');
    assert.equal(launchBtn.type, 'button');
    assert.equal(editBtn.tagName, 'BUTTON');
    assert.equal(editBtn.type, 'button');
    assert.equal(launchBtn.contains(editBtn), false, '编辑按钮不得嵌套在启动按钮内');
    assert.ok(editBtn.getAttribute('aria-label')?.startsWith('编辑 '), '编辑按钮缺少包含标题的 aria-label');
  }

  // 2. 头部图标按钮具有 aria-label，Toast 具有 role="status" 与 aria-live="polite"
  const iconBtns = container.querySelectorAll('.ql-icon-btn');
  assert.ok(iconBtns.length >= 3);
  for (const btn of iconBtns) {
    assert.ok(btn.getAttribute('aria-label'), '头部图标按钮缺少 aria-label');
  }
  const toast = container.querySelector('.ql-toast');
  assert.equal(toast.getAttribute('role'), 'status');
  assert.equal(toast.getAttribute('aria-live'), 'polite');

  // 3. 网格视图方向键导航：ArrowRight -> index 1, ArrowDown -> index 3 (4项网格第二行末项), Enter 启动 GitHub
  const searchInput = container.querySelector('.ql-input');
  assert.equal(searchInput.getAttribute('aria-label'), '搜索快捷方式');
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight', bubbles: true });
  assert.equal(cards[1].classList.contains('is-active'), true);
  assert.equal(cards[0].classList.contains('is-active'), false);

  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowDown', bubbles: true });
  assert.equal(cards[3].classList.contains('is-active'), true);

  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(createdTabs.length, 1);
  assert.equal(createdTabs[0].url, 'https://github.com');

  // 4. 切换为列表视图并测试 ArrowDown / ArrowUp / Enter 启动非首项
  await ctx.QLDock.store.saveSettings({ layout: 'list' });
  await new Promise((r) => setTimeout(r, 30));
  const rows = container.querySelectorAll('.ql-row');
  assert.equal(rows.length, 4);
  for (const row of rows) {
    const launchBtn = row.querySelector('.ql-row-launch');
    const editBtn = row.querySelector('.ql-row-edit');
    assert.equal(launchBtn.tagName, 'BUTTON');
    assert.equal(editBtn.tagName, 'BUTTON');
    assert.equal(launchBtn.contains(editBtn), false);
    assert.ok(editBtn.getAttribute('aria-label')?.startsWith('编辑 '));
  }

  const listSearch = container.querySelector('.ql-input');
  listSearch.dispatchEvent({ type: 'keydown', key: 'ArrowDown', bubbles: true });
  listSearch.dispatchEvent({ type: 'keydown', key: 'ArrowDown', bubbles: true });
  assert.equal(rows[2].classList.contains('is-active'), true);
  listSearch.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(createdTabs.length, 2);
  assert.equal(createdTabs[1].url, 'https://store.steampowered.com');

  api.destroy();
});

test('dock.js：原生 button 拉手、关闭态 drawer inert、键盘展开聚焦与 Escape 恢复焦点', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win, getActiveElement } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }
  await ctx.QLDock.store.addItem({ name: 'VS Code', url: 'vscode://', iconType: 'auto' });
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'content/dock.js'), 'utf8'), ctx, { filename: 'content/dock.js' });
  await new Promise((r) => setTimeout(r, 40));

  const host = doc.getElementById('qldock-extension-host');
  assert.ok(host && host.shadowRoot);
  const handle = host.shadowRoot.querySelector('.ql-handle-hit');
  const drawer = host.shadowRoot.querySelector('.ql-dock-drawer');
  const wrap = host.shadowRoot.querySelector('.ql-dock-wrap');

  // 初始状态：handle 为 button，drawer 为 inert 且 aria-expanded="false"
  assert.equal(handle.tagName, 'BUTTON');
  assert.equal(handle.type, 'button');
  assert.equal(handle.getAttribute('aria-expanded'), 'false');
  assert.equal(handle.getAttribute('aria-controls'), 'ql-dock-drawer');
  assert.ok(handle.getAttribute('aria-label'));
  assert.equal(drawer.id, 'ql-dock-drawer');
  assert.equal(drawer.inert, true);

  // ArrowUp / ArrowDown 调整拉手位置
  handle.dispatchEvent({ type: 'keydown', key: 'ArrowDown', bubbles: true });
  assert.equal(handle.style.top, '46%');
  handle.dispatchEvent({ type: 'keydown', key: 'ArrowUp', bubbles: true });
  assert.equal(handle.style.top, '42%');

  // 键盘激活（detail=0）展开抽屉、移除 inert、更新 aria-expanded 并移动焦点到面板内搜索框
  handle.click(0);
  assert.equal(wrap.classList.contains('is-open'), true);
  assert.equal(drawer.inert, false);
  assert.equal(handle.getAttribute('aria-expanded'), 'true');
  const searchInput = drawer.querySelector('.ql-input');
  assert.equal(getActiveElement(), searchInput);

  // 按 Escape 关闭未锁定抽屉，恢复 inert、aria-expanded="false" 并将焦点还原到拉手按钮
  doc.dispatchEvent({ type: 'keydown', key: 'Escape', bubbles: true });
  assert.equal(wrap.classList.contains('is-open'), false);
  assert.equal(drawer.inert, true);
  assert.equal(handle.getAttribute('aria-expanded'), 'false');
  assert.equal(getActiveElement(), handle);
});

test('content/dock.js 实时焦点检测：面板重渲染分离已聚焦按钮后允许悬停自动关闭，聚焦保留在抽屉内时阻止关闭', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await harness.settle();

  // 打开抽屉并等待面板渲染完成
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  assert.equal(harness.wrap.classList.contains('is-open'), true);

  // 1. 抽屉内控件保持聚焦时，mouseleave 不应自动关闭（保留键盘 Tab 导航行为）
  const headerBtns = harness.drawer.querySelectorAll('.ql-icon-btn');
  assert.ok(headerBtns.length >= 2);
  const layoutBtn = headerBtns[1];
  layoutBtn.focus();
  assert.equal(harness.shadow.activeElement, layoutBtn);
  harness.drawer.dispatchEvent({ type: 'mouseleave' });
  await harness.settle(360);
  assert.equal(harness.wrap.classList.contains('is-open'), true);

  // 2. 模拟点击触发 shared/panel.js render()：panel.textContent = '' 分离旧按钮且不派发 focusout
  const panelEl = harness.drawer.querySelector('.ql-panel');
  assert.ok(panelEl);
  // 即使极端情况下 shadow.activeElement 仍指向已分离节点，drawer.contains(active) 也会返回 false
  const staleBtn = layoutBtn;
  panelEl.textContent = '';
  harness.shadow.activeElement = staleBtn;
  assert.equal(harness.drawer.contains(staleBtn), false);

  harness.drawer.dispatchEvent({ type: 'mouseleave' });
  await harness.settle(360);
  assert.equal(harness.wrap.classList.contains('is-open'), false);
});

test('content/dock.js 关闭悬停展开（hoverOpen: false）时重复触发 scheduleClose 不泄漏旧关闭定时器', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: false,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await harness.settle();

  // 点击展开抽屉
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  assert.equal(harness.wrap.classList.contains('is-open'), true);

  // 连续两次经过/离开拉手，随后进入抽屉：旧的 closeTimer 必须被清除，抽屉应保持打开
  harness.handleHit.dispatchEvent({ type: 'mouseleave' });
  await harness.settle(120);
  harness.handleHit.dispatchEvent({ type: 'mouseenter' });
  harness.handleHit.dispatchEvent({ type: 'mouseleave' });
  // 再额外连续调用一次 mouseleave 验证 scheduleClose 自身也会先清理已有 closeTimer
  harness.handleHit.dispatchEvent({ type: 'mouseleave' });
  await harness.settle(100);
  harness.drawer.dispatchEvent({ type: 'mouseenter' });

  await harness.settle(380);
  assert.equal(harness.wrap.classList.contains('is-open'), true);
});

test('content/dock.js onLaunched 450ms 自动关闭可被锁定、聚焦、悬停或拖拽取消', async () => {
  let capturedOpts = null;
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    },
    mountPanelSpy(container, options, origMountPanel) {
      capturedOpts = options;
      return origMountPanel(container, options);
    }
  });
  await harness.settle();

  // 1. 无干预时，onLaunched 后 450ms 自动关闭
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  assert.equal(harness.wrap.classList.contains('is-open'), true);
  capturedOpts.onLaunched();
  await harness.settle(500);
  assert.equal(harness.wrap.classList.contains('is-open'), false);

  // 2. 450ms 内锁定（钉住）应取消关闭定时器并保持展开
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  capturedOpts.onLaunched();
  await harness.settle(100);
  capturedOpts.onLockChange(true);
  await harness.settle(420);
  assert.equal(harness.wrap.classList.contains('is-open'), true);
  capturedOpts.onLockChange(false);

  // 3. 450ms 内抽屉内控件获得焦点应取消关闭定时器并保持展开
  capturedOpts.onLaunched();
  await harness.settle(100);
  const focusBtn = harness.drawer.querySelector('.ql-icon-btn');
  assert.ok(focusBtn);
  focusBtn.focus();
  await harness.settle(420);
  assert.equal(harness.wrap.classList.contains('is-open'), true);
  focusBtn.blur();

  // 4. 450ms 内开始拖拽拉手应取消关闭定时器并保持展开
  capturedOpts.onLaunched();
  await harness.settle(100);
  harness.handleHit.dispatchEvent({ type: 'mousedown', button: 0, clientY: 300 });
  await harness.settle(420);
  assert.equal(harness.wrap.classList.contains('is-open'), true);
  harness.sandbox.dispatchWindowEvent({ type: 'mouseup' });
});

test('content/dock.js 直接点击快捷方式按钮后在未固定模式下自动失焦并允许 450ms 自动关闭与 mouseleave 关闭，固定模式下保留焦点', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_items_v1: [
        { id: '1', name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' },
        { id: '2', name: 'Example', url: 'https://example.com', iconType: 'emoji', iconValue: '🌐' }
      ],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await harness.settle();

  // 1. 未固定模式下直接聚焦并点击快捷方式按钮：应失焦并在 450ms 后自动关闭抽屉
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  assert.equal(harness.wrap.classList.contains('is-open'), true);

  const launchBtns = harness.drawer.querySelectorAll('.ql-card-launch');
  assert.equal(launchBtns.length, 2);
  const directLaunchBtn = launchBtns[0];
  directLaunchBtn.focus();
  assert.equal(harness.shadow.activeElement, directLaunchBtn);
  directLaunchBtn.click();
  await harness.settle(20);
  assert.equal(harness.shadow.activeElement, null);
  await harness.settle(480);
  assert.equal(harness.wrap.classList.contains('is-open'), false);

  // 2. 未固定模式下直接点击快捷方式按钮后移出抽屉：mouseleave 应在 320ms 内关闭抽屉
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  assert.equal(harness.wrap.classList.contains('is-open'), true);

  const secondLaunchBtn = harness.drawer.querySelector('.ql-card-launch');
  assert.ok(secondLaunchBtn);
  secondLaunchBtn.focus();
  assert.equal(harness.shadow.activeElement, secondLaunchBtn);
  secondLaunchBtn.click();
  await harness.settle(20);
  assert.equal(harness.shadow.activeElement, null);
  harness.drawer.dispatchEvent({ type: 'mouseleave' });
  await harness.settle(350);
  assert.equal(harness.wrap.classList.contains('is-open'), false);

  // 3. 固定模式下直接点击快捷方式按钮：应保留按钮焦点且抽屉不关闭
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  assert.equal(harness.wrap.classList.contains('is-open'), true);

  const pinBtn = harness.drawer
    .querySelectorAll('.ql-icon-btn')
    .find((btn) => btn.getAttribute('aria-label') === '固定展开面板');
  assert.ok(pinBtn);
  pinBtn.click();
  await harness.settle();

  const pinnedLaunchBtn = harness.drawer.querySelector('.ql-card-launch');
  assert.ok(pinnedLaunchBtn);
  pinnedLaunchBtn.focus();
  assert.equal(harness.shadow.activeElement, pinnedLaunchBtn);
  pinnedLaunchBtn.click();
  await harness.settle(500);
  assert.equal(harness.shadow.activeElement, pinnedLaunchBtn);
  assert.equal(harness.wrap.classList.contains('is-open'), true);
  harness.drawer.dispatchEvent({ type: 'mouseleave' });
  await harness.settle(360);
  assert.equal(harness.wrap.classList.contains('is-open'), true);

  // 取消固定，验证异步 openLink 期间焦点转移到其他控件时不会误失焦新焦点目标
  const unpinBtn = harness.drawer
    .querySelectorAll('.ql-icon-btn')
    .find((btn) => btn.getAttribute('aria-label') === '取消固定面板');
  assert.ok(unpinBtn);
  unpinBtn.click();
  await harness.settle();

  let resolveOpenLink;
  harness.sandbox.QLDock.store.openLink = () =>
    new Promise((resolve) => {
      resolveOpenLink = resolve;
    });

  const webLaunchBtn = harness.drawer.querySelectorAll('.ql-card-launch')[1];
  const otherControl = harness.drawer.querySelector('.ql-icon-btn');
  assert.ok(webLaunchBtn && otherControl);
  webLaunchBtn.focus();
  assert.equal(harness.shadow.activeElement, webLaunchBtn);
  webLaunchBtn.click();
  otherControl.focus();
  assert.equal(harness.shadow.activeElement, otherControl);
  resolveOpenLink();
  await harness.settle(500);
  assert.equal(harness.shadow.activeElement, otherControl);
  assert.equal(harness.wrap.classList.contains('is-open'), true);
});

test('content/dock.js 拖拽期间全屏或 hiddenHosts 隐藏时立即中止拖拽且不保存位置', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await harness.settle();

  let settingsWriteCount = 0;
  const origSet = harness.mockChrome.storage.local.set;
  harness.mockChrome.storage.local.set = (payload, cb) => {
    if (Object.prototype.hasOwnProperty.call(payload, 'qldock_settings_v1')) {
      settingsWriteCount += 1;
    }
    return origSet(payload, cb);
  };

  // 1. 开始拖拽并移动，随后进入全屏隐藏
  harness.handleHit.dispatchEvent({ type: 'mousedown', button: 0, clientY: 300 });
  harness.sandbox.dispatchWindowEvent({ type: 'mousemove', clientY: 380 });
  const topBeforeFullscreen = harness.handleHit.style.top;
  assert.notEqual(topBeforeFullscreen, '42%');

  harness.mockDocument.fullscreenElement = {};
  harness.mockDocument.dispatchEvent({ type: 'fullscreenchange' });
  assert.equal(harness.host.style.display, 'none');

  // 隐藏后的 mousemove 和 mouseup 不得修改位置或调用 saveSettings
  harness.sandbox.dispatchWindowEvent({ type: 'mousemove', clientY: 560 });
  harness.sandbox.dispatchWindowEvent({ type: 'mouseup' });
  await harness.settle(80);
  assert.equal(harness.handleHit.style.top, topBeforeFullscreen);
  assert.equal(settingsWriteCount, 0);
  assert.equal(harness.storageData.qldock_settings_v1.topPercent, 42);

  // 2. 退出全屏后再次拖拽，并在拖拽途中通过 hiddenHosts 隐藏当前站点
  harness.mockDocument.fullscreenElement = null;
  harness.mockDocument.dispatchEvent({ type: 'fullscreenchange' });
  assert.equal(harness.host.style.display, '');

  harness.handleHit.dispatchEvent({ type: 'mousedown', button: 0, clientY: 300 });
  harness.sandbox.dispatchWindowEvent({ type: 'mousemove', clientY: 360 });
  const topBeforeHide = harness.handleHit.style.top;

  // 外部更新 hiddenHosts 隐藏当前站点
  await new Promise((resolve) => {
    origSet(
      {
        qldock_settings_v1: {
          side: 'right',
          topPercent: 42,
          hoverOpen: true,
          theme: 'auto',
          hiddenHosts: ['example.com']
        }
      },
      resolve
    );
  });
  await harness.settle();
  assert.equal(harness.host.style.display, 'none');
  const topAfterHideSettings = harness.handleHit.style.top;
  assert.equal(topAfterHideSettings, '42%');

  // 隐藏后的 mousemove 和 mouseup 不得再次修改位置或保存设置
  harness.sandbox.dispatchWindowEvent({ type: 'mousemove', clientY: 600 });
  harness.sandbox.dispatchWindowEvent({ type: 'mouseup' });
  await harness.settle(80);
  assert.equal(harness.handleHit.style.top, '42%');
  assert.equal(settingsWriteCount, 0);
  assert.equal(harness.storageData.qldock_settings_v1.topPercent, 42);
});

test('store.removeKnownScheme：仅移除单个规范化协议键，保留其余已授权协议并与 background.js 联动', async () => {
  const { mockChrome, createdTabs } = createMockChrome();
  const bgCode = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  const bgContext = vm.createContext({
    chrome: mockChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error,
    importScripts(...scripts) {
      for (const rel of scripts) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), bgContext, { filename: rel });
      }
    }
  });
  vm.runInContext(bgCode, bgContext, { filename: 'background.js' });
  globalThis.chrome = mockChrome;

  await store.markSchemeKnown('Obsidian');
  await store.markSchemeKnown('vscode');
  assert.deepEqual(await store.getKnownSchemes(), { obsidian: true, vscode: true });

  // 忽略空值与不存在的协议，不影响已保存记录
  assert.deepEqual(await store.removeKnownScheme(''), { obsidian: true, vscode: true });
  assert.deepEqual(await store.removeKnownScheme('steam'), { obsidian: true, vscode: true });

  // 规范化后仅移除 obsidian，保留 vscode
  const afterRemove = await store.removeKnownScheme('  OBSIDIAN  ');
  assert.deepEqual(afterRemove, { vscode: true });
  assert.deepEqual(await store.getKnownSchemes(), { vscode: true });

  // 重新启动被撤销协议时不带 known=1，未撤销协议仍带 known=1
  await store.openLink({ name: 'Obsidian', url: 'obsidian://open?vault=Work' });
  await store.openLink({ name: 'VS Code', url: 'vscode://' });
  assert.equal(createdTabs.length, 2);
  assert.equal(createdTabs[0].url.includes('known=1'), false);
  assert.equal(createdTabs[1].url.includes('known=1'), true);

  // 重新标记后再次带上 known=1
  await store.markSchemeKnown('obsidian');
  await store.openLink({ name: 'Obsidian', url: 'obsidian://open?vault=Work' });
  assert.equal(createdTabs[2].url.includes('known=1'), true);
});

test('launcher/launch.js 暂停后撤销单协议授权并可立即重新确认', async () => {
  const env = runLauncherEnv({
    search: '?url=' + encodeURIComponent('obsidian://open?vault=Work') + '&name=Obsidian&openerTabId=100&known=1',
    knownSchemes: { obsidian: true, vscode: true }
  });

  // 初始 known=1 状态：仅显示暂停按钮
  assert.equal(env.elements.pauseBtn.style.display, '');
  assert.equal(env.elements.revokeKnownBtn.style.display, 'none');
  assert.equal(env.elements.markKnownBtn.style.display, 'none');

  // 点击暂停关闭 -> 停止 950ms 定时器，隐藏 pauseBtn，显示 revokeKnownBtn
  await env.elements.pauseBtn.trigger('click');
  assert.equal(env.elements.pauseBtn.style.display, 'none');
  assert.equal(env.elements.revokeKnownBtn.style.display, '');
  assert.equal(env.elements.markKnownBtn.style.display, 'none');
  await env.advanceTime(1500);
  assert.equal(env.sentMessages.length, 0);

  // 点击撤销授权 -> 仅删除 obsidian，保留 vscode，切换为首次授权引导并显示 markKnownBtn
  await env.elements.revokeKnownBtn.trigger('click');
  assert.deepEqual(env.storageData.qldock_known_schemes_v1, { vscode: true });
  assert.equal(env.elements.revokeKnownBtn.style.display, 'none');
  assert.equal(env.elements.markKnownBtn.style.display, '');
  assert.equal(env.elements.markKnownBtn.disabled, false);
  assert.ok(env.elements.status.textContent.includes('始终允许'));
  assert.ok(env.elements.status.textContent.includes('已勾选，以后自动关'));

  // 在当前页立即重新确认授权 -> 恢复 obsidian=true 并关闭中转页
  await env.elements.markKnownBtn.trigger('click');
  assert.deepEqual(env.storageData.qldock_known_schemes_v1, { vscode: true, obsidian: true });
  assert.deepEqual(env.sentMessages, [{ type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 }]);
});

test('panel.js 设置页：默认 direct 模式下所有视图均显示重置中转页授权按钮并更新提示文案', async () => {
  for (const panelMode of ['dock', 'popup', 'tab']) {
    const { mockChrome, storageData } = createMockChrome();
    const { doc, win } = createMiniDom();

    const ctx = {
      chrome: mockChrome,
      document: doc,
      window: win,
      URL,
      URLSearchParams,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      Set,
      Array,
      Object,
      Number,
      Math,
      Promise,
      Error,
      console
    };
    ctx.globalThis = ctx;
    ctx.self = ctx;
    ctx.top = ctx;

    for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
    }

    await ctx.QLDock.store.markSchemeKnown('obsidian');
    await ctx.QLDock.store.markSchemeKnown('vscode');
    assert.deepEqual(storageData.qldock_known_schemes_v1, { obsidian: true, vscode: true });

    const container = doc.createElement('div');
    const api = ctx.QLDock.mountPanel(container, { mode: panelMode, initialView: 'settings' });
    await new Promise((r) => setTimeout(r, 40));

    // 默认 launchMode 为 direct，但重置中转页授权按钮依然渲染
    const buttons = container.querySelectorAll('button');
    const resetBtn = buttons.find((b) => b.textContent === '重置中转页授权记录');
    assert.ok(resetBtn, `${panelMode} 视图在默认 direct 模式下应显示重置中转页授权记录按钮`);

    // 提示框说明工具栏弹窗与独立标签页仍使用同源中转页
    const tipBox = container.querySelector('.ql-tip-box');
    assert.ok(tipBox, `${panelMode} 视图应渲染提示框`);
    assert.ok(tipBox.textContent.includes('工具栏弹窗'), `${panelMode} 提示框应提及工具栏弹窗`);
    assert.ok(tipBox.textContent.includes('独立标签页'), `${panelMode} 提示框应提及独立标签页`);
    assert.ok(tipBox.textContent.includes('同源中转页'), `${panelMode} 提示框应提及同源中转页`);

    // 点击重置按钮清空 qldock_known_schemes_v1
    resetBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.deepEqual(storageData.qldock_known_schemes_v1, {});

    api.destroy();
  }
});


test('panel.js：零依赖模糊搜索评分、五级相关性排序、词边界/首字母、名称优先、存储顺序兜底与 CJK 支持', () => {
  const panelMod = { exports: {} };
  const ctx = {
    module: panelMod,
    exports: panelMod.exports,
    Array,
    Object,
    Number,
    Math,
    RegExp,
    String
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/panel.js'), 'utf8'), ctx, { filename: 'shared/panel.js' });

  const { scoreShortcutItem, filterAndRankItems } = panelMod.exports;
  assert.equal(typeof scoreShortcutItem, 'function');
  assert.equal(typeof filterAndRankItems, 'function');
  assert.equal(ctx.QLDock.scoreShortcutItem, scoreShortcutItem);
  assert.equal(ctx.QLDock.filterAndRankItems, filterAndRankItems);

  const namesOf = (list) => Array.from(list, (x) => x.name);

  // 1. 五级排序：精确 > 前缀 > 词边界/首字母 > 连续子串 > 模糊子序列
  const tierItems = [
    { name: 'Version control', url: 'https://example.com/1' }, // fuzzy subsequence (v..s..c)
    { name: 'avscb', url: 'https://example.com/2' }, // contiguous substring (vsc)
    { name: 'Visual Studio Code', url: 'https://example.com/3' }, // acronym (V S C)
    { name: 'VSCode', url: 'https://example.com/4' }, // prefix (vsc...)
    { name: 'VSC', url: 'https://example.com/5' } // exact
  ];
  const rankedTiers = filterAndRankItems(tierItems, 'vsc');
  assert.deepEqual(
    namesOf(rankedTiers),
    ['VSC', 'VSCode', 'Visual Studio Code', 'avscb', 'Version control']
  );

  // 2. 词边界检测：空格、标点、camelCase 与数字组起始
  const boundaryItems = [
    { name: 'GitHub', url: 'https://example.com/gh' }, // camelCase: G + H
    { name: 'api-gateway_v2', url: 'https://example.com/api' }, // punctuation + digit group: a g v 2
    { name: 'Visual Studio 2019', url: 'https://example.com/vs2019' }, // spaces + digit group: V S 2019
    { name: 'Obsidian', url: 'https://example.com/obs' }
  ];
  assert.deepEqual(namesOf(filterAndRankItems(boundaryItems, 'gh')), ['GitHub']);
  assert.deepEqual(namesOf(filterAndRankItems(boundaryItems, 'agv2')), ['api-gateway_v2']);
  assert.deepEqual(namesOf(filterAndRankItems(boundaryItems, 'vs2019')), ['Visual Studio 2019']);
  assert.deepEqual(namesOf(filterAndRankItems(boundaryItems, 'vs19')), ['Visual Studio 2019']);
  // 忽略多余空格匹配首字母或多词查询
  assert.deepEqual(namesOf(filterAndRankItems(boundaryItems, '  v   s   2019  ')), ['Visual Studio 2019']);
  assert.deepEqual(namesOf(filterAndRankItems(boundaryItems, 'g   h')), ['GitHub']);

  // 3. 同级内优先更紧凑的跨度与更靠前的起始偏移
  const compactItems = [
    { name: 'Super Extra Long Cloud', url: 'https://example.com/1' }, // start=0, span=18
    { name: 'Steam Cloud', url: 'https://example.com/2' } // start=0, span=7
  ];
  assert.deepEqual(
    namesOf(filterAndRankItems(compactItems, 'sc')),
    ['Steam Cloud', 'Super Extra Long Cloud']
  );

  const offsetItems = [
    { name: 'My Favorite Code', url: 'https://example.com/1' }, // start=12, span=4
    { name: 'VS Code', url: 'https://example.com/2' } // start=3, span=4
  ];
  assert.deepEqual(
    namesOf(filterAndRankItems(offsetItems, 'code')),
    ['VS Code', 'My Favorite Code']
  );

  // 4. 名称匹配权重高于仅 URL 匹配
  const nameVsUrlItems = [
    { name: 'Editor', url: 'https://code.visualstudio.com' }, // URL word-boundary match
    { name: 'VS Code', url: 'https://editor.local' } // Name word-boundary match
  ];
  const rankedNameOverUrl = filterAndRankItems(nameVsUrlItems, 'code');
  assert.deepEqual(namesOf(rankedNameOverUrl), ['VS Code', 'Editor']);
  assert.ok(
    scoreShortcutItem(nameVsUrlItems[1], 'code') > scoreShortcutItem(nameVsUrlItems[0], 'code')
  );

  // 5. 同分项保持原始存储顺序作为最终兜底
  const tieItems = [
    { name: 'Alpha', url: 'https://one.example.com' },
    { name: 'Amber', url: 'https://two.example.com' },
    { name: 'Atlas', url: 'https://three.example.com' }
  ];
  assert.deepEqual(namesOf(filterAndRankItems(tieItems, 'a')), ['Alpha', 'Amber', 'Atlas']);

  // 6. 空查询与纯空白查询直接原样返回 state.items，保持存储顺序
  assert.equal(filterAndRankItems(tieItems, ''), tieItems);
  assert.equal(filterAndRankItems(tieItems, '   \t\n  '), tieItems);

  // 7. 缺失或空的 name / url 字段不会抛出异常
  const malformedItems = [
    null,
    {},
    { name: '', url: '' },
    { name: null, url: 'https://github.com' },
    { name: 'GitHub', url: undefined }
  ];
  const rankedMalformed = filterAndRankItems(malformedItems, 'gh');
  assert.deepEqual(
    Array.from(rankedMalformed, (x) => x.name || x.url),
    ['GitHub', 'https://github.com']
  );
  assert.equal(scoreShortcutItem(null, 'gh'), 0);
  assert.equal(scoreShortcutItem({ name: undefined, url: null }, 'gh'), 0);

  // 8. CJK / Unicode 文本支持精确、前缀、连续子串与模糊子序列匹配
  const cjkItems = [
    { name: '我的微信工具', url: 'https://example.com/1' },
    { name: '企业微信', url: 'https://work.weixin.qq.com' },
    { name: '微信网页版', url: 'https://wx.qq.com' },
    { name: '微信', url: 'https://weixin.qq.com' }
  ];
  assert.deepEqual(
    namesOf(filterAndRankItems(cjkItems, '微信')),
    ['微信', '微信网页版', '企业微信', '我的微信工具']
  );
  assert.deepEqual(namesOf(filterAndRankItems(cjkItems, '微版')), ['微信网页版']);
});

test('panel.js：mountPanel 模糊搜索排序并通过回车直接启动最佳匹配项', async () => {
  const { mockChrome, createdTabs } = createMockChrome();
  const { doc, win } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  const bgCtx = {
    chrome: mockChrome,
    QLDock: ctx.QLDock,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error
  };
  bgCtx.globalThis = bgCtx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'), bgCtx);

  await ctx.QLDock.store.addItemsBatch([
    { name: 'Version control', url: 'https://vcs.example.com', iconType: 'auto' },
    { name: 'Obsidian', url: 'https://obsidian.md', iconType: 'auto' },
    { name: 'Visual Studio Code', url: 'https://code.visualstudio.com', iconType: 'auto' },
    { name: '微信网页版', url: 'https://wx.qq.com', iconType: 'auto' }
  ]);

  const container = doc.createElement('div');
  const api = ctx.QLDock.mountPanel(container, { mode: 'popup' });
  await new Promise((r) => setTimeout(r, 40));

  const searchInput = container.querySelector('.ql-input');
  assert.ok(searchInput);

  // 1. 输入首字母缩写 "vsc"：Visual Studio Code 排在 Version control 之前，按 Enter 启动最佳匹配
  searchInput.value = 'vsc';
  searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
  const vscCards = container.querySelectorAll('.ql-card');
  assert.equal(vscCards.length, 2);
  assert.equal(vscCards[0].querySelector('.ql-card-name').textContent, 'Visual Studio Code');
  assert.equal(vscCards[0].classList.contains('is-active'), true);

  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(createdTabs.length, 1);
  assert.equal(createdTabs[0].url, 'https://code.visualstudio.com');

  // 2. 输入子序列 "obn" 命中 Obsidian 并按 Enter 启动
  searchInput.value = 'obn';
  searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
  const obnCards = container.querySelectorAll('.ql-card');
  assert.equal(obnCards.length, 1);
  assert.equal(obnCards[0].querySelector('.ql-card-name').textContent, 'Obsidian');

  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(createdTabs.length, 2);
  assert.equal(createdTabs[1].url, 'https://obsidian.md');

  // 3. 输入 CJK 子序列 "微版" 命中 微信网页版 并按 Enter 启动
  searchInput.value = '微版';
  searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
  const cjkCards = container.querySelectorAll('.ql-card');
  assert.equal(cjkCards.length, 1);
  assert.equal(cjkCards[0].querySelector('.ql-card-name').textContent, '微信网页版');

  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(createdTabs.length, 3);
  assert.equal(createdTabs[2].url, 'https://wx.qq.com');

  api.destroy();
});


test('background.js createTab：openerTabId 失效时自动去掉 openerTabId 重试', async () => {
  const { mockChrome, createdTabs } = createMockChrome();
  const createCalls = [];
  const origCreate = mockChrome.tabs.create.bind(mockChrome.tabs);
  mockChrome.tabs.create = (opts, cb) => {
    createCalls.push({ ...opts });
    if (opts.openerTabId !== undefined) {
      mockChrome.runtime.lastError = { message: `No tab with id: ${opts.openerTabId}` };
      if (cb) cb(undefined);
      return;
    }
    mockChrome.runtime.lastError = null;
    origCreate(opts, cb);
  };

  const bgCode = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  const bgContext = vm.createContext({
    chrome: mockChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error,
    importScripts(...scripts) {
      for (const rel of scripts) {
        const scriptCode = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        vm.runInContext(scriptCode, bgContext, { filename: rel });
      }
    }
  });
  vm.runInContext(bgCode, bgContext, { filename: 'background.js' });

  const resp = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_LINK', name: 'GitHub', url: 'https://github.com' },
      resolve,
      { tab: { id: 999 } }
    );
  });

  assert.deepEqual({ ...resp }, { ok: true, kind: 'web' });
  assert.equal(createCalls.length, 2);
  assert.equal(createCalls[0].openerTabId, 999);
  assert.equal(createCalls[0].url, 'https://github.com');
  assert.equal(Object.prototype.hasOwnProperty.call(createCalls[1], 'openerTabId'), false);
  assert.equal(createCalls[1].url, 'https://github.com');
  assert.equal(createdTabs.length, 1);
  assert.equal(mockChrome.runtime.lastError, null);
});

test('launcher/launch.js closeAndReturn：sendMessage 无响应时 300ms 兜底关闭且不重复调用 window.close', async () => {
  const prevChrome = globalThis.chrome;
  try {
    const env = runLauncherEnv({
      search: '?url=' + encodeURIComponent('vscode://') + '&name=VSCode&openerTabId=100',
      silentSendMessage: true
    });

    await env.elements.closeBtn.trigger('click');
    assert.deepEqual(env.sentMessages, [{ type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 }]);
    assert.equal(env.pendingCallbacks.length, 1);

    await env.advanceTime(299);
    assert.equal(env.isWindowClosed(), false);
    assert.equal(env.getWindowCloseCount(), 0);

    await env.advanceTime(1);
    assert.equal(env.isWindowClosed(), true);
    assert.equal(env.getWindowCloseCount(), 1);

    // 迟到的 sendMessage 回调不应再次触发 window.close()
    env.pendingCallbacks[0]({ ok: true });
    assert.equal(env.getWindowCloseCount(), 1);
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('panel.js dock 模式：直连自定义协议阻止冒泡、自动清空搜索、解除锁定并触发 onLaunched', async () => {
  const { mockChrome, createdTabs } = createMockChrome();
  const { doc, win } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  await ctx.QLDock.store.addItemsBatch([
    { name: 'VS Code', url: 'vscode://', iconType: 'auto' },
    { name: 'Obsidian', url: 'obsidian://', iconType: 'auto' }
  ]);

  const container = doc.createElement('div');
  let containerClicks = 0;
  container.addEventListener('click', () => {
    containerClicks += 1;
  });

  const lockStates = [];
  const launchedItems = [];
  const api = ctx.QLDock.mountPanel(container, {
    mode: 'dock',
    onLockChange: (locked) => lockStates.push(locked),
    onLaunched: (item) => launchedItems.push(item)
  });
  await new Promise((r) => setTimeout(r, 40));

  const searchInput = container.querySelector('.ql-input');
  searchInput.focus();
  searchInput.value = 'VS';
  searchInput.dispatchEvent({ type: 'input', bubbles: true });

  assert.equal(lockStates[lockStates.length - 1], true);
  assert.equal(container.querySelectorAll('.ql-card').length, 1);

  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(createdTabs.length, 0);
  assert.equal(containerClicks, 0);
  assert.equal(searchInput.value, '');
  assert.equal(lockStates[lockStates.length - 1], false);
  assert.equal(launchedItems.length, 1);
  assert.equal(launchedItems[0].url, 'vscode://');
  assert.equal(container.querySelectorAll('.ql-card').length, 2);

  // 确认临时 <a> 已被 remove() 清理，无残留节点
  const hasAnchor = (node) => node.tagName === 'A' || node.children.some(hasAnchor);
  assert.equal(hasAnchor(container), false);

  api.destroy();
});

test('panel.js 表单与搜索：iconDraft 切换隔离与删除后 clearStaleSearch 自动清空失效筛选', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  await ctx.QLDock.store.addItemsBatch([
    { name: 'Obsidian', url: 'obsidian://', iconType: 'auto' },
    { name: 'VS Code', url: 'vscode://', iconType: 'auto' }
  ]);

  const container = doc.createElement('div');
  const api = ctx.QLDock.mountPanel(container, { mode: 'popup' });
  await new Promise((r) => setTimeout(r, 40));

  // 1. 打开新增表单，选择 Emoji 芯片后切到图片图标不应污染图片输入框，切回 Emoji 仍保留原值
  const addBtn = container.querySelector('.ql-icon-btn.is-primary');
  addBtn.click();

  const segBtns = container.querySelectorAll('.ql-seg-btn');
  const emojiTabBtn = segBtns.find((b) => b.textContent === 'Emoji');
  const imageTabBtn = segBtns.find((b) => b.textContent === '图片图标');
  assert.ok(emojiTabBtn && imageTabBtn);

  emojiTabBtn.click();
  const chip = container.querySelector('.ql-chip');
  assert.ok(chip);
  const chosenEmoji = chip.textContent;
  chip.click();

  const findEmojiInput = () =>
    container.querySelectorAll('.ql-input').find((el) => el.placeholder && el.placeholder.includes('Emoji'));
  assert.equal(findEmojiInput().value, chosenEmoji);

  imageTabBtn.click();
  const uploadRow = container.querySelector('.ql-upload-row');
  assert.ok(uploadRow);
  const imgInput = uploadRow.querySelector('input');
  assert.equal(imgInput.value, '');

  emojiTabBtn.click();
  assert.equal(findEmojiInput().value, chosenEmoji);

  // 返回列表页
  const cancelBtn = container.querySelectorAll('.ql-btn').find((b) => b.textContent === '取消');
  cancelBtn.click();

  // 2. 筛选 Obsidian 并删除后，clearStaleSearch 自动清空搜索并显示剩余的 VS Code
  const searchInput = container.querySelector('.ql-input');
  searchInput.value = 'Obsidian';
  searchInput.dispatchEvent({ type: 'input', bubbles: true });
  const filteredCards = container.querySelectorAll('.ql-card');
  assert.equal(filteredCards.length, 1);
  assert.ok(filteredCards[0].textContent.includes('Obsidian'));

  const editBtn = filteredCards[0].querySelector('.ql-card-edit');
  editBtn.click();

  const delBtn = container.querySelector('.ql-btn.is-danger');
  assert.ok(delBtn);
  delBtn.click();
  assert.equal(delBtn.textContent, '确认删除');
  delBtn.click();
  await new Promise((r) => setTimeout(r, 40));

  const nextSearchInput = container.querySelector('.ql-input');
  assert.equal(nextSearchInput.value, '');
  const remainingCards = container.querySelectorAll('.ql-card');
  assert.equal(remainingCards.length, 1);
  assert.ok(remainingCards[0].textContent.includes('VS Code'));

  api.destroy();
});

test('store.js formatRuntimeError：QUOTA_BYTES 与 Extension context invalidated 映射为可读中文提示', async () => {
  const prevChrome = globalThis.chrome;
  try {
    // 1. storage.local.set 触发 QUOTA_BYTES 错误
    const { mockChrome: quotaChrome } = createMockChrome();
    quotaChrome.storage.local.set = (_payload, cb) => {
      quotaChrome.runtime.lastError = { message: 'QUOTA_BYTES quota exceeded' };
      if (cb) cb();
    };
    globalThis.chrome = quotaChrome;

    await assert.rejects(
      () => store.saveSettings({ side: 'left' }),
      /本地存储空间已满/
    );
    quotaChrome.runtime.lastError = null;

    // 2. runtime.sendMessage 抛出 Extension context invalidated.
    const { mockChrome: invalidatedChrome } = createMockChrome();
    invalidatedChrome.runtime.sendMessage = () => {
      throw new Error('Extension context invalidated.');
    };
    globalThis.chrome = invalidatedChrome;

    await assert.rejects(
      () => store.openLink({ name: 'GitHub', url: 'https://github.com' }),
      /请刷新当前网页后再试/
    );
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('panel.js：triggerFilePicker 取消/焦点兜底解锁、清空 input.value 及设置页 importInput 锁释放', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win, getWinListenerCount } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  const lockHistory = [];
  const container = doc.createElement('div');
  const api = ctx.QLDock.mountPanel(container, {
    mode: 'dock',
    onLockChange: (locked) => lockHistory.push(locked)
  });
  await new Promise((r) => setTimeout(r, 40));

  const regFileInput = container
    .querySelectorAll('input')
    .find((el) => el.getAttribute('data-role') === 'reg-file-input');
  assert.ok(regFileInput, '应存在持久化 regFileInput');

  const regBtn = container
    .querySelectorAll('button')
    .find((btn) => btn.textContent === '导入 .reg');
  assert.ok(regBtn, '空列表应渲染「导入 .reg」按钮');

  // 1. 触发文件选择：锁定并清空 regFileInput.value；派发 cancel 后立即解锁且清理 window focus 监听
  lockHistory.length = 0;
  regFileInput.value = 'old.reg';
  regBtn.click();
  assert.equal(lockHistory[lockHistory.length - 1], true);
  assert.equal(regFileInput.value, '');
  assert.equal(getWinListenerCount('focus'), 1);

  regFileInput.dispatchEvent({ type: 'cancel' });
  assert.equal(lockHistory[lockHistory.length - 1], false);
  assert.equal(getWinListenerCount('focus'), 0);

  // 2. 不派发 cancel 时，window focus 兜底在 350ms 后释放锁并清理监听
  lockHistory.length = 0;
  regFileInput.value = 'repeat.reg';
  regBtn.click();
  assert.equal(lockHistory[lockHistory.length - 1], true);
  assert.equal(regFileInput.value, '');
  assert.equal(getWinListenerCount('focus'), 1);

  win.dispatchEvent({ type: 'focus' });
  assert.equal(getWinListenerCount('focus'), 0);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(lockHistory[lockHistory.length - 1], false);

  // 3. 设置页 importInput：清空 value、取消后返回 list 视图应解除锁
  const settingsBtn = container
    .querySelectorAll('button')
    .find((btn) => btn.getAttribute('aria-label') === '设置与备份');
  assert.ok(settingsBtn, '头部应存在设置按钮');
  settingsBtn.click();
  assert.equal(lockHistory[lockHistory.length - 1], true);

  const panel = container.querySelector('.ql-panel');
  const importInput = panel.querySelectorAll('input').find((el) => el.type === 'file');
  const importBtn = panel.querySelectorAll('button').find((btn) => btn.textContent === '导入 JSON');
  assert.ok(importInput, '设置页应存在 JSON 导入文件选择器');
  assert.ok(importBtn, '设置页应存在「导入 JSON」按钮');

  importInput.value = 'backup.json';
  importBtn.click();
  assert.equal(importInput.value, '');
  assert.equal(getWinListenerCount('focus'), 1);

  importInput.dispatchEvent({ type: 'cancel' });
  assert.equal(getWinListenerCount('focus'), 0);

  const backBtn = panel.querySelectorAll('button').find((btn) => btn.getAttribute('aria-label') === '返回');
  assert.ok(backBtn, '设置页头部应存在返回按钮');
  backBtn.click();
  assert.equal(lockHistory[lockHistory.length - 1], false);

  api.destroy();
});

test('panel.js：拖拽覆盖层在 mouseleave 与 window dragend 时复位，destroy() 清理 window 监听', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win, getWinListenerCount } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  const container = doc.createElement('div');
  const api = ctx.QLDock.mountPanel(container, { mode: 'dock' });
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(getWinListenerCount('dragend'), 1);
  assert.equal(getWinListenerCount('drop'), 1);

  const panel = container.querySelector('.ql-panel');
  assert.ok(panel, '应挂载 .ql-panel');

  // 1. 拖入文件显示 .ql-drop-overlay
  panel.dispatchEvent({ type: 'dragenter', dataTransfer: { types: ['Files'] } });
  const overlay = panel.querySelector('.ql-drop-overlay');
  assert.ok(overlay, '拖入文件后应挂载 .ql-drop-overlay');
  assert.equal(overlay.classList.contains('ql-hidden'), false);

  // 2. 鼠标离开面板复位覆盖层
  panel.dispatchEvent({ type: 'mouseleave' });
  assert.equal(overlay.classList.contains('ql-hidden'), true);

  // 3. 再次显示后由 window dragend 复位覆盖层
  panel.dispatchEvent({ type: 'dragenter', dataTransfer: { types: ['Files'] } });
  assert.equal(overlay.classList.contains('ql-hidden'), false);
  win.dispatchEvent({ type: 'dragend' });
  assert.equal(overlay.classList.contains('ql-hidden'), true);

  // 4. destroy() 必须移除 window 上的 dragend 与 drop 监听
  api.destroy();
  assert.equal(getWinListenerCount('dragend'), 0);
  assert.equal(getWinListenerCount('drop'), 0);
});

test('Manifest 权限与 web_accessible_resources：Chrome/Firefox 仅声明 storage 与 activeTab，Chrome 将 favicon 放入 optional_permissions 并启用 use_dynamic_url', () => {
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const firefoxManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.firefox.json'), 'utf8'));

  assert.deepEqual(chromeManifest.permissions, ['storage', 'activeTab']);
  assert.deepEqual(chromeManifest.optional_permissions, ['favicon']);
  assert.ok(Array.isArray(chromeManifest.web_accessible_resources));
  const faviconResource = chromeManifest.web_accessible_resources.find(
    (entry) => Array.isArray(entry.resources) && entry.resources.includes('_favicon/*')
  );
  assert.ok(faviconResource, 'manifest.json 缺少 _favicon/* 的 web_accessible_resources 声明');
  assert.deepEqual(faviconResource.matches, ['http://*/*', 'https://*/*']);
  assert.equal(faviconResource.use_dynamic_url, true, '必须启用 use_dynamic_url 防止扩展指纹识别');

  assert.deepEqual(firefoxManifest.permissions, ['storage', 'activeTab']);
  assert.equal(firefoxManifest.optional_permissions, undefined);
  assert.equal(firefoxManifest.web_accessible_resources, undefined);
});

test('panel.resolveAutoFaviconUrl 与 supportsOptionalFaviconSetting：严格校验可选权限与授权/开关状态', () => {
  // protocol.js 保持纯 URL 校验模块，不包含运行时 favicon 解析
  assert.equal(protocol.getAutoFaviconUrl, undefined);

  const { resolveAutoFaviconUrl, supportsOptionalFaviconSetting } = require(path.join(ROOT, 'shared/panel.js'));

  const chromiumOptionalRuntime = {
    getURL(rel) {
      return 'chrome-extension://abcdef123456/' + rel.replace(/^\/+/, '');
    },
    getManifest() {
      return { permissions: ['storage'], optional_permissions: ['favicon'] };
    }
  };

  const chromiumNoPermRuntime = {
    getURL(rel) {
      return 'chrome-extension://abcdef123456/' + rel.replace(/^\/+/, '');
    },
    getManifest() {
      return { permissions: ['storage'] };
    }
  };

  const chromiumNoGetManifestRuntime = {
    getURL(rel) {
      return 'chrome-extension://abcdef123456/' + rel.replace(/^\/+/, '');
    }
  };

  const firefoxRuntime = {
    getURL(rel) {
      return 'moz-extension://ff-uuid/' + rel.replace(/^\/+/, '');
    },
    getManifest() {
      return { permissions: ['storage'] };
    }
  };

  const mockPermsApi = {
    contains(_q, cb) {
      cb(false);
    },
    request(_q, cb) {
      cb(true);
    }
  };

  // supportsOptionalFaviconSetting：仅依赖 manifest 是否声明 optional_permissions: favicon，不要求直接访问 chrome.permissions
  assert.equal(supportsOptionalFaviconSetting(chromiumOptionalRuntime, mockPermsApi), true);
  assert.equal(supportsOptionalFaviconSetting(chromiumOptionalRuntime, null), true); // Content Script 无 chrome.permissions 也应展示开关
  assert.equal(supportsOptionalFaviconSetting(firefoxRuntime, mockPermsApi), false); // Firefox 无 optional_permissions: favicon
  assert.equal(supportsOptionalFaviconSetting(chromiumNoPermRuntime, mockPermsApi), false);
  assert.equal(supportsOptionalFaviconSetting(chromiumNoGetManifestRuntime, mockPermsApi), false);

  // optional_permissions 模式下：必须同时满足 enabled: true 且 granted: true 才返回 _favicon/
  assert.equal(resolveAutoFaviconUrl('https://github.com/symudo/quicklaunch-dock', protocol, chromiumOptionalRuntime), null);
  assert.equal(
    resolveAutoFaviconUrl('https://github.com/symudo/quicklaunch-dock', protocol, chromiumOptionalRuntime, {
      enabled: true,
      granted: false
    }),
    null
  );
  assert.equal(
    resolveAutoFaviconUrl('https://github.com/symudo/quicklaunch-dock', protocol, chromiumOptionalRuntime, {
      enabled: false,
      granted: true
    }),
    null
  );

  const chromeFav = resolveAutoFaviconUrl('https://github.com/symudo/quicklaunch-dock', protocol, chromiumOptionalRuntime, {
    enabled: true,
    granted: true
  });
  assert.ok(chromeFav);
  const parsedChromeFav = new URL(chromeFav);
  assert.equal(parsedChromeFav.protocol, 'chrome-extension:');
  assert.equal(parsedChromeFav.host, 'abcdef123456');
  assert.equal(parsedChromeFav.pathname, '/_favicon/');
  assert.equal(parsedChromeFav.searchParams.get('pageUrl'), 'https://github.com/symudo/quicklaunch-dock');
  assert.ok(Number(parsedChromeFav.searchParams.get('size')) >= 32);

  // Firefox、无 favicon 声明、缺失 getManifest 或无运行时均返回 null（禁止跨站直连 /favicon.ico）
  assert.equal(
    resolveAutoFaviconUrl('https://github.com/symudo/quicklaunch-dock', protocol, firefoxRuntime, {
      enabled: true,
      granted: true
    }),
    null
  );
  assert.equal(
    resolveAutoFaviconUrl('https://example.com/page', protocol, chromiumNoPermRuntime, {
      enabled: true,
      granted: true
    }),
    null
  );
  assert.equal(
    resolveAutoFaviconUrl('https://example.com/page', protocol, chromiumNoGetManifestRuntime, {
      enabled: true,
      granted: true
    }),
    null
  );
  assert.equal(resolveAutoFaviconUrl('https://example.com/page', protocol, null, { enabled: true, granted: true }), null);

  // 自定义协议与非法/被拦截链接返回 null（不触发图片请求）
  assert.equal(resolveAutoFaviconUrl('vscode://', protocol, chromiumOptionalRuntime, { enabled: true, granted: true }), null);
  assert.equal(
    resolveAutoFaviconUrl('obsidian://open?vault=Notes', protocol, chromiumOptionalRuntime, { enabled: true, granted: true }),
    null
  );
  assert.equal(
    resolveAutoFaviconUrl('mailto:dev@example.com', protocol, chromiumOptionalRuntime, { enabled: true, granted: true }),
    null
  );
  assert.equal(
    resolveAutoFaviconUrl('javascript:alert(1)', protocol, chromiumOptionalRuntime, { enabled: true, granted: true }),
    null
  );
  assert.equal(
    resolveAutoFaviconUrl('file:///etc/hosts', protocol, chromiumOptionalRuntime, { enabled: true, granted: true }),
    null
  );
  assert.equal(resolveAutoFaviconUrl('', protocol, chromiumOptionalRuntime, { enabled: true, granted: true }), null);
});

test('background.js 可选 favicon 权限状态同步：启动检测、onAdded/onRemoved 同步并在撤销权限时自动关闭设置', async () => {
  const { mockChrome, storageData } = createMockChrome();
  let hasFaviconPerm = false;
  const addedListeners = [];
  const removedListeners = [];
  mockChrome.runtime.getManifest = () => ({ permissions: ['storage'], optional_permissions: ['favicon'] });
  mockChrome.permissions = {
    contains(query, cb) {
      cb(Boolean(hasFaviconPerm && query && Array.isArray(query.permissions) && query.permissions.includes('favicon')));
    },
    onAdded: {
      addListener(fn) {
        addedListeners.push(fn);
      }
    },
    onRemoved: {
      addListener(fn) {
        removedListeners.push(fn);
      }
    }
  };

  // 预置一个旧设置 autoFavicon: true，但实际尚未授予权限
  storageData[store.STORAGE_KEY_SETTINGS] = { ...store.DEFAULT_SETTINGS, autoFavicon: true };
  storageData[store.STORAGE_KEY_FAVICON_GRANTED] = true;

  const bgCode = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  const bgContext = vm.createContext({
    chrome: mockChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error,
    importScripts(...scripts) {
      for (const rel of scripts) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), bgContext, { filename: rel });
      }
    }
  });
  vm.runInContext(bgCode, bgContext, { filename: 'background.js' });
  await new Promise((r) => setTimeout(r, 30));

  // 启动检测发现未授权 -> 同步 faviconGranted=false 并关闭 autoFavicon
  assert.equal(storageData[store.STORAGE_KEY_FAVICON_GRANTED], false);
  assert.equal(storageData[store.STORAGE_KEY_SETTINGS].autoFavicon, false);

  // 权限被授予 -> onAdded 同步 faviconGranted=true
  hasFaviconPerm = true;
  addedListeners.forEach((fn) => fn({ permissions: ['favicon'] }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(storageData[store.STORAGE_KEY_FAVICON_GRANTED], true);

  // 开启设置后，外部撤销权限 -> onRemoved 同步 faviconGranted=false 并关闭 autoFavicon
  storageData[store.STORAGE_KEY_SETTINGS] = { ...store.DEFAULT_SETTINGS, autoFavicon: true };
  hasFaviconPerm = false;
  removedListeners.forEach((fn) => fn({ permissions: ['favicon'] }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(storageData[store.STORAGE_KEY_FAVICON_GRANTED], false);
  assert.equal(storageData[store.STORAGE_KEY_SETTINGS].autoFavicon, false);
});

test('background.js QLDOCK_OPEN_SETTINGS_TAB：打开扩展设置标签页并过滤非法 view 参数', async () => {
  const { mockChrome, createdTabs } = createMockChrome();
  const bgCode = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  const bgContext = vm.createContext({
    chrome: mockChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Promise,
    Error,
    importScripts(...scripts) {
      for (const rel of scripts) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), bgContext, { filename: rel });
      }
    }
  });
  vm.runInContext(bgCode, bgContext, { filename: 'background.js' });

  const resp1 = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_SETTINGS_TAB', view: 'settings' },
      resolve,
      { tab: { id: 88 } }
    );
  });
  assert.equal(resp1.ok, true);
  assert.equal(createdTabs.length, 1);
  assert.equal(createdTabs[0].url, 'chrome-extension://mock-ext-id/popup/popup.html?tab=1&view=settings');
  assert.equal(createdTabs[0].active, true);
  assert.equal(createdTabs[0].openerTabId, 88);

  const resp2 = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_SETTINGS_TAB', view: 'evil&x=1' },
      resolve,
      { tab: { id: 99 } }
    );
  });
  assert.equal(resp2.ok, true);
  assert.equal(createdTabs.length, 2);
  assert.equal(createdTabs[1].url, 'chrome-extension://mock-ext-id/popup/popup.html?tab=1&view=settings');
  assert.equal(createdTabs[1].openerTabId, 99);
});

test('panel.js 与 styles.js：设置页可选权限开关、Popup 转独立页授权、Content Script 联动渲染与回退首字徽章', async () => {
  const { PANEL_CSS } = require(path.join(ROOT, 'shared/styles.js'));
  assert.match(PANEL_CSS, /\.ql-avatar\.is-favicon\s+img\s*\{[^}]*object-fit:\s*contain[^}]*padding:/s);

  const { mockChrome, createdTabs } = createMockChrome();
  let permGranted = false;
  let requestResult = false;
  let requestCalls = 0;
  mockChrome.runtime.getManifest = () => ({ permissions: ['storage'], optional_permissions: ['favicon'] });
  mockChrome.permissions = {
    contains(query, cb) {
      cb(Boolean(permGranted && query && Array.isArray(query.permissions) && query.permissions.includes('favicon')));
    },
    request(query, cb) {
      requestCalls += 1;
      if (requestResult && query && Array.isArray(query.permissions) && query.permissions.includes('favicon')) {
        permGranted = true;
        cb(true);
      } else {
        cb(false);
      }
    }
  };

  function createPanelCtx(chromeObj) {
    const { doc, win } = createMiniDom();
    const ctx = {
      chrome: chromeObj,
      document: doc,
      window: win,
      URL,
      URLSearchParams,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      Set,
      Array,
      Object,
      Number,
      Math,
      Promise,
      Error,
      console
    };
    ctx.globalThis = ctx;
    ctx.self = ctx;
    ctx.top = ctx;
    for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
    }
    return { ctx, doc };
  }

  // 加载 background.js 以处理 Dock 发来的 QLDOCK_OPEN_SETTINGS_TAB 消息
  const bgCode = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  const bgContext = vm.createContext({
    chrome: mockChrome,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Promise,
    Error,
    importScripts(...scripts) {
      for (const rel of scripts) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), bgContext, { filename: rel });
      }
    }
  });
  vm.runInContext(bgCode, bgContext, { filename: 'background.js' });

  // 模拟 Content Script 环境（共享同一套 storage/runtime，但没有 chrome.permissions 与 chrome.tabs）
  const dockChrome = {
    runtime: mockChrome.runtime,
    storage: mockChrome.storage
  };

  const { ctx: extCtx, doc: extDoc } = createPanelCtx(mockChrome);
  const { ctx: dockCtx, doc: dockDoc } = createPanelCtx(dockChrome);

  await extCtx.QLDock.store.addItemsBatch([
    { name: 'GitHub', url: 'https://github.com', iconType: 'auto' },
    { name: 'EmptyIcon', url: 'https://empty.example.com', iconType: 'auto' },
    { name: 'BrokenIcon', url: 'https://broken.example.com', iconType: 'auto' },
    { name: 'VS Code', url: 'vscode://', iconType: 'auto' },
    { name: 'Obsidian', url: 'obsidian://', iconType: 'emoji', iconValue: '📝' },
    { name: 'CustomImg', url: 'https://custom.example.com', iconType: 'image', iconValue: 'https://custom.example.com/logo.png' }
  ]);

  // 1. 默认未授权且关闭：Content Script 渲染首字徽章，绝不请求 _favicon/
  const dockContainer = dockDoc.createElement('div');
  const dockApi = dockCtx.QLDock.mountPanel(dockContainer, { mode: 'dock' });
  await new Promise((r) => setTimeout(r, 40));

  let dockCards = dockContainer.querySelectorAll('.ql-card');
  assert.equal(dockCards.length, 6);
  assert.equal(dockCards[0].querySelector('.ql-avatar').classList.contains('is-favicon'), false);
  assert.equal(dockCards[0].querySelector('.ql-avatar').children.length, 0);
  assert.equal(dockCards[0].querySelector('.ql-avatar').textContent, 'G');

  // Content Script（Dock）设置页展示「自动显示网页图标」开关；未授权时带新标签页授权提示，点击开启通过 background.js 打开设置标签页
  const dockSettingsContainer = dockDoc.createElement('div');
  const dockSettingsApi = dockCtx.QLDock.mountPanel(dockSettingsContainer, { mode: 'dock', initialView: 'settings' });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(
    dockSettingsContainer.querySelectorAll('.ql-label').some((n) => n.textContent.includes('自动显示网页图标')),
    true
  );
  const dockEnableBtnInitial = dockSettingsContainer
    .querySelectorAll('.ql-seg-btn')
    .find((b) => b.textContent === '开启（自动图标）');
  assert.ok(dockEnableBtnInitial, 'Dock 设置页应存在「开启（自动图标）」按钮');
  assert.equal(dockEnableBtnInitial.title, '将在新标签页打开以便授权网页图标权限');
  assert.equal(dockEnableBtnInitial.classList.contains('is-active'), false);
  dockEnableBtnInitial.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(requestCalls, 0, 'Dock 未授权时不应调用 chrome.permissions.request，应经由 background.js 打开独立设置页');
  assert.equal(createdTabs.length, 1);
  assert.ok(createdTabs[0].url.endsWith('/popup/popup.html?tab=1&view=settings'));
  assert.equal(createdTabs[0].active, true);

  // 2. Popup 设置页：未授权时点击「开启（自动图标）」转入独立标签页 ?tab=1&view=settings，避免浮窗失焦关闭
  const popupSettingsContainer = extDoc.createElement('div');
  const popupSettingsApi = extCtx.QLDock.mountPanel(popupSettingsContainer, { mode: 'popup', initialView: 'settings' });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(
    popupSettingsContainer.querySelectorAll('.ql-label').some((n) => n.textContent.includes('自动显示网页图标')),
    true
  );
  const popupEnableBtn = popupSettingsContainer.querySelectorAll('.ql-seg-btn').find((b) => b.textContent === '开启（自动图标）');
  assert.ok(popupEnableBtn, 'Popup 设置页应存在「开启（自动图标）」按钮');
  popupEnableBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(requestCalls, 0, 'Popup 未授权时不应直接触发权限弹窗，应先打开独立标签页');
  assert.equal(createdTabs.length, 2);
  assert.ok(createdTabs[1].url.endsWith('/popup/popup.html?tab=1&view=settings'));

  // 3. 独立标签页设置页：点击开启 -> 拒绝授权时保持关闭；同意授权后写入状态并实时同步到 Content Script
  const tabSettingsContainer = extDoc.createElement('div');
  const tabSettingsApi = extCtx.QLDock.mountPanel(tabSettingsContainer, { mode: 'tab', initialView: 'settings' });
  await new Promise((r) => setTimeout(r, 40));

  requestResult = false;
  tabSettingsContainer.querySelectorAll('.ql-seg-btn').find((b) => b.textContent === '开启（自动图标）').click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(requestCalls, 1);
  assert.equal(dockContainer.querySelectorAll('.ql-card')[0].querySelector('.ql-avatar').classList.contains('is-favicon'), false);

  requestResult = true;
  tabSettingsContainer.querySelectorAll('.ql-seg-btn').find((b) => b.textContent === '开启（自动图标）').click();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(requestCalls, 2);

  // Content Script 列表与设置页均已通过 storage.onChanged 实时同步为已授权开启状态
  const dockEnableBtnAfterGrant = dockSettingsContainer
    .querySelectorAll('.ql-seg-btn')
    .find((b) => b.textContent === '开启（自动图标）');
  assert.equal(dockEnableBtnAfterGrant.classList.contains('is-active'), true);
  assert.equal(dockEnableBtnAfterGrant.title, '使用浏览器本地缓存的网站图标（按需申请 favicon 权限）');

  dockCards = dockContainer.querySelectorAll('.ql-card');
  const ghAvatar = dockCards[0].querySelector('.ql-avatar');
  assert.equal(ghAvatar.classList.contains('is-favicon'), true);
  assert.equal(ghAvatar.classList.contains('is-image'), true);
  const ghImg = ghAvatar.children[0];
  assert.equal(ghImg.tagName, 'IMG');
  assert.equal(ghImg.referrerPolicy, 'no-referrer');
  assert.equal(ghImg.loading, 'lazy');
  assert.equal(ghImg.decoding, 'async');
  assert.ok(ghImg.src.startsWith('chrome-extension://mock-ext-id/_favicon/?'));
  ghImg.naturalWidth = 32;
  ghImg.onload();
  assert.equal(ghAvatar.classList.contains('is-favicon'), true);
  assert.equal(ghAvatar.children.length, 1);

  // 4. 0x0 响应：onload 时 naturalWidth === 0 自动回退首字徽章
  const emptyAvatar = dockCards[1].querySelector('.ql-avatar');
  const emptyImg = emptyAvatar.children[0];
  assert.equal(emptyImg.tagName, 'IMG');
  emptyImg.naturalWidth = 0;
  emptyImg.onload();
  assert.equal(emptyAvatar.classList.contains('is-favicon'), false);
  assert.equal(emptyAvatar.classList.contains('is-image'), false);
  assert.equal(emptyAvatar.children.length, 0);
  assert.equal(emptyAvatar.textContent, 'E');
  assert.ok(emptyAvatar.style.background.startsWith('linear-gradient('));

  // 5. 加载失败：onerror 自动回退首字徽章
  const brokenAvatar = dockCards[2].querySelector('.ql-avatar');
  const brokenImg = brokenAvatar.children[0];
  assert.equal(brokenImg.tagName, 'IMG');
  brokenImg.onerror();
  assert.equal(brokenAvatar.classList.contains('is-favicon'), false);
  assert.equal(brokenAvatar.classList.contains('is-image'), false);
  assert.equal(brokenAvatar.children.length, 0);
  assert.equal(brokenAvatar.textContent, 'B');
  assert.ok(brokenAvatar.style.background.startsWith('linear-gradient('));

  // 6. 自定义协议 auto 项与手动 emoji/image 项保持原有行为
  const vscodeAvatar = dockCards[3].querySelector('.ql-avatar');
  assert.equal(vscodeAvatar.classList.contains('is-favicon'), false);
  assert.equal(vscodeAvatar.children.length, 0);
  assert.equal(vscodeAvatar.textContent, 'V');

  const emojiAvatar = dockCards[4].querySelector('.ql-avatar');
  assert.equal(emojiAvatar.classList.contains('is-emoji'), true);
  assert.equal(emojiAvatar.textContent, '📝');

  const customImgAvatar = dockCards[5].querySelector('.ql-avatar');
  assert.equal(customImgAvatar.classList.contains('is-image'), true);
  assert.equal(customImgAvatar.classList.contains('is-favicon'), false);
  assert.equal(customImgAvatar.children[0].src, 'https://custom.example.com/logo.png');

  // 7. 已授权时在 Dock 设置页原地关闭与重新开启，不打开新标签页也不重新请求权限，并实时同步到 Dock 列表
  const tabsBeforeDockToggle = createdTabs.length;
  const requestsBeforeDockToggle = requestCalls;
  dockSettingsContainer.querySelectorAll('.ql-seg-btn').find((b) => b.textContent === '关闭（首字徽章）').click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(createdTabs.length, tabsBeforeDockToggle);
  assert.equal(requestCalls, requestsBeforeDockToggle);
  const ghAvatarAfterOff = dockContainer.querySelectorAll('.ql-card')[0].querySelector('.ql-avatar');
  assert.equal(ghAvatarAfterOff.classList.contains('is-favicon'), false);
  assert.equal(ghAvatarAfterOff.children.length, 0);
  assert.equal(ghAvatarAfterOff.textContent, 'G');
  assert.equal(
    dockSettingsContainer.querySelectorAll('.ql-seg-btn').find((b) => b.textContent === '关闭（首字徽章）').classList.contains('is-active'),
    true
  );

  dockSettingsContainer.querySelectorAll('.ql-seg-btn').find((b) => b.textContent === '开启（自动图标）').click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(createdTabs.length, tabsBeforeDockToggle);
  assert.equal(requestCalls, requestsBeforeDockToggle);
  const ghAvatarAfterReEnable = dockContainer.querySelectorAll('.ql-card')[0].querySelector('.ql-avatar');
  assert.equal(ghAvatarAfterReEnable.classList.contains('is-favicon'), true);
  assert.equal(
    dockSettingsContainer.querySelectorAll('.ql-seg-btn').find((b) => b.textContent === '开启（自动图标）').classList.contains('is-active'),
    true
  );

  // 关闭开关后 Content Script 实时回退首字徽章
  tabSettingsContainer.querySelectorAll('.ql-seg-btn').find((b) => b.textContent === '关闭（首字徽章）').click();
  await new Promise((r) => setTimeout(r, 40));
  const ghAvatarAfterTabOff = dockContainer.querySelectorAll('.ql-card')[0].querySelector('.ql-avatar');
  assert.equal(ghAvatarAfterTabOff.classList.contains('is-favicon'), false);
  assert.equal(ghAvatarAfterTabOff.children.length, 0);
  assert.equal(ghAvatarAfterTabOff.textContent, 'G');

  // 8. 表单视图保留原有「首字徽章」选项文案
  const formContainer = extDoc.createElement('div');
  const formApi = extCtx.QLDock.mountPanel(formContainer, { mode: 'popup', initialView: 'form' });
  await new Promise((r) => setTimeout(r, 40));
  const segLabels = formContainer.querySelectorAll('.ql-seg-btn').map((b) => b.textContent);
  assert.deepEqual(segLabels, ['首字徽章', 'Emoji', '图片图标']);

  // 9. Firefox 环境（无 optional_permissions: favicon）：Tab 与 Dock 设置页均不展示开关，列表不创建 <img>
  mockChrome.runtime.getManifest = () => ({ permissions: ['storage'] });
  const ffSettingsContainer = extDoc.createElement('div');
  const ffSettingsApi = extCtx.QLDock.mountPanel(ffSettingsContainer, { mode: 'tab', initialView: 'settings' });
  const ffDockSettingsContainer = dockDoc.createElement('div');
  const ffDockSettingsApi = dockCtx.QLDock.mountPanel(ffDockSettingsContainer, { mode: 'dock', initialView: 'settings' });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(
    ffSettingsContainer.querySelectorAll('.ql-label').some((n) => n.textContent.includes('自动显示网页图标')),
    false
  );
  assert.equal(
    ffDockSettingsContainer.querySelectorAll('.ql-label').some((n) => n.textContent.includes('自动显示网页图标')),
    false
  );

  ffDockSettingsApi.destroy();
  ffSettingsApi.destroy();
  formApi.destroy();
  tabSettingsApi.destroy();
  popupSettingsApi.destroy();
  dockSettingsApi.destroy();
  dockApi.destroy();
});

test('Adwaita 设计系统：CSS 语义令牌、47px 标题栏、34px 圆形按钮、阶梯圆角、暗色胶囊提示与减弱动效', () => {
  const { PANEL_CSS } = require(path.join(ROOT, 'shared/styles.js'));
  assert.match(PANEL_CSS, /--window-bg:\s*#fafafb/);
  assert.match(PANEL_CSS, /--view-bg:\s*#ffffff/);
  assert.match(PANEL_CSS, /--headerbar-bg:\s*#ffffff/);
  assert.match(PANEL_CSS, /--sidebar-bg:\s*#ebebed/);
  assert.match(PANEL_CSS, /--card-bg:\s*#ffffff/);
  assert.match(PANEL_CSS, /--window-bg:\s*#222226/);
  assert.match(PANEL_CSS, /--view-bg:\s*#1d1d20/);
  assert.match(PANEL_CSS, /--headerbar-bg:\s*#2e2e32/);
  assert.match(PANEL_CSS, /--card-bg:\s*rgb\(255 255 255 \/ 8%\)/);
  assert.match(PANEL_CSS, /--popover-bg:\s*#36363a/);
  assert.match(PANEL_CSS, /--ql-accent:\s*#3584e4/);
  assert.match(PANEL_CSS, /--ql-toast-bg:\s*#505053/);
  assert.match(PANEL_CSS, /--ql-radius-control:\s*9px/);
  assert.match(PANEL_CSS, /--ql-radius-card:\s*12px/);
  assert.match(PANEL_CSS, /--ql-radius-window:\s*15px/);
  assert.match(PANEL_CSS, /--ql-radius-pill:\s*999px/);
  assert.match(PANEL_CSS, /--ql-ease:\s*200ms cubic-bezier\(\.25,\s*\.46,\s*\.45,\s*\.94\)/);
  assert.match(PANEL_CSS, /\.ql-header\s*\{[^}]*height:\s*47px/s);
  assert.match(PANEL_CSS, /\.ql-icon-btn\s*\{[^}]*width:\s*34px;[^}]*height:\s*34px/s);
  assert.match(PANEL_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('Adwaita 交互：标题栏浅色/深色快捷切换同步 store 且设置页胶囊开关控制 hoverOpen', async () => {
  const { mockChrome, storageData } = createMockChrome();
  const { doc, win } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  await ctx.QLDock.store.addItem({ name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' });

  const container = doc.createElement('div');
  const seenThemes = [];
  const api = ctx.QLDock.mountPanel(container, {
    mode: 'tab',
    onSettingsChange(settings) {
      seenThemes.push(settings.theme);
    }
  });
  await new Promise((r) => setTimeout(r, 40));

  const themeBtn = container.querySelectorAll('button').find((b) => b.getAttribute('data-role') === 'theme-toggle');
  assert.ok(themeBtn, '标题栏应包含浅色/深色快捷切换按钮');
  assert.ok(themeBtn.getAttribute('aria-label'), '主题切换按钮应具有 aria-label');

  // 默认 auto（无 matchMedia 时视为浅色）-> 点击切至 dark
  themeBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(storageData.qldock_settings_v1.theme, 'dark');
  assert.equal(seenThemes[seenThemes.length - 1], 'dark');
  assert.equal(themeBtn.getAttribute('aria-pressed'), 'true');

  // 再次点击 -> 切回 light
  themeBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(storageData.qldock_settings_v1.theme, 'light');
  assert.equal(seenThemes[seenThemes.length - 1], 'light');
  assert.equal(themeBtn.getAttribute('aria-pressed'), 'false');

  // 切换到设置页并测试 hoverOpen Adwaita 胶囊开关
  const settingsBtn = container.querySelectorAll('.ql-icon-btn').find((b) => b.title.includes('设置'));
  assert.ok(settingsBtn, '应存在设置按钮');
  settingsBtn.click();
  await new Promise((r) => setTimeout(r, 30));

  const hoverSwitch = container.querySelectorAll('button').find((b) => b.getAttribute('role') === 'switch');
  assert.ok(hoverSwitch, '设置页应包含 role="switch" 的胶囊开关');
  assert.equal(hoverSwitch.getAttribute('aria-checked'), 'true');

  hoverSwitch.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(storageData.qldock_settings_v1.hoverOpen, false);

  const hoverSwitchAfter = container.querySelectorAll('button').find((b) => b.getAttribute('role') === 'switch');
  assert.equal(hoverSwitchAfter.getAttribute('aria-checked'), 'false');

  api.destroy();
});

test('launcher/launch.js：同步已保存的 theme 设置到 documentElement[data-theme]', async () => {
  const env = runLauncherEnv({
    search: '?url=' + encodeURIComponent('vscode://') + '&name=VSCode&openerTabId=10'
  });
  const attrs = {};
  env.document.documentElement = {
    setAttribute(k, v) {
      attrs[k] = v;
    },
    getAttribute(k) {
      return attrs[k];
    }
  };

  // 重新运行以验证在 documentElement 存在时从 store 同步 dark 主题
  const { mockChrome, storageData } = createMockChrome();
  storageData.qldock_settings_v1 = { theme: 'dark' };
  const protocol = require(path.join(ROOT, 'shared/protocol.js'));
  const storeCtx = { chrome: mockChrome, QLDock: { protocol } };
  storeCtx.globalThis = storeCtx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/store.js'), 'utf8'), storeCtx, { filename: 'shared/store.js' });

  const makeEl = () => ({
    textContent: '',
    disabled: false,
    style: { display: '' },
    classList: { add() {}, remove() {} },
    addEventListener() {}
  });
  const mockDoc = {
    documentElement: {
      setAttribute(k, v) {
        attrs[k] = v;
      }
    },
    getElementById() {
      return makeEl();
    }
  };
  const winObj = {
    location: { search: '?url=' + encodeURIComponent('vscode://') + '&name=VSCode', href: '' },
    chrome: mockChrome,
    QLDock: { protocol, store: storeCtx.QLDock.store },
    close() {}
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'launcher/launch.js'), 'utf8'), {
    window: winObj,
    document: mockDoc,
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Promise
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(attrs['data-theme'], 'dark');
});

test('panel.js & popup.js：Popup 编辑态点击上传图转独立标签页保留 editingId 与表单草稿并原地更新不重复', async () => {
  const { mockChrome, createdTabs } = createMockChrome();

  function createMockLocalStorage() {
    const map = new Map();
    return {
      get length() {
        return map.size;
      },
      key(index) {
        return Array.from(map.keys())[index] ?? null;
      },
      getItem(k) {
        return map.has(k) ? map.get(k) : null;
      },
      setItem(k, v) {
        map.set(String(k), String(v));
      },
      removeItem(k) {
        map.delete(String(k));
      },
      _map: map
    };
  }

  function createPopupSandbox({ search = '', localStorage = null } = {}) {
    const { doc, win } = createMiniDom();
    doc.head = doc.createElement('head');
    const appEl = doc.createElement('div');
    appEl.id = 'app';
    doc.body.appendChild(appEl);
    doc.getElementById = (id) => (id === 'app' ? appEl : null);
    win.location = { hostname: 'mock-ext-id', search };
    if (localStorage) {
      win.localStorage = localStorage;
    }

    const ctx = {
      chrome: mockChrome,
      document: doc,
      window: win,
      localStorage: localStorage || undefined,
      URL,
      URLSearchParams,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      Set,
      Array,
      Object,
      Number,
      Math,
      Date,
      JSON,
      Promise,
      Error,
      console
    };
    ctx.globalThis = ctx;
    ctx.self = ctx;
    ctx.top = ctx;

    for (const rel of [
      'shared/protocol.js',
      'shared/reg-parser.js',
      'shared/store.js',
      'shared/styles.js',
      'shared/panel.js'
    ]) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
    }
    win.QLDock = ctx.QLDock;
    return { ctx, doc, win, appEl };
  }

  const sharedLocalStorage = createMockLocalStorage();
  // 预置一个已过期草稿键，验证写入新草稿时自动清理
  sharedLocalStorage.setItem(
    'qldock_form_draft_v1_stale',
    JSON.stringify({ createdAt: Date.now() - 20 * 60 * 1000, name: 'Stale' })
  );

  // 1. 在 Popup 模式下初始化两条快捷方式
  const popupEnv = createPopupSandbox({ search: '', localStorage: sharedLocalStorage });
  await popupEnv.ctx.QLDock.store.addItemsBatch([
    { name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' },
    { name: 'Obsidian', url: 'obsidian://', iconType: 'auto' }
  ]);
  const initialItems = (await popupEnv.ctx.QLDock.store.loadAll()).items;
  const targetItem = initialItems.find((it) => it.name === 'VS Code');
  assert.ok(targetItem);

  const popupApi = popupEnv.ctx.QLDock.mountPanel(popupEnv.appEl, { mode: 'popup' });
  await new Promise((r) => setTimeout(r, 40));

  // 进入编辑态并修改未保存字段、切换图片图标并点击「上传图」
  const cards = popupEnv.appEl.querySelectorAll('.ql-card');
  const vscodeCard = cards.find((c) => c.textContent.includes('VS Code'));
  assert.ok(vscodeCard);
  vscodeCard.querySelector('.ql-card-edit').click();

  const popupInputs = popupEnv.appEl.querySelectorAll('.ql-input');
  popupInputs[0].value = 'VS Code Insiders';
  popupInputs[0].dispatchEvent({ type: 'input', bubbles: true });
  popupInputs[1].value = 'vscode-insiders://open';
  popupInputs[1].dispatchEvent({ type: 'input', bubbles: true });

  // 在切换到图片图标前输入 Emoji 草稿以验证 iconDraft.emoji 一并保留
  const popupEmojiInput = popupEnv.appEl
    .querySelectorAll('.ql-input')
    .find((el) => el.placeholder && el.placeholder.includes('Emoji'));
  assert.ok(popupEmojiInput);
  popupEmojiInput.value = '🚀';
  popupEmojiInput.dispatchEvent({ type: 'input', bubbles: true });

  const imageSegBtn = popupEnv.appEl
    .querySelectorAll('.ql-seg-btn')
    .find((b) => b.textContent === '图片图标');
  imageSegBtn.click();

  const popupImgInput = popupEnv.appEl.querySelector('.ql-upload-row').querySelector('input');
  popupImgInput.value = 'https://example.com/draft.png';
  popupImgInput.dispatchEvent({ type: 'input', bubbles: true });

  const uploadBtn = popupEnv.appEl
    .querySelectorAll('.ql-btn')
    .find((b) => b.textContent === '上传图');
  assert.ok(uploadBtn);
  uploadBtn.click();

  // 断言：过期草稿已清理，新标签页 URL 携带 edit 与 draft 参数
  assert.equal(sharedLocalStorage.getItem('qldock_form_draft_v1_stale'), null);
  assert.equal(createdTabs.length, 1);
  const tabUrl = new URL(createdTabs[0].url);
  assert.equal(tabUrl.searchParams.get('tab'), '1');
  assert.equal(tabUrl.searchParams.get('view'), 'form');
  assert.equal(tabUrl.searchParams.get('edit'), targetItem.id);
  const draftId = tabUrl.searchParams.get('draft');
  assert.ok(draftId);
  assert.ok(sharedLocalStorage.getItem('qldock_form_draft_v1_' + draftId));

  // 2. 在独立标签页中运行 popup/popup.js，验证消费并清除一次性草稿、恢复编辑态与未保存字段
  const tabEnv = createPopupSandbox({ search: tabUrl.search, localStorage: sharedLocalStorage });
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8'), tabEnv.ctx, {
    filename: 'popup/popup.js'
  });
  await new Promise((r) => setTimeout(r, 40));

  // 一次性草稿已被立即移除
  assert.equal(sharedLocalStorage.getItem('qldock_form_draft_v1_' + draftId), null);

  // 标题应为「编辑快捷方式」而非「新增快捷方式」
  const headerBrand = tabEnv.appEl.querySelector('.ql-brand');
  assert.ok(headerBrand.textContent.includes('编辑快捷方式'));

  const tabInputs = tabEnv.appEl.querySelectorAll('.ql-input');
  assert.equal(tabInputs[0].value, 'VS Code Insiders');
  assert.equal(tabInputs[1].value, 'vscode-insiders://open');

  const tabActiveSeg = tabEnv.appEl.querySelector('.ql-seg-btn.is-active');
  assert.equal(tabActiveSeg.textContent, '图片图标');
  const tabImgInput = tabEnv.appEl.querySelector('.ql-upload-row').querySelector('input');
  assert.equal(tabImgInput.value, 'https://example.com/draft.png');

  // 切到 Emoji 确认 iconDraft.emoji 保留，再切回图片图标修改并保存
  tabEnv.appEl
    .querySelectorAll('.ql-seg-btn')
    .find((b) => b.textContent === 'Emoji')
    .click();
  const tabEmojiInput = tabEnv.appEl
    .querySelectorAll('.ql-input')
    .find((el) => el.placeholder && el.placeholder.includes('Emoji'));
  assert.equal(tabEmojiInput.value, '🚀');

  tabEnv.appEl
    .querySelectorAll('.ql-seg-btn')
    .find((b) => b.textContent === '图片图标')
    .click();
  const tabImgInput2 = tabEnv.appEl.querySelector('.ql-upload-row').querySelector('input');
  tabImgInput2.value = 'https://example.com/final.png';
  tabImgInput2.dispatchEvent({ type: 'input', bubbles: true });

  const formEl = tabEnv.appEl.querySelector('.ql-form');
  formEl.dispatchEvent({ type: 'submit', bubbles: true });
  await new Promise((r) => setTimeout(r, 40));

  // 保存后原地更新原快捷方式，不产生重复项
  const afterSave = (await tabEnv.ctx.QLDock.store.loadAll()).items;
  assert.equal(afterSave.length, 2);
  const updated = afterSave.find((it) => it.id === targetItem.id);
  assert.ok(updated);
  assert.equal(updated.name, 'VS Code Insiders');
  assert.equal(updated.url, 'vscode-insiders://open');
  assert.equal(updated.iconType, 'image');
  assert.equal(updated.iconValue, 'https://example.com/final.png');

  // 再次打开新增表单应为干净初始状态（草稿仅消费一次）
  tabEnv.appEl.querySelector('.ql-icon-btn.is-primary').click();
  const cleanBrand = tabEnv.appEl.querySelector('.ql-brand');
  assert.ok(cleanBrand.textContent.includes('新增快捷方式'));
  const cleanInputs = tabEnv.appEl.querySelectorAll('.ql-input');
  assert.equal(cleanInputs[0].value, '');
  assert.equal(cleanInputs[1].value, '');
  assert.equal(tabEnv.appEl.querySelector('.ql-seg-btn.is-active').textContent, '首字徽章');

  // 3. 兜底测试：localStorage 为空或抛错时，edit 参数仍恢复编辑态并更新原项
  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    removeItem() {
      throw new Error('SecurityError');
    }
  };
  const fallbackEnv = createPopupSandbox({
    search: `?tab=1&view=form&edit=${encodeURIComponent(targetItem.id)}&draft=missing_key`,
    localStorage: throwingStorage
  });
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8'), fallbackEnv.ctx, {
    filename: 'popup/popup.js'
  });
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(fallbackEnv.appEl.querySelector('.ql-brand').textContent.includes('编辑快捷方式'));
  const fbInputs = fallbackEnv.appEl.querySelectorAll('.ql-input');
  assert.equal(fbInputs[0].value, 'VS Code Insiders');
  fbInputs[0].value = 'VS Code Final';
  fbInputs[0].dispatchEvent({ type: 'input', bubbles: true });
  fallbackEnv.appEl.querySelector('.ql-form').dispatchEvent({ type: 'submit', bubbles: true });
  await new Promise((r) => setTimeout(r, 40));

  const afterFallbackSave = (await fallbackEnv.ctx.QLDock.store.loadAll()).items;
  assert.equal(afterFallbackSave.length, 2);
  assert.equal(afterFallbackSave.find((it) => it.id === targetItem.id).name, 'VS Code Final');

  // 4. 兜底测试：编辑目标在标签页加载前已被删除时，init 校验后清空 editingId，标题回退为新增态
  await fallbackEnv.ctx.QLDock.store.removeItem(targetItem.id);
  const deletedEnv = createPopupSandbox({
    search: `?tab=1&view=form&edit=${encodeURIComponent(targetItem.id)}`,
    localStorage: createMockLocalStorage()
  });
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8'), deletedEnv.ctx, {
    filename: 'popup/popup.js'
  });
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(deletedEnv.appEl.querySelector('.ql-brand').textContent.includes('新增快捷方式'));
  assert.equal(deletedEnv.appEl.querySelector('.ql-btn.is-danger'), null);

  popupApi.destroy();
});

test('content/dock.js 监听抽屉高度变化并在上下半屏（topPercent 54% / 58%）视图切换时自动重钳位', async () => {
  // 1. 上半屏（topPercent = 54%，vh = 700）：无 ResizeObserver 时通过 panel.js onRender 立即重钳位
  const topHarness = createDockTestHarness({
    hostname: 'example.com',
    enableResizeObserver: false,
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'auto', iconValue: '' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 54,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await topHarness.settle();
  topHarness.sandbox.innerHeight = 700;
  topHarness.drawer.mockOffsetHeight = 220;
  topHarness.handleHit.dispatchEvent({ type: 'click' });
  await topHarness.settle();

  // 紧凑列表（220px）：锚定在拉手附近 top = 330px
  assert.equal(topHarness.drawer.style.top, '330px');
  assert.equal(topHarness.drawer.style.bottom, 'auto');

  // 切换到 Settings（高度增至 520px）：通过 onRender 立即重钳位到 top = 168px（bottom = 688 <= 700 - 12）
  topHarness.drawer.mockOffsetHeight = 520;
  const settingsBtn = topHarness.drawer.querySelectorAll('.ql-icon-btn').find((b) => b.title === '设置与备份');
  assert.ok(settingsBtn);
  settingsBtn.dispatchEvent({ type: 'click' });
  assert.equal(topHarness.drawer.style.top, '168px');
  assert.equal(topHarness.drawer.style.bottom, 'auto');
  assert.equal(topHarness.storageData.qldock_settings_v1.topPercent, 54);

  // 返回紧凑列表（高度回落至 220px）：重新锚定回 top = 330px
  topHarness.drawer.mockOffsetHeight = 220;
  const backBtn = topHarness.drawer.querySelectorAll('.ql-icon-btn').find((b) => b.title === '返回');
  assert.ok(backBtn);
  backBtn.dispatchEvent({ type: 'click' });
  assert.equal(topHarness.drawer.style.top, '330px');
  assert.equal(topHarness.drawer.style.bottom, 'auto');

  // 切换到新增表单（高度增至 520px）：再次重钳位到 top = 168px
  topHarness.drawer.mockOffsetHeight = 520;
  const addBtn = topHarness.drawer.querySelectorAll('.ql-icon-btn').find((b) => b.title === '新增快捷方式');
  assert.ok(addBtn);
  addBtn.dispatchEvent({ type: 'click' });
  assert.equal(topHarness.drawer.style.top, '168px');
  assert.equal(topHarness.drawer.style.bottom, 'auto');

  // 2. 下半屏（topPercent = 58%，vh = 700）：启用 ResizeObserver 覆盖上下切换
  const bottomHarness = createDockTestHarness({
    hostname: 'example.com',
    enableResizeObserver: true,
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'Obsidian', url: 'obsidian://', iconType: 'auto', iconValue: '' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 58,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await bottomHarness.settle();
  bottomHarness.sandbox.innerHeight = 700;
  bottomHarness.drawer.mockOffsetHeight = 220;
  bottomHarness.handleHit.dispatchEvent({ type: 'click' });
  await bottomHarness.settle();

  // 紧凑列表（220px）：锚定在拉手附近 bottom = 246px
  assert.equal(bottomHarness.drawer.style.bottom, '246px');
  assert.equal(bottomHarness.drawer.style.top, 'auto');

  // 仅由 ResizeObserver 通知高度增至 520px（例如内容异步展开/列表项变化）-> 重钳位至 bottom = 168px（top = 700 - 168 - 520 = 12）
  assert.equal(bottomHarness.resizeObservers.length, 1);
  bottomHarness.drawer.mockOffsetHeight = 520;
  bottomHarness.resizeObservers[0].trigger([{ target: bottomHarness.drawer }]);
  assert.equal(bottomHarness.drawer.style.bottom, '168px');
  assert.equal(bottomHarness.drawer.style.top, 'auto');
  assert.equal(bottomHarness.storageData.qldock_settings_v1.topPercent, 58);

  // 高度回落至 220px -> 重新锚定回 bottom = 246px
  bottomHarness.drawer.mockOffsetHeight = 220;
  bottomHarness.resizeObservers[0].trigger([{ target: bottomHarness.drawer }]);
  assert.equal(bottomHarness.drawer.style.bottom, '246px');
  assert.equal(bottomHarness.drawer.style.top, 'auto');
});

test('content/dock.js ResizeObserver 暂停/恢复、跳过重复内联样式写入与极短视口 vh-24 上限钳位', async () => {
  const harness = createDockTestHarness({
    hostname: 'example.com',
    enableResizeObserver: true,
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'auto', iconValue: '' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 54,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    }
  });
  await harness.settle();

  // 关闭状态下尚未创建或启动 ResizeObserver
  assert.equal(harness.resizeObservers.length, 0);

  // 打开抽屉后开始 observe
  harness.sandbox.innerHeight = 700;
  harness.drawer.mockOffsetHeight = 520;
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();

  assert.equal(harness.resizeObservers.length, 1);
  const obs = harness.resizeObservers[0];
  assert.equal(obs.observed.has(harness.drawer), true);
  assert.equal(harness.drawer.style.top, '168px');
  assert.equal(harness.drawer.style.bottom, 'auto');

  // 相同高度下再次触发 ResizeObserver 与 window resize 不应重复写入内联样式
  const topWritesBefore = harness.drawer.styleWrites.top;
  const bottomWritesBefore = harness.drawer.styleWrites.bottom;
  obs.trigger([{ target: harness.drawer }]);
  harness.sandbox.dispatchWindowEvent({ type: 'resize' });
  assert.equal(harness.drawer.styleWrites.top, topWritesBefore);
  assert.equal(harness.drawer.styleWrites.bottom, bottomWritesBefore);

  // 极短视口（vh = 120，vh - 24 = 96 < Math.round(120 * 0.82) = 98）：有效高度受 vh - 24 约束且偏移钳位 >= 12
  harness.sandbox.innerHeight = 120;
  harness.drawer.mockOffsetHeight = 110;
  harness.sandbox.dispatchWindowEvent({ type: 'resize' });
  assert.equal(harness.drawer.style.top, '12px');
  assert.equal(harness.drawer.style.bottom, 'auto');

  // 关闭抽屉时取消 observe，且滞后触发的回调不会读取 offsetHeight 或改写样式
  harness.handleHit.dispatchEvent({ type: 'click' });
  assert.equal(obs.observed.has(harness.drawer), false);
  const readsWhenClosed = harness.drawer.offsetHeightReads;
  const topWritesWhenClosed = harness.drawer.styleWrites.top;
  harness.drawer.mockOffsetHeight = 400;
  obs.trigger([{ target: harness.drawer }]);
  assert.equal(harness.drawer.offsetHeightReads, readsWhenClosed);
  assert.equal(harness.drawer.styleWrites.top, topWritesWhenClosed);

  // 重新展开后恢复 observe；进入全屏隐藏时立即取消 observe 并忽略回调
  harness.handleHit.dispatchEvent({ type: 'click' });
  assert.equal(obs.observed.has(harness.drawer), true);
  harness.mockDocument.fullscreenElement = {};
  harness.mockDocument.dispatchEvent({ type: 'fullscreenchange' });
  assert.equal(obs.observed.has(harness.drawer), false);
  const readsWhenFullscreen = harness.drawer.offsetHeightReads;
  harness.drawer.mockOffsetHeight = 500;
  obs.trigger([{ target: harness.drawer }]);
  assert.equal(harness.drawer.offsetHeightReads, readsWhenFullscreen);
});

test('shared/panel.js mountPanel：render() 末尾触发可选 onRender 回调', async () => {
  let renderCount = 0;
  const harness = createDockTestHarness({
    hostname: 'example.com',
    initialStorage: {
      qldock_items_v1: [{ id: '1', name: 'VS Code', url: 'vscode://', iconType: 'auto', iconValue: '' }],
      qldock_settings_v1: {
        side: 'right',
        topPercent: 42,
        hoverOpen: true,
        theme: 'auto',
        hiddenHosts: []
      }
    },
    mountPanelSpy(container, options, origMountPanel) {
      assert.equal(typeof options.onRender, 'function');
      return origMountPanel(container, {
        ...options,
        onRender() {
          renderCount += 1;
          options.onRender();
        }
      });
    }
  });
  await harness.settle();
  harness.handleHit.dispatchEvent({ type: 'click' });
  await harness.settle();
  assert.ok(renderCount >= 1);

  const countAfterInit = renderCount;
  const settingsBtn = harness.drawer.querySelectorAll('.ql-icon-btn').find((b) => b.title === '设置与备份');
  assert.ok(settingsBtn);
  settingsBtn.dispatchEvent({ type: 'click' });
  assert.equal(renderCount, countAfterInit + 1);

  const backBtn = harness.drawer.querySelectorAll('.ql-icon-btn').find((b) => b.title === '返回');
  assert.ok(backBtn);
  backBtn.dispatchEvent({ type: 'click' });
  assert.equal(renderCount, countAfterInit + 2);
});



function createPanelVmContext(mockChrome, doc, win) {
  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }
  win.QLDock = ctx.QLDock;
  return ctx;
}

test('popup/popup.js：缺少 #app 或 window.QLDock 时安全早退，不注入样式也不报错', () => {
  const popupCode = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');

  // 1. 缺少 #app，但存在 window.QLDock
  {
    const { doc, win } = createMiniDom();
    let mountCalled = 0;
    win.location.search = '?tab=1&view=settings';
    win.QLDock = {
      PANEL_CSS: '.ql-panel {}',
      mountPanel() {
        mountCalled += 1;
        return {};
      }
    };
    const ctx = { document: doc, window: win, URLSearchParams };
    assert.doesNotThrow(() => vm.runInNewContext(popupCode, ctx, { filename: 'popup/popup.js' }));
    assert.equal(mountCalled, 0);
    assert.equal(doc.head.children.length, 0);
    assert.equal(doc.body.classList.contains('is-tab-page'), false);
    assert.equal(doc.body.getAttribute('data-theme'), null);
  }

  // 2. 存在 #app，但缺少 window.QLDock
  {
    const { doc, win } = createMiniDom();
    const app = doc.createElement('div');
    app.setAttribute('id', 'app');
    doc.body.appendChild(app);
    win.location.search = '?tab=1';
    const ctx = { document: doc, window: win, URLSearchParams };
    assert.doesNotThrow(() => vm.runInNewContext(popupCode, ctx, { filename: 'popup/popup.js' }));
    assert.equal(doc.head.children.length, 0);
    assert.equal(doc.body.classList.contains('is-tab-page'), false);
    assert.equal(doc.body.getAttribute('data-theme'), null);
  }
});

test('popup/popup.js：默认弹窗模式（?）与独立标签页模式（?tab=1&view=settings）的样式注入、主题同步与 Escape 委派', async () => {
  const popupCode = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');

  // 1. 默认弹窗模式（?）
  {
    const { mockChrome } = createMockChrome();
    const { doc, win } = createMiniDom();
    win.location.search = '?';
    const app = doc.createElement('div');
    app.setAttribute('id', 'app');
    doc.body.appendChild(app);

    const ctx = createPanelVmContext(mockChrome, doc, win);
    const origMount = ctx.QLDock.mountPanel;
    let capturedOpts = null;
    let capturedApi = null;
    ctx.QLDock.mountPanel = (container, opts) => {
      capturedOpts = opts;
      capturedApi = origMount(container, opts);
      return capturedApi;
    };

    vm.runInNewContext(popupCode, ctx, { filename: 'popup/popup.js' });
    await new Promise((r) => setTimeout(r, 40));

    // 注入 PANEL_CSS 到 document.head
    assert.equal(doc.head.children.length, 1);
    assert.equal(doc.head.children[0].tagName, 'STYLE');
    assert.equal(doc.head.children[0].textContent, ctx.QLDock.PANEL_CSS);

    // 非 tab 模式不得在 document.body 设置 is-tab-page 或 data-theme
    assert.equal(doc.body.classList.contains('is-tab-page'), false);
    assert.equal(doc.body.getAttribute('data-theme'), null);
    assert.equal(capturedOpts.mode, 'popup');
    assert.equal(capturedOpts.initialView, 'list');
    assert.ok(app.querySelector('.ql-panel.is-popup'), '弹窗模式应挂载 .ql-panel.is-popup');

    // 设置变更时仅同步 #app 的 data-theme，不污染 document.body
    await ctx.QLDock.store.saveSettings({ theme: 'dark' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(app.getAttribute('data-theme'), 'dark');
    assert.equal(doc.body.getAttribute('data-theme'), null);

    // 空 theme 回退为 auto
    capturedOpts.onSettingsChange({});
    assert.equal(app.getAttribute('data-theme'), 'auto');
    assert.equal(doc.body.getAttribute('data-theme'), null);

    // 列表视图且搜索框为空时 handleEscape() 返回 false，Escape 不调用 preventDefault()
    const escUnhandled = { type: 'keydown', key: 'Escape' };
    doc.dispatchEvent(escUnhandled);
    assert.equal(Boolean(escUnhandled.defaultPrevented), false);

    // 切换到设置视图后 handleEscape() 返回 true，Escape 必须调用 preventDefault()
    const settingsBtn = app.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === '设置与备份');
    assert.ok(settingsBtn);
    settingsBtn.click();
    const escHandled = { type: 'keydown', key: 'Escape' };
    doc.dispatchEvent(escHandled);
    assert.equal(escHandled.defaultPrevented, true);

    capturedApi.destroy();
  }

  // 2. 独立标签页模式（?tab=1&view=settings）
  {
    const { mockChrome } = createMockChrome();
    const { doc, win } = createMiniDom();
    win.location.search = '?tab=1&view=settings';
    const app = doc.createElement('div');
    app.setAttribute('id', 'app');
    doc.body.appendChild(app);

    const ctx = createPanelVmContext(mockChrome, doc, win);
    const origMount = ctx.QLDock.mountPanel;
    let capturedOpts = null;
    let capturedApi = null;
    let bodyThemeBeforeMount = null;
    ctx.QLDock.mountPanel = (container, opts) => {
      bodyThemeBeforeMount = doc.body.getAttribute('data-theme');
      capturedOpts = opts;
      capturedApi = origMount(container, opts);
      return capturedApi;
    };

    vm.runInNewContext(popupCode, ctx, { filename: 'popup/popup.js' });
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(doc.head.children.length, 1);
    assert.equal(doc.head.children[0].tagName, 'STYLE');
    assert.equal(doc.head.children[0].textContent, ctx.QLDock.PANEL_CSS);
    assert.equal(doc.body.classList.contains('is-tab-page'), true);
    assert.equal(bodyThemeBeforeMount, 'auto');
    assert.equal(capturedOpts.mode, 'tab');
    assert.equal(capturedOpts.initialView, 'settings');
    assert.ok(app.querySelector('.ql-panel.is-tab'), '独立标签页模式应挂载 .ql-panel.is-tab');

    // 设置变更时同时同步 #app 与 document.body 的 data-theme
    await ctx.QLDock.store.saveSettings({ theme: 'dark' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(app.getAttribute('data-theme'), 'dark');
    assert.equal(doc.body.getAttribute('data-theme'), 'dark');

    // 初始在 settings 视图，第一次 Escape 由 handleEscape() 消费并 preventDefault()
    const firstEsc = { type: 'keydown', key: 'Escape' };
    doc.dispatchEvent(firstEsc);
    assert.equal(firstEsc.defaultPrevented, true);

    // 返回列表视图后，第二次 Escape 不再 preventDefault()
    const secondEsc = { type: 'keydown', key: 'Escape' };
    doc.dispatchEvent(secondEsc);
    assert.equal(Boolean(secondEsc.defaultPrevented), false);

    capturedApi.destroy();
  }
});

test('panel.js：.reg 文件与 JSON 备份导入的 5MB 体积上限拦截', async () => {
  const MAX_REG_FILE_BYTES = 5 * 1024 * 1024;
  const { mockChrome } = createMockChrome();
  const { doc, win } = createMiniDom();
  const ctx = createPanelVmContext(mockChrome, doc, win);

  let parseRegBufferCalls = 0;
  const origParseRegBuffer = ctx.QLDock.regParser.parseRegBuffer;
  ctx.QLDock.regParser.parseRegBuffer = (...args) => {
    parseRegBufferCalls += 1;
    return origParseRegBuffer(...args);
  };

  let importFromJsonCalls = 0;
  const origImportFromJson = ctx.QLDock.store.importFromJson;
  ctx.QLDock.store.importFromJson = (...args) => {
    importFromJsonCalls += 1;
    return origImportFromJson(...args);
  };

  // 1. regFileInput 选择超过 5MB 的 .reg 文件：显示超限 Toast，不调用 arrayBuffer() 与 parseRegBuffer()
  const listContainer = doc.createElement('div');
  const listApi = ctx.QLDock.mountPanel(listContainer, { mode: 'tab' });
  await new Promise((r) => setTimeout(r, 40));

  const regFileInput = listContainer
    .querySelectorAll('input')
    .find((el) => el.getAttribute('data-role') === 'reg-file-input');
  assert.ok(regFileInput, '应存在持久化 regFileInput');

  let regArrayBufferCalls = 0;
  const oversizedRegFile = {
    name: 'oversized.reg',
    size: MAX_REG_FILE_BYTES + 1,
    async arrayBuffer() {
      regArrayBufferCalls += 1;
      return new ArrayBuffer(0);
    }
  };

  regFileInput.value = 'oversized.reg';
  regFileInput.files = [oversizedRegFile];
  regFileInput.dispatchEvent({ type: 'change' });
  await new Promise((r) => setTimeout(r, 20));

  const listToast = listContainer.querySelector('.ql-toast');
  assert.equal(listToast.classList.contains('ql-hidden'), false);
  assert.equal(listToast.textContent, '文件超过 5MB，请仅导入包含自定义 URL 协议的 .reg 文件');
  assert.equal(regFileInput.value, '');
  assert.equal(regArrayBufferCalls, 0);
  assert.equal(parseRegBufferCalls, 0);
  listApi.destroy();

  // 2. 设置页 importInput 选择超过 5MB 的 JSON 备份文件：显示超限 Toast，不调用 file.text() 与 store.importFromJson()
  const settingsContainer = doc.createElement('div');
  const settingsApi = ctx.QLDock.mountPanel(settingsContainer, { mode: 'tab', initialView: 'settings' });
  await new Promise((r) => setTimeout(r, 40));

  const settingsPanel = settingsContainer.querySelector('.ql-panel');
  const importInput = settingsPanel.querySelectorAll('input').find((el) => el.type === 'file');
  assert.ok(importInput, '设置页应存在 JSON 导入文件选择器');

  let jsonTextCalls = 0;
  const oversizedJsonFile = {
    name: 'oversized-backup.json',
    size: MAX_REG_FILE_BYTES + 1,
    async text() {
      jsonTextCalls += 1;
      return '{}';
    }
  };

  importInput.value = 'oversized-backup.json';
  importInput.files = [oversizedJsonFile];
  importInput.dispatchEvent({ type: 'change' });
  await new Promise((r) => setTimeout(r, 20));

  const settingsToast = settingsContainer.querySelector('.ql-toast');
  assert.equal(settingsToast.classList.contains('ql-hidden'), false);
  assert.equal(settingsToast.textContent, '备份文件超过 5MB，无法导入');
  assert.equal(importInput.value, '');
  assert.equal(jsonTextCalls, 0);
  assert.equal(importFromJsonCalls, 0);
  settingsApi.destroy();
});

test('panel.js：卡片拖拽排序（bindDragSort）、同项/文件拖入保护、dragend 清理与搜索筛选禁用拖拽', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win } = createMiniDom();
  const ctx = createPanelVmContext(mockChrome, doc, win);

  await ctx.QLDock.store.addItemsBatch([
    { name: 'Alpha', url: 'https://alpha.example.com', iconType: 'auto' },
    { name: 'Beta', url: 'https://beta.example.com', iconType: 'auto' },
    { name: 'Gamma', url: 'https://gamma.example.com', iconType: 'auto' }
  ]);

  const reorderCalls = [];
  const origReorderItems = ctx.QLDock.store.reorderItems;
  ctx.QLDock.store.reorderItems = async (fromId, toId) => {
    reorderCalls.push([fromId, toId]);
    return origReorderItems(fromId, toId);
  };

  const container = doc.createElement('div');
  const api = ctx.QLDock.mountPanel(container, { mode: 'tab' });
  await new Promise((r) => setTimeout(r, 40));

  let cards = container.querySelectorAll('.ql-card');
  assert.equal(cards.length, 3);
  const id0 = cards[0].getAttribute('data-item-id');
  const id2 = cards[2].getAttribute('data-item-id');
  assert.ok(id0 && id2);
  for (const card of cards) {
    assert.equal(card.draggable, true);
  }

  // 1. dragstart 添加 is-dragging 并写入 dataTransfer
  const transferred = [];
  const startTransfer = {
    effectAllowed: '',
    setData(type, val) {
      transferred.push([type, val]);
    }
  };
  cards[0].dispatchEvent({ type: 'dragstart', dataTransfer: startTransfer });
  assert.equal(cards[0].classList.contains('is-dragging'), true);
  assert.equal(startTransfer.effectAllowed, 'move');
  assert.deepEqual(transferred, [['text/plain', id0]]);

  // 2. 边界：拖放至同一卡片或携带 Files 的拖拽事件必须被忽略
  const sameOver = { type: 'dragover', dataTransfer: { types: ['text/plain'], dropEffect: '' } };
  cards[0].dispatchEvent(sameOver);
  assert.equal(Boolean(sameOver.defaultPrevented), false);
  assert.equal(cards[0].classList.contains('is-drag-over'), false);

  const sameDrop = { type: 'drop', dataTransfer: { types: ['text/plain'] } };
  cards[0].dispatchEvent(sameDrop);
  assert.equal(Boolean(sameDrop.defaultPrevented), false);
  assert.equal(reorderCalls.length, 0);

  const fileOver = { type: 'dragover', dataTransfer: { types: ['Files'], dropEffect: '' } };
  cards[2].dispatchEvent(fileOver);
  assert.equal(Boolean(fileOver.defaultPrevented), false);
  assert.equal(cards[2].classList.contains('is-drag-over'), false);

  const fileDrop = { type: 'drop', dataTransfer: { types: ['Files'] } };
  cards[2].dispatchEvent(fileDrop);
  assert.equal(Boolean(fileDrop.defaultPrevented), false);
  assert.equal(reorderCalls.length, 0);

  // 3. 合法 dragover -> dragleave -> dragover -> drop 触发 store.reorderItems 并刷新 DOM 顺序
  const validOver = { type: 'dragover', dataTransfer: { types: ['text/plain'], dropEffect: '' } };
  cards[2].dispatchEvent(validOver);
  assert.equal(validOver.defaultPrevented, true);
  assert.equal(validOver.dataTransfer.dropEffect, 'move');
  assert.equal(cards[2].classList.contains('is-drag-over'), true);

  cards[2].dispatchEvent({ type: 'dragleave' });
  assert.equal(cards[2].classList.contains('is-drag-over'), false);

  cards[2].dispatchEvent({ type: 'dragover', dataTransfer: { types: ['text/plain'], dropEffect: '' } });
  assert.equal(cards[2].classList.contains('is-drag-over'), true);

  const validDrop = { type: 'drop', dataTransfer: { types: ['text/plain'] } };
  cards[2].dispatchEvent(validDrop);
  assert.equal(validDrop.defaultPrevented, true);
  assert.equal(validDrop.propagationStopped, true);
  assert.equal(cards[2].classList.contains('is-drag-over'), false);

  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(reorderCalls, [[id0, id2]]);

  cards = container.querySelectorAll('.ql-card');
  assert.deepEqual(
    cards.map((c) => c.querySelector('.ql-card-name').textContent),
    ['Beta', 'Gamma', 'Alpha']
  );

  // 4. dragend 清除源卡片的 is-dragging 与目标卡片遗留的 is-drag-over
  cards[0].dispatchEvent({ type: 'dragstart', dataTransfer: { effectAllowed: '', setData() {} } });
  cards[1].dispatchEvent({ type: 'dragover', dataTransfer: { types: ['text/plain'], dropEffect: '' } });
  assert.equal(cards[0].classList.contains('is-dragging'), true);
  assert.equal(cards[1].classList.contains('is-drag-over'), true);

  cards[0].dispatchEvent({ type: 'dragend' });
  assert.equal(cards[0].classList.contains('is-dragging'), false);
  assert.equal(cards[1].classList.contains('is-drag-over'), false);

  // 5. 搜索筛选生效时（即使匹配多项），canDragSort 为 false，卡片不再绑定拖拽监听
  const searchInput = container.querySelector('.ql-input');
  searchInput.value = 'a';
  searchInput.dispatchEvent({ type: 'input' });

  const filteredCards = container.querySelectorAll('.ql-card');
  assert.ok(filteredCards.length >= 2, '搜索 "a" 应至少匹配 2 个卡片以验证非单项禁用拖拽');
  for (const card of filteredCards) {
    assert.notEqual(card.draggable, true);
    assert.equal(card.getAttribute('data-item-id'), null);
  }
  filteredCards[0].dispatchEvent({ type: 'dragstart', dataTransfer: { effectAllowed: '', setData() {} } });
  assert.equal(filteredCards[0].classList.contains('is-dragging'), false);

  api.destroy();
});

test('panel.js：搜索框输入普通字符键时 keydown 不触发过滤，Enter 与方向/首尾键正常工作', async () => {
  const { mockChrome, createdTabs } = createMockChrome();
  const { doc, win } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  const bgCtx = {
    chrome: mockChrome,
    QLDock: ctx.QLDock,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error
  };
  bgCtx.globalThis = bgCtx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'), bgCtx);

  let nameReads = 0;
  function makeTrackedItem(id, name, url) {
    return {
      id,
      get name() {
        nameReads++;
        return name;
      },
      url,
      iconType: 'auto'
    };
  }

  const trackedItems = [
    makeTrackedItem('1', 'Visual Studio Code', 'https://code.visualstudio.com'),
    makeTrackedItem('2', 'Version Control', 'https://vcs.example.com'),
    makeTrackedItem('3', 'VLC Media Player', 'https://videolan.org'),
    makeTrackedItem('4', 'Vim Editor', 'https://vim.org'),
    makeTrackedItem('5', 'Obsidian', 'https://obsidian.md')
  ];

  ctx.QLDock.store.loadAll = async () => ({
    items: trackedItems,
    settings: Object.assign({}, ctx.QLDock.store.DEFAULT_SETTINGS, { layout: 'grid' }),
    faviconGranted: false
  });
  ctx.QLDock.store.onChange = () => () => {};

  const container = doc.createElement('div');
  const api = ctx.QLDock.mountPanel(container, { mode: 'popup' });
  await new Promise((r) => setTimeout(r, 40));

  const searchInput = container.querySelector('.ql-input');
  assert.ok(searchInput);

  // 先输入 "v" 触发过滤并渲染（4 个命中项在 3 列网格中占两行）
  searchInput.value = 'v';
  searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
  assert.equal(container.querySelectorAll('.ql-card').length, 4);

  // 在 keydown 阶段输入普通字符、修饰键、非空输入时的左右/首尾键不应触发过滤
  nameReads = 0;
  for (const key of ['s', 'c', 'Backspace', 'Shift', 'a', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
    let prevented = false;
    searchInput.dispatchEvent({
      type: 'keydown',
      key,
      target: searchInput,
      bubbles: true,
      preventDefault() {
        prevented = true;
      }
    });
    assert.equal(prevented, false, `non-navigation key ${key} should not call preventDefault`);
  }
  assert.equal(nameReads, 0, 'character/non-nav keydown must not invoke getFilteredItems()');

  // ArrowDown / ArrowUp / Enter 仍正常工作（3 列网格下 0 -> 3 -> 0）
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowDown', target: searchInput, bubbles: true });
  let cards = container.querySelectorAll('.ql-card');
  assert.equal(cards[3].classList.contains('is-active'), true);

  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowUp', target: searchInput, bubbles: true });
  cards = container.querySelectorAll('.ql-card');
  assert.equal(cards[0].classList.contains('is-active'), true);

  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', target: searchInput, bubbles: true });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(createdTabs.length, 1);
  assert.equal(createdTabs[0].url, 'https://vim.org');

  // 输入框清空后，网格模式下的 ArrowRight / ArrowLeft / End / Home 正常工作
  searchInput.value = '';
  searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
  assert.equal(container.querySelectorAll('.ql-card').length, 5);

  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight', target: searchInput, bubbles: true });
  assert.equal(container.querySelectorAll('.ql-card')[1].classList.contains('is-active'), true);

  searchInput.dispatchEvent({ type: 'keydown', key: 'End', target: searchInput, bubbles: true });
  assert.equal(container.querySelectorAll('.ql-card')[4].classList.contains('is-active'), true);

  searchInput.dispatchEvent({ type: 'keydown', key: 'Home', target: searchInput, bubbles: true });
  assert.equal(container.querySelectorAll('.ql-card')[0].classList.contains('is-active'), true);

  api.destroy();
});

test('panel.js：重复 ArrowDown / ArrowUp 复用 getFilteredItems 缓存，items 或 search 变化时失效重建', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  let nameReads = 0;
  function makeTrackedItem(id, name, url) {
    return {
      id,
      get name() {
        nameReads++;
        return name;
      },
      url,
      iconType: 'auto'
    };
  }

  const initialItems = [
    makeTrackedItem('1', 'Visual Studio Code', 'https://code.visualstudio.com'),
    makeTrackedItem('2', 'Version Control', 'https://vcs.example.com'),
    makeTrackedItem('3', 'VLC Media Player', 'https://videolan.org')
  ];

  let onChangeCb = null;
  ctx.QLDock.store.loadAll = async () => ({
    items: initialItems,
    settings: Object.assign({}, ctx.QLDock.store.DEFAULT_SETTINGS, { layout: 'list' }),
    faviconGranted: false
  });
  ctx.QLDock.store.onChange = (cb) => {
    onChangeCb = cb;
    return () => {
      onChangeCb = null;
    };
  };

  const container = doc.createElement('div');
  const api = ctx.QLDock.mountPanel(container, { mode: 'popup' });
  await new Promise((r) => setTimeout(r, 40));

  const searchInput = container.querySelector('.ql-input');
  assert.ok(searchInput);

  // 输入查询 "v"，填充缓存
  searchInput.value = 'v';
  searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
  assert.equal(container.querySelectorAll('.ql-row').length, 3);

  // 连续 10 次 ArrowDown / ArrowUp 应完全复用缓存，不再读取 item.name 重新评分
  nameReads = 0;
  for (let i = 0; i < 5; i++) {
    searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowDown', target: searchInput, bubbles: true });
  }
  assert.equal(container.querySelectorAll('.ql-row')[2].classList.contains('is-active'), true);
  for (let i = 0; i < 5; i++) {
    searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowUp', target: searchInput, bubbles: true });
  }
  assert.equal(container.querySelectorAll('.ql-row')[0].classList.contains('is-active'), true);
  assert.equal(nameReads, 0, 'repeated ArrowDown/ArrowUp must reuse memoized filtered items');

  // state.search 变化时应失效并重新过滤
  searchInput.value = 'vsc';
  searchInput.dispatchEvent({ type: 'input', target: searchInput, bubbles: true });
  assert.ok(nameReads > 0, 'changing search query must recompute filtered items');
  assert.equal(container.querySelectorAll('.ql-row').length, 2);

  // 再次按 ArrowDown 应继续复用新缓存
  nameReads = 0;
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowDown', target: searchInput, bubbles: true });
  assert.equal(container.querySelectorAll('.ql-row')[1].classList.contains('is-active'), true);
  assert.equal(nameReads, 0, 'navigation after query change must hit updated cache');

  // state.items 引用变化时应失效并重新过滤
  assert.equal(typeof onChangeCb, 'function');
  const nextItems = [
    ...initialItems,
    makeTrackedItem('4', 'VSCodium', 'https://vscodium.com')
  ];
  nameReads = 0;
  onChangeCb({ items: nextItems });
  assert.ok(nameReads > 0, 'updating state.items reference must invalidate filtered cache');
  assert.equal(container.querySelectorAll('.ql-row').length, 3);

  api.destroy();
});

test('panel.js：优化后的 scoreShortcutItem 与 filterAndRankItems 在各层级、URL、CJK、超长文本与未命中查询上与基线完全一致', () => {
  const panelMod = { exports: {} };
  const ctx = {
    module: panelMod,
    exports: panelMod.exports,
    Array,
    Object,
    Number,
    Math,
    RegExp,
    String
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/panel.js'), 'utf8'), ctx, { filename: 'shared/panel.js' });

  const { scoreShortcutItem, filterAndRankItems } = panelMod.exports;

  // 参考基线实现（未剪枝 DP + 总是评估 URL）
  const SEARCH_TIER_EXACT = 5000;
  const SEARCH_TIER_PREFIX = 4000;
  const SEARCH_TIER_BOUNDARY = 3000;
  const SEARCH_TIER_SUBSTRING = 2000;
  const SEARCH_TIER_SUBSEQUENCE = 1000;
  const SEARCH_URL_PENALTY = 500;
  const SEARCH_SEPARATOR_RE = /[\s\-_./\\:;,()[\]{}+&@#?=|~"'`!<>^*%$\u3000\u00b7\u2014\uff1a\uff08\uff09\u3010\u3011\u3001\uff0c\u3002]/;
  const isUpper = (ch) => ch >= 'A' && ch <= 'Z';
  const isLower = (ch) => ch >= 'a' && ch <= 'z';
  const isDigit = (ch) => ch >= '0' && ch <= '9';
  const isLetter = (ch) => isUpper(ch) || isLower(ch);
  const isSep = (ch) => !ch || SEARCH_SEPARATOR_RE.test(ch);

  function refBoundaries(text) {
    const len = text.length;
    const b = new Array(len);
    for (let i = 0; i < len; i++) {
      const ch = text[i];
      if (isSep(ch)) {
        b[i] = false;
      } else if (i === 0) {
        b[i] = true;
      } else {
        const prev = text[i - 1];
        const next = i + 1 < len ? text[i + 1] : '';
        b[i] =
          isSep(prev) ||
          (isLower(prev) && isUpper(ch)) ||
          (isUpper(prev) && isUpper(ch) && isLower(next)) ||
          (!isDigit(prev) && isDigit(ch)) ||
          (isDigit(prev) && isLetter(ch)) ||
          (prev.charCodeAt(0) > 127 && (isLetter(ch) || isDigit(ch)));
      }
    }
    return b;
  }

  function refFindBest(lowerText, compactQuery, boundaries, requireBoundary) {
    const m = compactQuery.length;
    const n = lowerText.length;
    if (m === 0 || m > n) return null;
    let prev = new Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      if (lowerText[i] === compactQuery[0] && (!requireBoundary || boundaries[i])) prev[i] = i;
    }
    for (let k = 1; k < m; k++) {
      const ch = compactQuery[k];
      const cur = new Array(n).fill(-1);
      let prefixBest = -1;
      for (let i = 0; i < n; i++) {
        if (lowerText[i] === ch) {
          if (requireBoundary) {
            let bestStart = i > 0 && prev[i - 1] !== -1 ? prev[i - 1] : -1;
            if (boundaries[i] && prefixBest !== -1 && prefixBest > bestStart) bestStart = prefixBest;
            cur[i] = bestStart;
          } else if (prefixBest !== -1) {
            cur[i] = prefixBest;
          }
        }
        if (prev[i] > prefixBest) prefixBest = prev[i];
      }
      prev = cur;
    }
    let bestSpan = Infinity;
    let bestStart = Infinity;
    for (let i = 0; i < n; i++) {
      if (prev[i] !== -1) {
        const span = i - prev[i] + 1;
        if (span < bestSpan || (span === bestSpan && prev[i] < bestStart)) {
          bestSpan = span;
          bestStart = prev[i];
        }
      }
    }
    return bestSpan === Infinity ? null : { start: bestStart, span: bestSpan };
  }

  function refWithin(qLen, span, start, targetLen) {
    return (qLen / Math.max(span, qLen)) * 200 + (1 / (1 + start * 0.25)) * 120 + (qLen / Math.max(targetLen, qLen)) * 80;
  }

  function refScoreField(rawText, normalizedQuery, compactQuery) {
    if (typeof rawText !== 'string') return 0;
    const trimmed = rawText.trim();
    if (!trimmed) return 0;
    const normalizedText = trimmed.replace(/\s+/g, ' ').toLowerCase();
    const targetLen = normalizedText.length;
    if (normalizedText === normalizedQuery) return SEARCH_TIER_EXACT + refWithin(normalizedQuery.length, targetLen, 0, targetLen);
    if (normalizedText.startsWith(normalizedQuery)) return SEARCH_TIER_PREFIX + refWithin(normalizedQuery.length, normalizedQuery.length, 0, targetLen);
    const lowerText = trimmed.toLowerCase();
    const boundaries = refBoundaries(trimmed);
    const bMatch = refFindBest(lowerText, compactQuery, boundaries, true);
    if (bMatch) return SEARCH_TIER_BOUNDARY + refWithin(compactQuery.length, bMatch.span, bMatch.start, trimmed.length);
    const subIdx = normalizedText.indexOf(normalizedQuery);
    if (subIdx !== -1) return SEARCH_TIER_SUBSTRING + refWithin(normalizedQuery.length, normalizedQuery.length, subIdx, targetLen);
    const sMatch = refFindBest(lowerText, compactQuery, boundaries, false);
    if (sMatch) return SEARCH_TIER_SUBSEQUENCE + refWithin(compactQuery.length, sMatch.span, sMatch.start, trimmed.length);
    return 0;
  }

  function refScoreItem(item, query) {
    if (!item || typeof query !== 'string') return 0;
    const trimmed = query.trim();
    if (!trimmed) return 0;
    const nq = trimmed.replace(/\s+/g, ' ').toLowerCase();
    const cq = trimmed.replace(/\s+/g, '').toLowerCase();
    if (!cq) return 0;
    const ns = refScoreField(item.name, nq, cq);
    const rus = refScoreField(item.url, nq, cq);
    const us = rus > 0 ? Math.max(1, rus - SEARCH_URL_PENALTY) : 0;
    return ns >= us ? ns : us;
  }

  function refFilterAndRank(items, query) {
    if (!Array.isArray(items)) return [];
    const trimmed = typeof query === 'string' ? query.trim() : '';
    if (!trimmed) return items;
    const nq = trimmed.replace(/\s+/g, ' ').toLowerCase();
    const cq = trimmed.replace(/\s+/g, '').toLowerCase();
    if (!cq) return items;
    const scored = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const score = refScoreItem(item, query);
      if (score > 0) scored.push({ item, score, index: i });
    }
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.map((e) => e.item);
  }

  const longName = `${'alpha-beta-gamma-'.repeat(20)}VisualStudioCode-2026`;
  const dataset = [
    { name: 'vsc', url: 'https://vsc' }, // exact name AND exact URL
    { name: 'VSCode', url: 'vscode://open' }, // prefix
    { name: 'Visual Studio Code', url: 'https://code.visualstudio.com' }, // boundary acronym
    { name: 'avscb', url: 'https://example.com/sub' }, // substring
    { name: 'Version control', url: 'https://vcs.example.com' }, // subsequence
    { name: 'My Editor', url: 'https://code.visualstudio.com/vsc' }, // URL-only match
    { name: 'api-gateway_v2', url: 'https://api.internal.local/v2' }, // punctuation + digits
    { name: 'GitHub', url: 'https://github.com' }, // camelCase
    { name: '微信', url: 'https://weixin.qq.com' }, // CJK exact
    { name: '微信网页版', url: 'https://wx.qq.com' }, // CJK prefix / subsequence
    { name: '企业微信', url: 'https://work.weixin.qq.com' }, // CJK substring
    { name: longName, url: `https://example.com/${'segment/'.repeat(40)}vsc` }, // > 256 chars to grow Int32Array buffers
    { name: 'Short', url: 'https://short.test' }, // short item after long item to test buffer reuse
    null,
    {},
    { name: '', url: '' },
    { name: null, url: 'https://github.com/org/repo' },
    { name: 'OnlyName', url: undefined }
  ];

  const testQueries = [
    'vsc',
    'vscode',
    'code',
    'gh',
    'agv2',
    'v s c',
    '微信',
    '微版',
    'abgvsc2026',
    'short',
    'repo',
    'zzzz_no_match_999',
    '',
    '   '
  ];

  for (const q of testQueries) {
    for (const item of dataset) {
      assert.equal(
        scoreShortcutItem(item, q),
        refScoreItem(item, q),
        `scoreShortcutItem mismatch for query=${JSON.stringify(q)} item=${JSON.stringify(item)}`
      );
    }
    const actual = Array.from(filterAndRankItems(dataset, q));
    const expected = refFilterAndRank(dataset, q);
    assert.deepEqual(actual, expected, `filterAndRankItems mismatch for query=${JSON.stringify(q)}`);
  }
});

test('panel.resolveCurrentPageCapture：校验 http/https、空标题回退域名、40 字符截断并拒绝受限协议', () => {
  const protocol = require(path.join(ROOT, 'shared/protocol.js'));
  const panelMod = require(path.join(ROOT, 'shared/panel.js'));

  const valid = panelMod.resolveCurrentPageCapture(
    { title: '  GitHub - QuickLaunch  ', url: 'https://github.com/symudo/quicklaunch-dock' },
    protocol
  );
  assert.equal(valid.capturable, true);
  assert.equal(valid.name, 'GitHub - QuickLaunch');
  assert.equal(valid.url, 'https://github.com/symudo/quicklaunch-dock');
  assert.equal(valid.host, 'github.com');

  const emptyTitle = panelMod.resolveCurrentPageCapture(
    { title: '   ', url: 'https://docs.example.com/guide' },
    protocol
  );
  assert.equal(emptyTitle.capturable, true);
  assert.equal(emptyTitle.name, 'docs.example.com');

  const longTitle = panelMod.resolveCurrentPageCapture(
    { title: 'A'.repeat(60), url: 'https://example.com/long' },
    protocol
  );
  assert.equal(longTitle.capturable, true);
  assert.equal(longTitle.name.length, 40);

  for (const badUrl of ['chrome://extensions', 'about:blank', 'javascript:alert(1)', 'vscode://file/tmp', '']) {
    const res = panelMod.resolveCurrentPageCapture({ title: 'Bad', url: badUrl }, protocol);
    assert.equal(res.capturable, false, '应拒绝非网页地址: ' + badUrl);
    assert.ok(res.reason.length > 0);
  }
});

test('当前页捕获：init() 非阻塞首帧渲染、顶栏不新增拥挤按钮、支持 SPA 实时保存与表单重复提示', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win } = createMiniDom();

  const ctx = {
    chrome: mockChrome,
    document: doc,
    window: win,
    URL,
    URLSearchParams,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    Set,
    Array,
    Object,
    Number,
    Math,
    Promise,
    Error,
    console
  };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.top = ctx;

  for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }

  // 1. 验证 init() 不会等待慢速 getCurrentPage()，首帧立即完成渲染
  let resolveSlowPage = null;
  const slowPagePromise = new Promise((resolve) => {
    resolveSlowPage = resolve;
  });
  let slowReady = false;
  const slowContainer = doc.createElement('div');
  const slowApi = ctx.QLDock.mountPanel(slowContainer, {
    mode: 'popup',
    getCurrentPage: () => slowPagePromise,
    onReady() {
      slowReady = true;
    }
  });
  const findByAction = (root, action) =>
    root.querySelectorAll('button').find((b) => b.getAttribute('data-action') === action) || null;

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(slowReady, true, 'init() 不应被挂起的 getCurrentPage() 阻塞首帧渲染');
  const slowCaptureBtn = findByAction(slowContainer, 'capture-current-page');
  assert.ok(slowCaptureBtn, '空态应展示保存当前页按钮');
  assert.equal(slowCaptureBtn.disabled, false);

  // 异步回填受限页面后自动禁用并设置提示文案
  resolveSlowPage({ title: 'Extensions', url: 'chrome://extensions' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(slowCaptureBtn.disabled, true);
  assert.match(slowCaptureBtn.title, /http\/https/);
  slowApi.destroy();

  // 2. 验证 336px 顶栏不添加捕获按钮，空态与列表底部栏使用线性图标，支持 SPA 路由切换实时保存与表单填入/重复提示
  let livePage = { title: 'Home Page', url: 'https://spa.example.com/home' };
  const dockContainer = doc.createElement('div');
  const dockApi = ctx.QLDock.mountPanel(dockContainer, {
    mode: 'dock',
    getCurrentPage: () => livePage
  });
  await new Promise((r) => setTimeout(r, 30));

  const header = dockContainer.querySelector('.ql-header');
  assert.equal(findByAction(header, 'capture-current-page'), null, '顶栏不应塞入保存当前页按钮');

  const emptyBox = dockContainer.querySelector('.ql-empty');
  const emptyCaptureBtn = findByAction(emptyBox, 'capture-current-page');
  assert.ok(emptyCaptureBtn, '空态应有保存当前页按钮');
  assert.ok(emptyCaptureBtn.querySelector('.ql-sym-icon'), '应使用 createSymbolicIcon 线性图标');

  // 点击空态保存当前页 -> 切换到列表视图并出现紧凑底部栏
  emptyCaptureBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  let saved = (await ctx.QLDock.store.loadAll()).items;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, 'Home Page');
  assert.equal(saved[0].url, 'https://spa.example.com/home');

  const footerBar = dockContainer.querySelector('.ql-list-footer');
  assert.ok(footerBar, '非空列表应渲染紧凑底部操作栏');
  const footerCaptureBtn = findByAction(footerBar, 'capture-current-page');
  assert.ok(footerCaptureBtn, '底部操作栏应包含保存当前页按钮');

  // 模拟 SPA 路由切换，点击底部保存当前页应实时捕获新路由
  livePage = { title: 'Dashboard - SPA', url: 'https://spa.example.com/dashboard' };
  footerCaptureBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  saved = (await ctx.QLDock.store.loadAll()).items;
  assert.equal(saved.length, 2);
  assert.equal(saved[1].name, 'Dashboard - SPA');
  assert.equal(saved[1].url, 'https://spa.example.com/dashboard');

  // 重复保存同一页面不新增条目
  footerCaptureBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  saved = (await ctx.QLDock.store.loadAll()).items;
  assert.equal(saved.length, 2);

  // 打开新增表单，点击「填入当前页」应自动填入并显示重复链接警告徽章
  const addBtn = dockContainer.querySelectorAll('.ql-icon-btn').find((b) => b.classList.contains('is-primary'));
  addBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  const fillBtn = findByAction(dockContainer, 'fill-current-page');
  assert.ok(fillBtn, '新增表单应包含填入当前页按钮');
  fillBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  const formEl = dockContainer.querySelector('.ql-form');
  const inputs = formEl.querySelectorAll('.ql-input');
  assert.equal(inputs[0].value, 'Dashboard - SPA');
  assert.equal(inputs[1].value, 'https://spa.example.com/dashboard');
  const dupBadge = dockContainer.querySelectorAll('.ql-badge-tag').find((b) => b.classList.contains('is-warn'));
  assert.ok(dupBadge, '已存在的 URL 应展示重复警告徽章');
  assert.equal(dupBadge.textContent, '已存在相同链接');

  dockApi.destroy();
});

test('panel.js：frecency 频率加成、时间衰减、跨层级上界约束与空查询保持手动顺序', () => {
  const panelMod = { exports: {} };
  const ctx = {
    module: panelMod,
    exports: panelMod.exports,
    Array,
    Object,
    Number,
    Math,
    RegExp,
    String
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/panel.js'), 'utf8'), ctx, { filename: 'shared/panel.js' });

  const { computeFrecencyBonus, scoreShortcutItem, filterAndRankItems } = panelMod.exports;
  assert.equal(typeof computeFrecencyBonus, 'function');
  assert.equal(ctx.QLDock.computeFrecencyBonus, computeFrecencyBonus);

  const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);
  const DAY_MS = 24 * 60 * 60 * 1000;
  const namesOf = (list) => Array.from(list, (x) => x.name);

  // 1. 同层级前缀匹配：高频/近期项排在未使用的靠前项之前（VLC vs VS Code）
  const prefixItems = [
    { id: 'vlc', name: 'VLC', url: 'vlc://' },
    { id: 'vscode', name: 'VS Code', url: 'vscode://' },
    { id: 'vim', name: 'Vim', url: 'vim://' }
  ];
  const usagePrefix = {
    vscode: { count: 3, lastUsedAt: new Date(NOW - 5 * 60 * 1000).toISOString() }
  };
  assert.deepEqual(namesOf(filterAndRankItems(prefixItems, 'v', usagePrefix, NOW)), ['VS Code', 'VLC', 'Vim']);

  // 同分同前缀项（Alpha / Amber / Atlas）：更高频项排在第一
  const tieItems = [
    { id: 'a1', name: 'Alpha', url: 'https://one.example.com' },
    { id: 'a2', name: 'Amber', url: 'https://two.example.com' },
    { id: 'a3', name: 'Atlas', url: 'https://three.example.com' }
  ];
  const tieUsage = {
    a3: { count: 5, lastUsedAt: new Date(NOW).toISOString() },
    a2: { count: 2, lastUsedAt: new Date(NOW).toISOString() }
  };
  assert.deepEqual(namesOf(filterAndRankItems(tieItems, 'a', tieUsage, NOW)), ['Atlas', 'Amber', 'Alpha']);

  // 2. 时间衰减：近期频繁使用的新项超越数月未用的旧高频项
  const decayUsage = {
    a1: { count: 120, lastUsedAt: new Date(NOW - 90 * DAY_MS).toISOString() },
    a3: { count: 2, lastUsedAt: new Date(NOW - 2 * 60 * 60 * 1000).toISOString() }
  };
  assert.ok(
    computeFrecencyBonus(decayUsage.a3, NOW) > computeFrecencyBonus(decayUsage.a1, NOW),
    '近期使用的项应获得高于 90 天前旧项的 frecency 加成'
  );
  assert.deepEqual(namesOf(filterAndRankItems(tieItems, 'a', decayUsage, NOW)), ['Atlas', 'Alpha', 'Amber']);

  // 3. 严格低于 1000 分层级间距：超高频弱模糊子序列绝不超越精确/前缀/词边界/连续子串匹配
  const tierItems = [
    { id: 'subseq', name: 'Version control', url: 'https://example.com/1' },
    { id: 'substr', name: 'avscb', url: 'https://example.com/2' },
    { id: 'boundary', name: 'Visual Studio Code', url: 'https://example.com/3' },
    { id: 'prefix', name: 'VSCode', url: 'https://example.com/4' },
    { id: 'exact', name: 'VSC', url: 'https://example.com/5' }
  ];
  const extremeUsage = {
    subseq: { count: 1000000, lastUsedAt: new Date(NOW).toISOString() },
    substr: { count: 1000000, lastUsedAt: new Date(NOW).toISOString() },
    boundary: { count: 1000000, lastUsedAt: new Date(NOW).toISOString() },
    prefix: { count: 1000000, lastUsedAt: new Date(NOW).toISOString() }
  };
  const maxBonus = computeFrecencyBonus(extremeUsage.subseq, NOW);
  assert.ok(maxBonus > 0 && maxBonus < 450, `frecency 加成应严格小于 450，实际为 ${maxBonus}`);
  assert.deepEqual(
    namesOf(filterAndRankItems(tierItems, 'vsc', extremeUsage, NOW)),
    ['VSC', 'VSCode', 'Visual Studio Code', 'avscb', 'Version control']
  );

  // 未匹配文本的项即使有极高使用次数也必须返回 0 分
  assert.equal(scoreShortcutItem(tierItems[0], 'zzzz', extremeUsage, NOW), 0);

  // 4. 空查询与纯空白查询即使存在 usage 数据也原样返回 items 引用与手动顺序
  assert.equal(filterAndRankItems(tieItems, '', tieUsage, NOW), tieItems);
  assert.equal(filterAndRankItems(tieItems, '   \t\n ', tieUsage, NOW), tieItems);

  // 5. 异常/畸形记录与未来时间戳安全处理
  assert.equal(computeFrecencyBonus(null, NOW), 0);
  assert.equal(computeFrecencyBonus({ count: 0, lastUsedAt: new Date(NOW).toISOString() }, NOW), 0);
  assert.equal(computeFrecencyBonus({ count: -3, lastUsedAt: new Date(NOW).toISOString() }, NOW), 0);
  assert.equal(computeFrecencyBonus({ count: 5, lastUsedAt: 'not-a-date' }, NOW), 0);
  const futureBonus = computeFrecencyBonus({ count: 10, lastUsedAt: new Date(NOW + 10 * DAY_MS).toISOString() }, NOW);
  const zeroElapsedBonus = computeFrecencyBonus({ count: 10, lastUsedAt: new Date(NOW).toISOString() }, NOW);
  assert.equal(futureBonus, zeroElapsedBonus);
});

test('store.js：独立 qldock_usage_v1 存储、并发串行写入、删除与导入清理、导出排除及 onChange 同步', async () => {
  const { mockChrome, storageData } = createMockChrome();
  const getCalls = [];
  const setCalls = [];
  const origGet = mockChrome.storage.local.get.bind(mockChrome.storage.local);
  const origSet = mockChrome.storage.local.set.bind(mockChrome.storage.local);
  mockChrome.storage.local.get = (keys, cb) => {
    getCalls.push(Array.isArray(keys) ? keys.slice() : [keys]);
    return origGet(keys, cb);
  };
  mockChrome.storage.local.set = (payload, cb) => {
    setCalls.push(Object.keys(payload));
    return origSet(payload, cb);
  };
  globalThis.chrome = mockChrome;

  const { added } = await store.addItemsBatch([
    { name: 'VS Code', url: 'vscode://', iconType: 'emoji', iconValue: '💻' },
    { name: 'VLC', url: 'vlc://', iconType: 'emoji', iconValue: '🎬' }
  ]);
  const [vscode, vlc] = added;

  const deltas = [];
  const unsub = store.onChange((delta) => deltas.push(delta));

  // 1. 并发 recordUsage 串行递增，且绝不改写 qldock_items_v1
  setCalls.length = 0;
  getCalls.length = 0;
  const t1 = '2027-01-10T08:00:00.000Z';
  const t2 = '2027-01-10T09:00:00.000Z';
  const t3 = '2027-01-10T10:00:00.000Z';
  await Promise.all([
    store.recordUsage(vscode.id, t1),
    store.recordUsage(vscode.id, t2),
    store.recordUsage(vlc.id, t3)
  ]);

  assert.equal(
    setCalls.every((keys) => keys.length === 1 && keys[0] === store.STORAGE_KEY_USAGE),
    true,
    'recordUsage 不应改写 qldock_items_v1'
  );
  const loadedUsage = await store.loadUsage();
  assert.deepEqual(loadedUsage, {
    [vscode.id]: { count: 2, lastUsedAt: t2 },
    [vlc.id]: { count: 1, lastUsedAt: t3 }
  });
  assert.equal(deltas.length, 3);
  assert.equal(Object.prototype.hasOwnProperty.call(deltas[2], 'usage'), true);
  assert.equal(Object.prototype.hasOwnProperty.call(deltas[2], 'items'), false);
  assert.deepEqual(deltas[2].usage, loadedUsage);

  // 2. buildExportPayload 不包含 transient usage 统计
  const allData = await store.loadAll();
  assert.deepEqual(allData.usage, loadedUsage);
  const exported = store.buildExportPayload(allData.items, allData.settings);
  assert.equal(Object.prototype.hasOwnProperty.call(exported, 'usage'), false);
  assert.equal(exported.items.every((it) => !Object.prototype.hasOwnProperty.call(it, 'count') && !Object.prototype.hasOwnProperty.call(it, 'lastUsedAt')), true);

  // 3. removeItem 仅清理被删除项的 usage，保留其他项
  await store.removeItem(vscode.id);
  assert.deepEqual(await store.loadUsage(), {
    [vlc.id]: { count: 1, lastUsedAt: t3 }
  });
  assert.deepEqual(storageData[store.STORAGE_KEY_USAGE], {
    [vlc.id]: { count: 1, lastUsedAt: t3 }
  });

  // 4. importFromJson 替换列表时清空旧 usage 统计
  await store.importFromJson(JSON.stringify(exported));
  assert.deepEqual(await store.loadUsage(), {});

  // 5. clearUsage 清空所有记录
  await store.recordUsage(vlc.id, t3);
  assert.equal((await store.loadUsage())[vlc.id].count, 1);
  await store.clearUsage();
  assert.deepEqual(await store.loadUsage(), {});

  unsub();
});

test('panel.js：直连与中转启动记录使用频率、跨视图同步、存储失败不阻断启动及设置页重置按钮', async () => {
  const { mockChrome, storageData, createdTabs } = createMockChrome();
  const { doc: dockDoc, win: dockWin } = createMiniDom();
  const { doc: popupDoc, win: popupWin } = createMiniDom();

  function createPanelCtx(doc, win) {
    const ctx = {
      chrome: mockChrome,
      document: doc,
      window: win,
      URL,
      URLSearchParams,
      encodeURIComponent,
      setTimeout,
      clearTimeout,
      Set,
      Array,
      Object,
      Number,
      Math,
      Promise,
      Error,
      console
    };
    ctx.globalThis = ctx;
    ctx.self = ctx;
    ctx.top = ctx;
    for (const rel of ['shared/protocol.js', 'shared/reg-parser.js', 'shared/store.js', 'shared/styles.js', 'shared/panel.js']) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
    }
    return ctx;
  }

  const dockCtx = createPanelCtx(dockDoc, dockWin);
  const popupCtx = createPanelCtx(popupDoc, popupWin);

  const bgCtx = {
    chrome: mockChrome,
    QLDock: dockCtx.QLDock,
    URL,
    URLSearchParams,
    encodeURIComponent,
    Set,
    Promise,
    Error
  };
  bgCtx.globalThis = bgCtx;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'), bgCtx);

  const { added } = await dockCtx.QLDock.store.addItemsBatch([
    { name: 'VLC', url: 'vlc://', iconType: 'auto' },
    { name: 'VS Code', url: 'vscode://', iconType: 'auto' },
    { name: 'Vercel', url: 'https://vercel.com', iconType: 'auto' }
  ]);
  const [vlc, vscode, vercel] = added;

  const dockContainer = dockDoc.createElement('div');
  const popupContainer = popupDoc.createElement('div');
  const dockApi = dockCtx.QLDock.mountPanel(dockContainer, { mode: 'dock' });
  const popupApi = popupCtx.QLDock.mountPanel(popupContainer, { mode: 'popup' });
  await new Promise((r) => setTimeout(r, 40));

  // 在 popup 中输入前缀 "v"，初始按静态覆盖度排：VLC (len 3) > Vercel (len 6) > VS Code (len 7)
  const popupSearch = popupContainer.querySelector('.ql-input');
  popupSearch.value = 'v';
  popupSearch.dispatchEvent({ type: 'input', target: popupSearch, bubbles: true });
  assert.deepEqual(
    popupContainer.querySelectorAll('.ql-card-name').map((n) => n.textContent),
    ['VLC', 'Vercel', 'VS Code']
  );

  // 1. 在 dock 中以原页直连模式点击启动 VS Code（custom protocol + direct mode）
  const dockLaunchBtns = dockContainer.querySelectorAll('.ql-card-launch');
  dockLaunchBtns[1].click();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(storageData.qldock_usage_v1[vscode.id].count, 1);
  assert.equal(typeof storageData.qldock_usage_v1[vscode.id].lastUsedAt, 'string');
  assert.equal(createdTabs.length, 0, 'dock 直连模式不应新开标签页');

  // 跨视图同步：popup 当前正在搜索 "v"，已自动刷新将 VS Code 排到第一
  assert.deepEqual(
    popupContainer.querySelectorAll('.ql-card-name').map((n) => n.textContent),
    ['VS Code', 'VLC', 'Vercel']
  );

  // 2. 在 popup 中启动网页链接 Vercel（openLink 模式）多次后超越 VS Code
  popupContainer.querySelectorAll('.ql-card-launch').find((b) => b.title.startsWith('Vercel')).click();
  await new Promise((r) => setTimeout(r, 30));
  popupContainer.querySelectorAll('.ql-card-launch').find((b) => b.title.startsWith('Vercel')).click();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(createdTabs.length, 2);
  assert.equal(storageData.qldock_usage_v1[vercel.id].count, 2);
  assert.deepEqual(
    popupContainer.querySelectorAll('.ql-card-name').map((n) => n.textContent),
    ['Vercel', 'VS Code', 'VLC']
  );

  // 3. 空搜索时保持手动顺序不变（VLC, VS Code, Vercel）
  popupSearch.value = '';
  popupSearch.dispatchEvent({ type: 'input', target: popupSearch, bubbles: true });
  assert.deepEqual(
    popupContainer.querySelectorAll('.ql-card-name').map((n) => n.textContent),
    ['VLC', 'VS Code', 'Vercel']
  );

  // 4. 写入 usage 发生 QUOTA_BYTES 错误时不阻断或报错快捷方式启动
  const origRecordUsage = popupCtx.QLDock.store.recordUsage;
  popupCtx.QLDock.store.recordUsage = () => Promise.reject(new Error('QUOTA_BYTES quota exceeded'));
  try {
    popupContainer.querySelectorAll('.ql-card-launch')[2].click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(createdTabs.length, 3, 'usage 存储失败不应阻断 openLink 启动');
    const toast = popupContainer.querySelector('.ql-toast');
    assert.ok(toast && toast.textContent.includes('正在打开 Vercel'), '启动成功提示不应被 usage 失败覆盖');
  } finally {
    popupCtx.QLDock.store.recordUsage = origRecordUsage;
  }

  // 5. 设置页点击「重置使用频率统计」清空本地统计、弹出提示并恢复静态排序
  const settingsContainer = popupDoc.createElement('div');
  const settingsApi = popupCtx.QLDock.mountPanel(settingsContainer, { mode: 'tab', initialView: 'settings' });
  await new Promise((r) => setTimeout(r, 40));

  const resetUsageBtn = settingsContainer.querySelectorAll('button').find((b) => b.textContent === '重置使用频率统计');
  assert.ok(resetUsageBtn, '设置页应渲染「重置使用频率统计」按钮');
  resetUsageBtn.click();
  await new Promise((r) => setTimeout(r, 40));

  assert.deepEqual(storageData.qldock_usage_v1, {});
  const settingsToast = settingsContainer.querySelector('.ql-toast');
  assert.ok(settingsToast && settingsToast.textContent.includes('已重置使用频率统计'));

  // 恢复默认静态排序：VLC > Vercel > VS Code
  popupSearch.value = 'v';
  popupSearch.dispatchEvent({ type: 'input', target: popupSearch, bubbles: true });
  assert.deepEqual(
    popupContainer.querySelectorAll('.ql-card-name').map((n) => n.textContent),
    ['VLC', 'Vercel', 'VS Code']
  );

  settingsApi.destroy();
  popupApi.destroy();
  dockApi.destroy();
});

