import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.cwd());

const protocol = require(path.join(ROOT, 'shared/protocol.js'));
const store = require(path.join(ROOT, 'shared/store.js'));

function createMockChrome() {
  const storageData = {};
  const changeListeners = [];
  const messageListeners = [];
  const sentMessages = [];

  const mockChrome = {
    runtime: {
      lastError: null,
      getURL(rel) {
        return 'chrome-extension://mock-ext-id/' + rel.replace(/^\/+/, '');
      },
      sendMessage(msg, cb) {
        sentMessages.push({ ...msg });
        let responded = false;
        let asyncPending = false;
        const sendResponse = (resp) => {
          responded = true;
          if (cb) cb(resp);
        };
        for (const fn of messageListeners) {
          if (fn(msg, { tab: { id: 100 } }, sendResponse) === true) {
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

  return { mockChrome, storageData, sentMessages };
}

function createFocusAwareDom() {
  class MiniClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _syncFromClassName(cls) {
      this.set = new Set(String(cls || '').split(/\s+/).filter(Boolean));
    }
    _syncToClassName() {
      this.el._className = Array.from(this.set).join(' ');
    }
    add(...names) {
      for (const n of names) if (n) this.set.add(n);
      this._syncToClassName();
    }
    remove(...names) {
      for (const n of names) this.set.delete(n);
      this._syncToClassName();
    }
    toggle(name, force) {
      const next = force === undefined ? !this.set.has(name) : Boolean(force);
      if (next) this.set.add(name);
      else this.set.delete(name);
      this._syncToClassName();
      return next;
    }
    contains(name) {
      return this.set.has(name);
    }
  }

  class MiniElement {
    constructor(tagName, ownerDoc) {
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.ownerDocument = ownerDoc;
      this._className = '';
      this.classList = new MiniClassList(this);
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.value = '';
      this.type = '';
      this.id = '';
      this.disabled = false;
      this.shadowRoot = null;
      this.activeElement = null;
      this._isShadowRoot = tagName === '#shadow-root';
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
      // Clearing children detaches them; clear activeElement if it was inside
      const root = this.getRootNode();
      if (root && root.activeElement && this.contains(root.activeElement) && root.activeElement !== this) {
        root.activeElement = null;
      }
      for (const c of this.children) c.parentNode = null;
      this.children = [];
    }
    getRootNode() {
      let cur = this;
      while (cur.parentNode) {
        cur = cur.parentNode;
      }
      if (cur._isShadowRoot) return cur;
      return this.ownerDocument;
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
      if (k === 'id' && this.id) return this.id;
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === 'id') this.id = '';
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
    focus() {
      const root = this.getRootNode();
      if (root._isShadowRoot) {
        root.activeElement = this;
        this.ownerDocument.activeElement = root.host || null;
      } else {
        this.ownerDocument.activeElement = this;
      }
      this.dispatchEvent({ type: 'focus', bubbles: false });
      this.dispatchEvent({ type: 'focusin', bubbles: true });
    }
    blur() {
      const root = this.getRootNode();
      if (root.activeElement === this) root.activeElement = null;
      this.dispatchEvent({ type: 'blur', bubbles: false });
    }
    click() {
      this.dispatchEvent({ type: 'click', bubbles: true });
    }
    scrollIntoView() {}
    contains(node) {
      if (!node) return false;
      if (node === this) return true;
      return this.children.some((c) => c.contains(node));
    }
    attachShadow() {
      const sr = new MiniElement('#shadow-root', this.ownerDocument);
      sr.host = this;
      this.shadowRoot = sr;
      return sr;
    }
    _matches(sel) {
      return sel.split(',').some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s.startsWith('.')) {
          const classes = s.split('.').filter(Boolean);
          return classes.every((c) => this.classList.contains(c));
        }
        if (s.startsWith('[') && s.endsWith(']')) {
          const inner = s.slice(1, -1);
          const eqIdx = inner.indexOf('=');
          if (eqIdx === -1) return this.getAttribute(inner) !== null;
          const attr = inner.slice(0, eqIdx).trim();
          const val = inner.slice(eqIdx + 1).trim().replace(/^"|"$/g, '');
          return this.getAttribute(attr) === val;
        }
        if (s.startsWith('button')) return this.tagName === 'BUTTON' && !this.disabled;
        if (s.startsWith('input')) return this.tagName === 'INPUT' && !this.classList.contains('ql-hidden');
        return this.tagName === s.toUpperCase();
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

  const doc = {
    activeElement: null,
    createElement(tag) {
      return new MiniElement(tag, doc);
    },
    createDocumentFragment() {
      return new MiniElement('#fragment', doc);
    },
    getElementById(id) {
      const walk = (n) => {
        if (n.id === id) return n;
        for (const c of n.children) {
          const found = walk(c);
          if (found) return found;
        }
        return null;
      };
      return walk(doc.body);
    }
  };
  doc.body = new MiniElement('body', doc);

  const win = {
    addEventListener() {},
    removeEventListener() {}
  };

  return { doc, win };
}

function loadPanelContext(mockChrome, doc, win) {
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

test('panel.js：render() 在 Shadow DOM 与 Popup 模式下保留焦点并收敛 focusPrimary() 回退时机', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win } = createFocusAwareDom();
  const ctx = loadPanelContext(mockChrome, doc, win);

  await ctx.QLDock.store.addItemsBatch([
    { name: 'VS Code', url: 'vscode://', iconType: 'auto' },
    { name: 'Obsidian', url: 'obsidian://', iconType: 'auto' }
  ]);

  // 1. Shadow DOM (dock mode)
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const shadow = host.attachShadow();
  const dockContainer = doc.createElement('div');
  shadow.appendChild(dockContainer);

  const dockApi = ctx.QLDock.mountPanel(dockContainer, {
    mode: 'dock',
    currentHostname: 'example.com'
  });
  await new Promise((r) => setTimeout(r, 40));

  // 聚焦并点击 header-layout 按钮 -> render() 后焦点仍保留在新 header-layout 按钮上
  const layoutBtn = dockContainer.querySelector('[data-focus-key="header-layout"]');
  assert.ok(layoutBtn);
  layoutBtn.focus();
  assert.equal(shadow.activeElement, layoutBtn);
  layoutBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  const layoutBtnAfter = dockContainer.querySelector('[data-focus-key="header-layout"]');
  assert.ok(layoutBtnAfter && layoutBtnAfter !== layoutBtn);
  assert.equal(shadow.activeElement, layoutBtnAfter);

  // 聚焦并点击 header-pin 按钮 -> render() 后焦点保留在 header-pin 上
  const pinBtn = dockContainer.querySelector('[data-focus-key="header-pin"]');
  assert.ok(pinBtn);
  pinBtn.focus();
  pinBtn.click();
  assert.equal(shadow.activeElement.getAttribute('data-focus-key'), 'header-pin');

  // 聚焦并点击 header-add -> 切换到表单视图时不应由 restoreFocusTarget() 抢占焦点，交由表单初始化聚焦 nameInput
  const addBtn = dockContainer.querySelector('[data-focus-key="header-add"]');
  addBtn.focus();
  addBtn.click();
  assert.equal(shadow.activeElement, null, '视图切换到表单时不应同步回退到 focusPrimary()');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(shadow.activeElement && shadow.activeElement.tagName, 'INPUT', '表单初始化应正常聚焦名称输入框');
  dockContainer.querySelector('[data-focus-key="header-back"]').click();

  // 聚焦并点击 header-settings -> 切换视图后原按钮移除，不无条件回退到 focusPrimary()
  const settingsBtn = dockContainer.querySelector('[data-focus-key="header-settings"]');
  settingsBtn.focus();
  settingsBtn.click();
  assert.equal(shadow.activeElement, null, '切换到设置视图时不应无条件回退到 header-back');

  // 在设置页点击头部主题切换按钮 -> render() 后焦点保留在 header-theme 上
  const themeToggleBtn = dockContainer.querySelector('[data-focus-key="header-theme"]');
  assert.ok(themeToggleBtn);
  themeToggleBtn.focus();
  themeToggleBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(shadow.activeElement.getAttribute('data-focus-key'), 'header-theme');

  // 在设置页点击 .ql-seg 与 .ql-switch 按钮 -> render() 后焦点保留在同一个控件上
  const leftSideBtn = dockContainer.querySelector('[data-focus-key="seg-side-left"]');
  assert.ok(leftSideBtn);
  leftSideBtn.focus();
  leftSideBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(shadow.activeElement.getAttribute('data-focus-key'), 'seg-side-left');

  const hoverSwitch = dockContainer.querySelector('[data-focus-key="switch-hoverOpen"]');
  assert.ok(hoverSwitch);
  hoverSwitch.focus();
  hoverSwitch.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(shadow.activeElement.getAttribute('data-focus-key'), 'switch-hoverOpen');

  const darkThemeBtn = dockContainer.querySelector('[data-focus-key="seg-theme-dark"]');
  assert.ok(darkThemeBtn);
  darkThemeBtn.focus();
  darkThemeBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(shadow.activeElement.getAttribute('data-focus-key'), 'seg-theme-dark');

  // 点击站点隐藏按钮 -> render() 后焦点保留在 site-toggle-current 上
  const toggleSiteBtn = dockContainer.querySelector('[data-focus-key="site-toggle-current"]');
  assert.ok(toggleSiteBtn);
  toggleSiteBtn.focus();
  toggleSiteBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(shadow.activeElement.getAttribute('data-focus-key'), 'site-toggle-current');

  // 点击移除最后一个已隐藏域名按钮 -> 该按钮被移除后不应意外跳回 header-back
  const rmBtn = dockContainer.querySelector('[data-focus-key="site-remove-example.com"]');
  assert.ok(rmBtn);
  rmBtn.focus();
  rmBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(shadow.activeElement, null, '移除最后一个黑名单域名时不应抢夺焦点到 header-back');

  dockApi.destroy();

  // 2. Popup mode (document root)
  const popupContainer = doc.createElement('div');
  doc.body.appendChild(popupContainer);
  const popupApi = ctx.QLDock.mountPanel(popupContainer, { mode: 'popup', initialView: 'settings' });
  await new Promise((r) => setTimeout(r, 40));

  const relayBtn = popupContainer.querySelector('[data-focus-key="seg-launchMode-relay"]');
  assert.ok(relayBtn);
  relayBtn.focus();
  assert.equal(doc.activeElement, relayBtn);
  relayBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(doc.activeElement.getAttribute('data-focus-key'), 'seg-launchMode-relay');

  // 面板外聚焦时触发后台 settings 渲染不应抢占焦点
  const outsideBtn = doc.createElement('button');
  doc.body.appendChild(outsideBtn);
  outsideBtn.focus();
  assert.equal(doc.activeElement, outsideBtn);
  await ctx.QLDock.store.saveSettings({ theme: 'light' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(doc.activeElement, outsideBtn);

  popupApi.destroy();
});

test('panel.js：搜索框 Combobox / Listbox / Option ARIA 语义与多实例唯一 ID', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win } = createFocusAwareDom();
  const ctx = loadPanelContext(mockChrome, doc, win);

  await ctx.QLDock.store.addItemsBatch([
    { name: 'VS Code', url: 'vscode://', iconType: 'auto' },
    { name: 'Obsidian', url: 'obsidian://', iconType: 'auto' },
    { name: 'Steam', url: 'steam://', iconType: 'auto' },
    { name: 'GitHub', url: 'https://github.com', iconType: 'auto' }
  ]);

  const c1 = doc.createElement('div');
  const c2 = doc.createElement('div');
  doc.body.appendChild(c1);
  doc.body.appendChild(c2);

  const api1 = ctx.QLDock.mountPanel(c1, { mode: 'dock' });
  const api2 = ctx.QLDock.mountPanel(c2, { mode: 'popup' });
  await new Promise((r) => setTimeout(r, 40));

  const input1 = c1.querySelector('.ql-input');
  const input2 = c2.querySelector('.ql-input');
  const listbox1 = c1.querySelector('[role="listbox"]');
  const listbox2 = c2.querySelector('[role="listbox"]');

  assert.equal(input1.getAttribute('role'), 'combobox');
  assert.equal(input1.getAttribute('aria-autocomplete'), 'list');
  assert.equal(input1.getAttribute('aria-expanded'), 'true');
  assert.equal(input1.getAttribute('aria-controls'), listbox1.id);
  assert.notEqual(listbox1.id, listbox2.id, '多实例面板必须使用唯一 listbox ID');

  const options1 = c1.querySelectorAll('[role="option"]');
  const options2 = c2.querySelectorAll('[role="option"]');
  assert.equal(options1.length, 4);
  assert.notEqual(options1[0].id, options2[0].id, '多实例面板必须使用唯一 option ID');
  assert.equal(input1.getAttribute('aria-activedescendant'), options1[0].id);
  assert.equal(options1[0].getAttribute('aria-selected'), 'true');
  assert.equal(options1[1].getAttribute('aria-selected'), 'false');

  // ArrowRight -> option 1
  input1.dispatchEvent({ type: 'keydown', key: 'ArrowRight', bubbles: true });
  assert.equal(input1.getAttribute('aria-activedescendant'), options1[1].id);
  assert.equal(options1[1].getAttribute('aria-selected'), 'true');
  assert.equal(options1[0].getAttribute('aria-selected'), 'false');

  // ArrowLeft -> option 0
  input1.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', bubbles: true });
  assert.equal(input1.getAttribute('aria-activedescendant'), options1[0].id);

  // End -> option 3
  input1.dispatchEvent({ type: 'keydown', key: 'End', bubbles: true });
  assert.equal(input1.getAttribute('aria-activedescendant'), options1[3].id);

  // Home -> option 0
  input1.dispatchEvent({ type: 'keydown', key: 'Home', bubbles: true });
  assert.equal(input1.getAttribute('aria-activedescendant'), options1[0].id);

  // ArrowDown -> option 3 (grid 3 cols, 4 items)
  input1.dispatchEvent({ type: 'keydown', key: 'ArrowDown', bubbles: true });
  assert.equal(input1.getAttribute('aria-activedescendant'), options1[3].id);

  // ArrowUp -> option 0
  input1.dispatchEvent({ type: 'keydown', key: 'ArrowUp', bubbles: true });
  assert.equal(input1.getAttribute('aria-activedescendant'), options1[0].id);

  // 无匹配结果时 aria-expanded="false" 且清除 aria-activedescendant
  input1.value = 'no-match-xyz';
  input1.dispatchEvent({ type: 'input', target: input1, bubbles: true });
  assert.equal(input1.getAttribute('aria-expanded'), 'false');
  assert.equal(input1.getAttribute('aria-activedescendant'), null);

  api1.destroy();
  api2.destroy();
});

test('panel.js：编辑表单与设置页的所有 .ql-seg 分段控件均具备 role="group" 与 aria-labelledby', async () => {
  const { mockChrome } = createMockChrome();
  const { doc, win } = createFocusAwareDom();
  const ctx = loadPanelContext(mockChrome, doc, win);

  const container = doc.createElement('div');
  doc.body.appendChild(container);

  // 1. Form view
  const formApi = ctx.QLDock.mountPanel(container, { mode: 'popup', initialView: 'form' });
  await new Promise((r) => setTimeout(r, 40));

  const formSegs = container.querySelectorAll('.ql-seg');
  assert.equal(formSegs.length, 1);
  assert.equal(formSegs[0].getAttribute('role'), 'group');
  const formLabelId = formSegs[0].getAttribute('aria-labelledby');
  assert.ok(formLabelId);
  const formLabel = doc.getElementById(formLabelId);
  assert.ok(formLabel && formLabel.textContent.includes('图标样式'));

  const formToggleKeys = formSegs[0].querySelectorAll('.ql-seg-btn').map((b) => b.getAttribute('data-focus-key'));
  assert.deepEqual(formToggleKeys, ['form-icon-type-auto', 'form-icon-type-emoji', 'form-icon-type-image']);
  formApi.destroy();

  // 2. Settings view (Adwaita addSegRow + addSwitchRow)
  const settingsApi = ctx.QLDock.mountPanel(container, { mode: 'popup', initialView: 'settings' });
  await new Promise((r) => setTimeout(r, 40));

  const settingSegs = container.querySelectorAll('.ql-seg');
  assert.ok(settingSegs.length >= 3);
  const seenIds = new Set();
  for (const seg of settingSegs) {
    assert.equal(seg.getAttribute('role'), 'group');
    const lblId = seg.getAttribute('aria-labelledby');
    assert.ok(lblId, '.ql-seg 缺少 aria-labelledby');
    assert.equal(seenIds.has(lblId), false, '每个 .ql-seg 的 label ID 必须唯一');
    seenIds.add(lblId);
    const lbl = doc.getElementById(lblId);
    assert.ok(lbl && lbl.textContent.trim().length > 0, `找不到对应 label: ${lblId}`);
  }
  const hoverSwitch = container.querySelector('[data-focus-key="switch-hoverOpen"]');
  assert.ok(hoverSwitch && hoverSwitch.getAttribute('role') === 'switch');
  settingsApi.destroy();
});

function runInteractiveLauncherEnv(search) {
  const { mockChrome, storageData, sentMessages } = createMockChrome();
  storageData.qldock_known_schemes_v1 = { obsidian: true };
  globalThis.chrome = mockChrome;

  let activeElement = null;
  function makeEl(id, initialDisplay = '') {
    const listeners = {};
    return {
      id,
      textContent: '',
      disabled: false,
      style: { display: initialDisplay },
      classList: {
        classes: new Set(),
        add(c) {
          this.classes.add(c);
        }
      },
      focus() {
        activeElement = this;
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

  const card = makeEl('card', '');
  const elements = {
    title: makeEl('title', ''),
    urlBox: makeEl('urlBox', ''),
    status: makeEl('status', ''),
    retryBtn: makeEl('retryBtn', ''),
    markKnownBtn: makeEl('markKnownBtn', 'none'),
    pauseBtn: makeEl('pauseBtn', 'none'),
    extendBtn: makeEl('extendBtn', 'none'),
    revokeKnownBtn: makeEl('revokeKnownBtn', 'none'),
    closeBtn: makeEl('closeBtn', '')
  };

  const document = {
    hidden: false,
    get activeElement() {
      return activeElement;
    },
    getElementById(id) {
      return elements[id];
    },
    querySelector(sel) {
      return sel === '.card' ? card : null;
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

  const windowObj = {
    location: { search, href: '' },
    chrome: mockChrome,
    QLDock: { protocol, store },
    close() {}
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

  return { card, elements, document, sentMessages, advanceTime };
}

test('launcher/launch.js：仅键盘交互自动暂停倒计时（不因 pointerenter 卡住）、支持延长倒计时与按钮隐藏时转移焦点', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'launcher/launch.html'), 'utf8');
  assert.ok(html.includes('id="extendBtn"'), 'launch.html 应包含延长倒计时按钮 #extendBtn');
  assert.ok(html.includes('class="card-header"') && html.includes('class="card-body"'), 'launch.html 应保留 Adwaita 卡片结构');

  const query = '?url=' + encodeURIComponent('obsidian://open?vault=Work') + '&name=Obsidian&openerTabId=100&known=1';

  // 1. focusin / keydown 立即暂停自动关闭
  for (const evType of ['focusin', 'keydown']) {
    const env = runInteractiveLauncherEnv(query);
    assert.equal(env.elements.pauseBtn.style.display, '');
    assert.equal(env.elements.extendBtn.style.display, '');
    await env.card.trigger(evType);
    await env.advanceTime(5000);
    assert.equal(env.sentMessages.length, 0, `${evType} 应立即暂停自动关闭`);
    assert.equal(env.elements.pauseBtn.style.display, '');
    assert.equal(env.elements.extendBtn.style.display, '');
  }

  // 1b. pointerenter 不应暂停自动关闭，避免鼠标误停导致中转页残留
  const envPointer = runInteractiveLauncherEnv(query);
  await envPointer.card.trigger('pointerenter');
  await envPointer.advanceTime(1000);
  assert.deepEqual(
    envPointer.sentMessages,
    [{ type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 }],
    'pointerenter 不应阻止已授权协议自动关闭'
  );

  // 2. 点击 #extendBtn 延长 10 秒自动关闭
  const envExtend = runInteractiveLauncherEnv(query);
  await envExtend.card.trigger('focusin');
  await envExtend.elements.extendBtn.trigger('click');
  await envExtend.advanceTime(9999);
  assert.equal(envExtend.sentMessages.length, 0);
  await envExtend.advanceTime(1);
  assert.deepEqual(envExtend.sentMessages, [{ type: 'QLDOCK_CLOSE_LAUNCHER', openerTabId: 100 }]);

  // 3. 点击 #pauseBtn -> 隐藏 #pauseBtn 与 #extendBtn，焦点移至 #revokeKnownBtn
  //    点击 #revokeKnownBtn -> 隐藏 #revokeKnownBtn，焦点移至 #markKnownBtn
  const envFocus = runInteractiveLauncherEnv(query);
  envFocus.elements.pauseBtn.focus();
  await envFocus.elements.pauseBtn.trigger('click');
  assert.equal(envFocus.elements.pauseBtn.style.display, 'none');
  assert.equal(envFocus.elements.extendBtn.style.display, 'none');
  assert.equal(envFocus.elements.revokeKnownBtn.style.display, '');
  assert.equal(envFocus.document.activeElement, envFocus.elements.revokeKnownBtn);

  await envFocus.elements.revokeKnownBtn.trigger('click');
  assert.equal(envFocus.elements.revokeKnownBtn.style.display, 'none');
  assert.equal(envFocus.elements.markKnownBtn.style.display, '');
  assert.equal(envFocus.document.activeElement, envFocus.elements.markKnownBtn);
});
