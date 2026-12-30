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
      {
        tab: { id: 202 },
        url: 'chrome-extension://mock-ext-id/launcher/launch.html?url=obsidian%3A%2F%2Fopen%3Fvault%3DWork'
      }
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

test('background.js 安全隔离：拦截未保存快捷方式的内容脚本请求与非中转页关闭请求', async () => {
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

function createMiniDom() {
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

test('content/dock.js 使用 closed Shadow DOM 且忽略非受信任事件', () => {
  const { document, window: win } = createMiniDom();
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
        isHostHidden: () => false,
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

  const host = document.getElementById('qldock-extension-host');
  assert.ok(host, '应挂载 qldock-extension-host');
  assert.equal(host._shadowMode, 'closed', 'Shadow DOM 必须使用 closed 模式');
  assert.equal(host.shadowRoot, null, 'host.shadowRoot 对网页脚本必须为 null');
  assert.ok(mountContainer, 'panel 应挂载在闭源 Shadow DOM 内部的 drawer 中');

  const wrap = host._attachedShadow.querySelector('.ql-dock-wrap');
  const handleHit = host._attachedShadow.querySelector('.ql-handle-hit');
  assert.equal(wrap.classList.contains('is-open'), false);

  // 非受信任的点击与拖拽事件不应展开抽屉或写入设置
  handleHit.dispatchEvent({ type: 'click', isTrusted: false });
  assert.equal(wrap.classList.contains('is-open'), false);

  handleHit.dispatchEvent({ type: 'mousedown', button: 0, clientY: 100, isTrusted: false });
  win.dispatchEvent({ type: 'mousemove', clientY: 250, isTrusted: false });
  win.dispatchEvent({ type: 'mouseup', isTrusted: false });
  assert.equal(savedSettingsCalls, 0);

  // 受信任的点击应正常展开抽屉，且外部受信任 mousedown 应正常收起
  handleHit.dispatchEvent({ type: 'click', isTrusted: true });
  assert.equal(wrap.classList.contains('is-open'), true);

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
  const { document, window: win, MiniNode } = createMiniDom();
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
  const card = container.querySelector('.ql-card');
  assert.ok(card);
  card.dispatchEvent({ type: 'click', isTrusted: false });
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
  card.dispatchEvent({ type: 'click', isTrusted: true });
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
