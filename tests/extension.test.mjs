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

function runLauncherEnv({ search, knownSchemes = {} }) {
  const { mockChrome, storageData } = createMockChrome();
  if (Object.keys(knownSchemes).length > 0) {
    storageData.qldock_known_schemes_v1 = { ...knownSchemes };
  }
  globalThis.chrome = mockChrome;

  const sentMessages = [];
  const origSendMessage = mockChrome.runtime.sendMessage.bind(mockChrome.runtime);
  mockChrome.runtime.sendMessage = (msg, cb) => {
    sentMessages.push({ ...msg });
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
  const windowObj = {
    location: { search, href: '' },
    chrome: mockChrome,
    QLDock: { protocol, store },
    close() {
      windowClosed = true;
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
    advanceTime,
    isWindowClosed: () => windowClosed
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

test('background.js 安全隔离：拦截未保存快捷方式的内容脚本请求与非中转页关闭请求', async () => {
  const { mockChrome, createdTabs, removedTabs, updatedTabs, setActiveTab } = createMockChrome();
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

  globalThis.chrome = mockChrome;

  // 保存两个合法快捷方式到 qldock_items_v1
  await store.addItem({ name: 'Obsidian', url: 'obsidian://open?vault=Work', iconType: 'auto' });
  await store.addItem({ name: 'GitHub', url: 'https://github.com', iconType: 'auto' });

  const contentScriptSender = {
    tab: { id: 101, url: 'https://untrusted.example/page' },
    url: 'https://untrusted.example/page'
  };

  // 1. 内容脚本请求未保存的自定义协议 -> 必须拒绝且不打开任何标签页
  const blockedCustom = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_LINK', name: 'Canary', url: 'canaryproto://ping' },
      resolve,
      contentScriptSender
    );
  });
  assert.equal(blockedCustom.ok, false);
  assert.equal(createdTabs.length, 0);

  // 2. 内容脚本请求未保存的网页链接 -> 必须拒绝
  const blockedWeb = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_LINK', name: 'Evil', url: 'https://evil.example/' },
      resolve,
      contentScriptSender
    );
  });
  assert.equal(blockedWeb.ok, false);
  assert.equal(createdTabs.length, 0);

  // 3. 内容脚本请求已保存的自定义协议与网页链接 -> 允许打开
  const allowedCustom = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_LINK', name: 'Obsidian', url: 'obsidian://open?vault=Work' },
      resolve,
      contentScriptSender
    );
  });
  assert.equal(allowedCustom.ok, true);
  assert.equal(allowedCustom.kind, 'custom');
  assert.equal(createdTabs.length, 1);

  const allowedWeb = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_LINK', name: 'GitHub', url: 'https://github.com' },
      resolve,
      contentScriptSender
    );
  });
  assert.equal(allowedWeb.ok, true);
  assert.equal(allowedWeb.kind, 'web');
  assert.equal(createdTabs.length, 2);

  // 4. Popup（无 sender.tab）请求仍正常工作
  const popupAllowed = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_OPEN_LINK', name: 'PopupLink', url: 'vscode://' },
      resolve,
      { url: 'chrome-extension://mock-ext-id/popup/popup.html' }
    );
  });
  assert.equal(popupAllowed.ok, true);
  assert.equal(createdTabs.length, 3);

  // 5. 非 launcher/launch.html 来源发送 QLDOCK_CLOSE_LAUNCHER -> 必须拒绝且不关闭/切换标签页
  const blockedCloseFromWeb = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 },
      resolve,
      contentScriptSender
    );
  });
  assert.equal(blockedCloseFromWeb.ok, false);
  assert.equal(removedTabs.length, 0);
  assert.equal(updatedTabs.length, 0);

  const blockedCloseFromPopup = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 },
      resolve,
      { tab: { id: 205 }, url: 'chrome-extension://mock-ext-id/popup/popup.html?tab=1' }
    );
  });
  assert.equal(blockedCloseFromPopup.ok, false);
  assert.equal(removedTabs.length, 0);

  // 6. 来自 launcher/launch.html 的 QLDOCK_CLOSE_LAUNCHER -> 允许关闭并切回 openerTabId
  setActiveTab({ id: 201, active: true, windowId: 1 });
  const allowedClose = await new Promise((resolve) => {
    mockChrome.runtime.sendMessage(
      { type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 101 },
      resolve,
      {
        tab: { id: 201 },
        url: 'chrome-extension://mock-ext-id/launcher/launch.html?url=obsidian%3A%2F%2Fopen%3Fvault%3DWork'
      }
    );
  });
  assert.equal(allowedClose.ok, true);
  assert.deepEqual(removedTabs, [201]);
  assert.equal(updatedTabs.length, 1);
  assert.equal(updatedTabs[0].tabId, 101);
});

function createSecurityMiniDom() {
  class MiniClassList {
    constructor(el) {
      this._el = el;
      this._set = new Set();
    }
    _syncFromString(str) {
      this._set = new Set(String(str || '').split(/\s+/).filter(Boolean));
    }
    add(...names) {
      for (const n of names) if (n) this._set.add(n);
      this._el._className = Array.from(this._set).join(' ');
    }
    remove(...names) {
      for (const n of names) this._set.delete(n);
      this._el._className = Array.from(this._set).join(' ');
    }
    toggle(name, force) {
      const next = force === undefined ? !this._set.has(name) : Boolean(force);
      if (next) this._set.add(name);
      else this._set.delete(name);
      this._el._className = Array.from(this._set).join(' ');
      return next;
    }
    contains(name) {
      return this._set.has(name);
    }
  }

  class MiniNode {
    constructor(tagName) {
      this.tagName = tagName ? tagName.toUpperCase() : '#FRAGMENT';
      this.children = [];
      this.parentNode = null;
      this.attributes = {};
      this.style = {};
      this.listeners = new Map();
      this._className = '';
      this.classList = new MiniClassList(this);
      this._textContent = '';
      this.value = '';
      this.checked = false;
      this.title = '';
      this.id = '';
      this.shadowRoot = null;
      this._attachedShadow = null;
      this._shadowMode = null;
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
      this.attributes[k] = String(v);
      if (k === 'id') this.id = String(v);
    }
    getAttribute(k) {
      return this.attributes[k] ?? null;
    }
    appendChild(child) {
      if (child.tagName === '#FRAGMENT') {
        const list = child.children.slice();
        for (const c of list) this.appendChild(c);
        child.children = [];
        return child;
      }
      if (child.parentNode) child.remove();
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
    addEventListener(type, fn, opts) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push({ fn, once: Boolean(opts && opts.once) });
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      this.listeners.set(type, list.filter((entry) => entry.fn !== fn));
    }
    dispatchEvent(event) {
      const ev = Object.assign(
        {
          target: this,
          currentTarget: this,
          defaultPrevented: false,
          preventDefault() {
            this.defaultPrevented = true;
          },
          stopPropagation() {
            this._stopped = true;
          },
          composedPath() {
            return [this];
          }
        },
        event
      );
      const list = (this.listeners.get(ev.type) || []).slice();
      for (const entry of list) {
        if (entry.once) this.removeEventListener(ev.type, entry.fn);
        entry.fn(ev);
      }
      return !ev.defaultPrevented;
    }
    click() {
      return this.dispatchEvent({ type: 'click', isTrusted: false });
    }
    focus() {}
    blur() {}
    attachShadow(opts) {
      const root = new MiniNode('#SHADOW-ROOT');
      this._attachedShadow = root;
      this._shadowMode = opts && opts.mode;
      this.shadowRoot = this._shadowMode === 'open' ? root : null;
      return root;
    }
    querySelectorAll(selector) {
      const results = [];
      const matches = (node) => {
        if (selector.startsWith('.')) return node.classList.contains(selector.slice(1));
        return node.tagName.toLowerCase() === selector.toLowerCase();
      };
      const walk = (node) => {
        for (const c of node.children) {
          if (matches(c)) results.push(c);
          walk(c);
        }
      };
      walk(this);
      return results;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  const documentElement = new MiniNode('html');
  const body = new MiniNode('body');
  documentElement.appendChild(body);
  const docListeners = new Map();
  const winListeners = new Map();

  const document = {
    documentElement,
    body,
    fullscreenElement: null,
    createElement(tag) {
      return new MiniNode(tag);
    },
    createDocumentFragment() {
      return new MiniNode('#FRAGMENT');
    },
    getElementById(id) {
      const stack = [documentElement];
      while (stack.length) {
        const n = stack.pop();
        if (n.id === id) return n;
        for (const c of n.children) stack.push(c);
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      docListeners.set(type, list.filter((f) => f !== fn));
    },
    dispatchEvent(event) {
      for (const fn of (docListeners.get(event.type) || []).slice()) fn(event);
    }
  };

  const windowObj = {
    innerHeight: 800,
    location: { hostname: 'untrusted.example' },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      winListeners.set(type, list.filter((f) => f !== fn));
    },
    dispatchEvent(event) {
      for (const fn of (winListeners.get(event.type) || []).slice()) fn(event);
    }
  };
  windowObj.top = windowObj;
  windowObj.self = windowObj;
  windowObj.window = windowObj;

  return { document, window: windowObj, MiniNode };
}

test('content/dock.js 使用 closed Shadow DOM 且忽略非受信任事件', async () => {
  const { document, window: win } = createSecurityMiniDom();
  let mountContainer = null;
  let savedSettingsCalls = 0;

  const sandbox = {
    document,
    window: win,
    top: win,
    self: win,
    setTimeout,
    clearTimeout,
    QLDock: {
      PANEL_CSS: '.ql-panel {}',
      store: {
        DEFAULT_SETTINGS: store.DEFAULT_SETTINGS,
        isHostHidden: () => false,
        loadSettings: async () => Object.assign({}, store.DEFAULT_SETTINGS),
        onSettingsChange: () => () => {},
        saveSettings: async () => {
          savedSettingsCalls += 1;
          return {};
        }
      },
      mountPanel(container) {
        mountContainer = container;
        return { handleEscape: () => false };
      }
    }
  };
  sandbox.globalThis = sandbox;

  const dockCode = fs.readFileSync(path.join(ROOT, 'content/dock.js'), 'utf8');
  vm.runInNewContext(dockCode, sandbox);
  await new Promise((r) => setTimeout(r, 0));

  const host = document.getElementById('qldock-extension-host');
  assert.ok(host, '应挂载 qldock-extension-host');
  assert.equal(host._shadowMode, 'closed', 'Shadow DOM 必须使用 closed 模式');
  assert.equal(host.shadowRoot, null, 'host.shadowRoot 对网页脚本必须为 null');
  assert.equal(mountContainer, null, '首次展开前不应提前挂载 panel');

  const wrap = host._attachedShadow.querySelector('.ql-dock-wrap');
  const handleHit = host._attachedShadow.querySelector('.ql-handle-hit');
  assert.equal(wrap.classList.contains('is-open'), false);

  // 非受信任的点击、键盘调位与拖拽事件不应展开抽屉、挂载 panel 或写入设置
  handleHit.dispatchEvent({ type: 'click', isTrusted: false });
  assert.equal(wrap.classList.contains('is-open'), false);
  assert.equal(mountContainer, null);

  handleHit.dispatchEvent({ type: 'keydown', key: 'ArrowUp', isTrusted: false });
  handleHit.dispatchEvent({ type: 'mousedown', button: 0, clientY: 100, isTrusted: false });
  win.dispatchEvent({ type: 'mousemove', clientY: 250, isTrusted: false });
  win.dispatchEvent({ type: 'mouseup', isTrusted: false });
  assert.equal(savedSettingsCalls, 0);

  // 受信任的点击应正常展开抽屉并挂载 panel，且外部受信任 mousedown 应正常收起
  handleHit.dispatchEvent({ type: 'click', isTrusted: true });
  assert.equal(wrap.classList.contains('is-open'), true);
  assert.ok(mountContainer, 'panel 应挂载在闭源 Shadow DOM 内部的 drawer 中');

  document.dispatchEvent({
    type: 'mousedown',
    isTrusted: false,
    composedPath: () => [document.body]
  });
  assert.equal(wrap.classList.contains('is-open'), true, '非受信任 mousedown 不应收起抽屉');

  document.dispatchEvent({
    type: 'mousedown',
    isTrusted: true,
    composedPath: () => [document.body]
  });
  assert.equal(wrap.classList.contains('is-open'), false, '受信任外部 mousedown 应收起抽屉');
});

test('shared/panel.js 拒绝合成事件（isTrusted: false）触发存储写入与协议拉起，且保留受信任交互', async () => {
  const { document, window: win, MiniNode } = createSecurityMiniDom();
  let openLinkCalls = 0;
  let addItemCalls = 0;
  let saveSettingsCalls = 0;
  let lastOpenedItem = null;

  const currentItems = [
    { id: 'ql_1', name: 'Obsidian', url: 'obsidian://open?vault=Work', iconType: 'auto', iconValue: '' }
  ];
  let currentSettings = Object.assign({}, store.DEFAULT_SETTINGS, { launchMode: 'relay' });

  const mockStore = {
    DEFAULT_SETTINGS: store.DEFAULT_SETTINGS,
    isHostHidden: store.isHostHidden,
    async loadAll() {
      return { items: currentItems.slice(), settings: Object.assign({}, currentSettings) };
    },
    async saveSettings(partial) {
      saveSettingsCalls += 1;
      currentSettings = Object.assign({}, currentSettings, partial);
      return Object.assign({}, currentSettings);
    },
    async addItem(payload) {
      addItemCalls += 1;
      const item = Object.assign({ id: 'ql_new_' + addItemCalls }, payload);
      currentItems.push(item);
      return { item, items: currentItems.slice() };
    },
    async openLink(item) {
      openLinkCalls += 1;
      lastOpenedItem = item;
      return { ok: true, kind: 'custom' };
    },
    onChange() {
      return () => {};
    }
  };

  const sandbox = {
    document,
    window: win,
    setTimeout,
    clearTimeout,
    QLDock: {
      protocol,
      regParser,
      store: mockStore
    }
  };
  sandbox.globalThis = sandbox;

  const panelCode = fs.readFileSync(path.join(ROOT, 'shared/panel.js'), 'utf8');
  vm.runInNewContext(panelCode, sandbox);

  const container = new MiniNode('div');
  sandbox.QLDock.mountPanel(container, { mode: 'dock', currentHostname: 'untrusted.example' });
  await new Promise((r) => setTimeout(r, 0));

  // 1. 合成事件点击快捷方式卡片不应触发 handleLaunch / openLink
  const cardLaunchBtn = container.querySelector('.ql-card-launch');
  assert.ok(cardLaunchBtn);
  cardLaunchBtn.dispatchEvent({ type: 'click', isTrusted: false });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(openLinkCalls, 0);

  // 2. 合成事件点击头部“设置”和“新增”按钮不应切换视图或写设置
  const headerBtns = container.querySelectorAll('.ql-icon-btn');
  for (const btn of headerBtns) {
    btn.dispatchEvent({ type: 'click', isTrusted: false });
  }
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(saveSettingsCalls, 0);
  assert.equal(container.querySelector('.ql-form'), null);

  // 3. 合成事件在搜索框按 Enter 不应拉起快捷方式
  const searchInput = container.querySelector('.ql-input');
  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', isTrusted: false });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(openLinkCalls, 0);

  // 4. 受信任点击卡片应正常拉起
  cardLaunchBtn.dispatchEvent({ type: 'click', isTrusted: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(openLinkCalls, 1);
  assert.equal(lastOpenedItem.url, 'obsidian://open?vault=Work');

  // 5. 受信任打开新增表单后，合成 input/submit 事件不应写入存储
  const addBtn = container.querySelectorAll('.ql-icon-btn').find((b) => b.title === '新增快捷方式');
  addBtn.dispatchEvent({ type: 'click', isTrusted: true });
  const form = container.querySelector('.ql-form');
  assert.ok(form);
  const inputs = form.querySelectorAll('.ql-input');
  inputs[0].value = 'CanaryItem';
  inputs[0].dispatchEvent({ type: 'input', target: inputs[0], isTrusted: false });
  inputs[1].value = 'canaryproto://ping';
  inputs[1].dispatchEvent({ type: 'input', target: inputs[1], isTrusted: false });
  form.dispatchEvent({ type: 'submit', isTrusted: false });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(addItemCalls, 0);

  // 6. 受信任输入与提交应正常写入存储
  inputs[0].dispatchEvent({ type: 'input', target: inputs[0], isTrusted: true });
  inputs[1].dispatchEvent({ type: 'input', target: inputs[1], isTrusted: true });
  form.dispatchEvent({ type: 'submit', isTrusted: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(addItemCalls, 1);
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

    // 4. updateItem / moveItem / reorderItems / removeItem 均仅读取 qldock_items_v1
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
    assert.deepEqual(getCalls, [[store.STORAGE_KEY_ITEMS]]);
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

function createDockTestHarness({ hostname = 'example.com', initialStorage = {}, deferInitialGet = false, mountPanelSpy = null } = {}) {
  const storageData = structuredClone(initialStorage);
  const storageReads = [];
  const changeListeners = [];
  const pendingGets = [];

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
      this.style = { cssText: '', display: '', top: '', bottom: '' };
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this._textContent = '';
      this.shadowRoot = null;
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
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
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
      const arr = this.listeners.get(ev.type) || [];
      for (const fn of arr.slice()) fn(ev);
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
    dispatchEvent(event) {
      event.target = event.target || this;
      event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
      event.stopPropagation = event.stopPropagation || (() => { event.propagationStopped = true; });
      const list = this.listeners.get(event.type) || [];
      for (const fn of [...list]) fn(event);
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

  const doc = {
    documentElement: rootEl,
    body: rootEl,
    fullscreenElement: null,
    createElement: (tag) => new MiniElement(tag),
    createDocumentFragment: () => new MiniElement('#fragment'),
    getElementById: (id) => rootEl.children.find((c) => c.id === id) || null,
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
    location: { hostname: 'example.com' },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
  };

  return {
    doc,
    win,
    MiniElement,
    getActiveElement: () => activeElement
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
