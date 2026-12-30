(function (global) {
  'use strict';

  const QUICK_EMOJIS = ['💻', '📝', '🎮', '💬', '🎵', '📂', '⚡', '🔧', '🌐', '📧'];
  let panelInstanceCounter = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function createIconButton(config) {
    const opts = config || {};
    const label = typeof opts.label === 'string' ? opts.label.trim() : '';
    if (!label) {
      throw new Error('createIconButton requires a non-empty aria-label');
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    if (opts.className) btn.className = opts.className;
    btn.setAttribute('aria-label', label);
    btn.title = typeof opts.title === 'string' && opts.title.trim() ? opts.title : label;
    if (typeof opts.pressed === 'boolean') {
      btn.setAttribute('aria-pressed', opts.pressed ? 'true' : 'false');
    }
    if (opts.disabled) {
      btn.disabled = true;
    }
    const glyphSpan = el('span', '', opts.glyph !== undefined ? opts.glyph : '');
    glyphSpan.setAttribute('aria-hidden', 'true');
    btn._glyphSpan = glyphSpan;
    btn.appendChild(glyphSpan);
    if (typeof opts.onClick === 'function') {
      btn.addEventListener('click', opts.onClick);
    }
    return btn;
  }

  function updateIconButton(btn, config) {
    if (!btn || !config) return;
    if (config.glyph !== undefined && btn._glyphSpan) {
      btn._glyphSpan.textContent = config.glyph;
    }
    if (typeof config.label === 'string' && config.label.trim()) {
      const label = config.label.trim();
      btn.setAttribute('aria-label', label);
      btn.title = typeof config.title === 'string' && config.title.trim() ? config.title : label;
    } else if (typeof config.title === 'string') {
      btn.title = config.title;
    }
    if (typeof config.pressed === 'boolean') {
      btn.setAttribute('aria-pressed', config.pressed ? 'true' : 'false');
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
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function createAvatarNode(item, protocol) {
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
      img.src = item.iconValue;
      img.alt = '';
      img.onerror = () => {
        avatar.classList.remove('is-image');
        avatar.textContent = '';
        const badge = protocol.getBadgeInfo(item.name, item.url);
        avatar.style.background = badge.gradient;
        avatar.textContent = badge.char;
      };
      avatar.appendChild(img);
      return avatar;
    }
    const badge = protocol.getBadgeInfo(item.name, item.url);
    avatar.style.background = badge.gradient;
    avatar.textContent = badge.char;
    return avatar;
  }

  function mountPanel(container, options) {
    const opts = options || {};
    const mode = opts.mode || 'dock'; // 'dock' | 'popup' | 'tab'
    const currentHostname = typeof opts.currentHostname === 'string' ? opts.currentHostname.trim() : '';
    const store = global.QLDock.store;
    const protocol = global.QLDock.protocol;
    const regParser = global.QLDock.regParser;
    const MAX_REG_FILE_BYTES = 5 * 1024 * 1024;
    const panelUid = 'qlp' + (++panelInstanceCounter);
    let idSeq = 0;

    function nextId(prefix) {
      idSeq += 1;
      return `${panelUid}-${prefix}-${idSeq}`;
    }

    function createLabeledInput(config) {
      const opts = config || {};
      const inputId = opts.id || nextId(opts.idPrefix || 'input');
      const label = el('label', opts.srOnlyLabel ? 'ql-sr-only' : 'ql-label');
      label.setAttribute('for', inputId);
      if (opts.extraLabelEl) {
        label.appendChild(el('span', '', opts.labelText || ''));
        label.appendChild(opts.extraLabelEl);
      } else {
        label.textContent = opts.labelText || '';
      }

      const input = document.createElement('input');
      input.id = inputId;
      input.type = opts.type || 'text';
      if (opts.inputClassName) input.className = opts.inputClassName;
      if (opts.placeholder) input.placeholder = opts.placeholder;
      if (opts.value !== undefined && opts.value !== null) input.value = opts.value;
      if (typeof opts.checked === 'boolean') input.checked = opts.checked;
      if (typeof opts.maxLength === 'number') input.maxLength = opts.maxLength;
      if (opts.required) input.required = true;

      return { label, input, id: inputId };
    }

    function createSegmentedGroup(config) {
      const opts = config || {};
      const headingId = nextId('seg-label');
      const labelEl = el('div', 'ql-label', opts.labelText || '');
      labelEl.id = headingId;

      const groupEl = el('div', 'ql-seg' + (opts.isTwo ? ' is-two' : ''));
      groupEl.setAttribute('role', 'group');
      groupEl.setAttribute('aria-labelledby', headingId);

      const optionsList = Array.isArray(opts.options) ? opts.options : [];
      const buttons = optionsList.map((opt) => {
        const isActive = opts.currentValue === opt.value;
        const btn = el('button', 'ql-seg-btn' + (isActive ? ' is-active' : ''), opt.label);
        btn.type = 'button';
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        btn.addEventListener('click', () => {
          if (typeof opts.onSelect === 'function') {
            opts.onSelect(opt.value);
          }
        });
        groupEl.appendChild(btn);
        return { value: opt.value, btn };
      });

      function setValue(nextValue) {
        buttons.forEach(({ value, btn }) => {
          const active = value === nextValue;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      }

      return { labelEl, groupEl, buttons, setValue };
    }

    let state = {
      items: [],
      settings: Object.assign({}, store.DEFAULT_SETTINGS),
      view: opts.initialView === 'settings' || opts.initialView === 'form' ? opts.initialView : 'list',
      editingId: null,
      confirmDelete: false,
      search: '',
      activeIndex: 0,
      pinned: false,
      filePicking: false,
      searchFocused: false,
      regDraft: null, // { fileName, skippedKeys, entries: [{ selected, name, url, scope, exists, iconType, iconValue }] }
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

    const viewSlot = el('div', 'ql-view-slot');
    panel.appendChild(viewSlot);

    // 持久化在 panel 壳体上的 live region，视图切换时不销毁，保证读屏器稳定播报
    const toastEl = el('div', 'ql-toast is-empty');
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    toastEl.setAttribute('aria-atomic', 'true');
    panel.appendChild(toastEl);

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
          fileName: file.name || 'protocols.reg',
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

    function renderToastOnly() {
      if (!toastEl) return;
      if (state.toast) {
        toastEl.textContent = state.toast;
        toastEl.classList.remove('is-empty');
      } else {
        toastEl.textContent = '';
        toastEl.classList.add('is-empty');
      }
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
      const header = el('header', 'ql-header');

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
          : 'QuickLaunch';
      const titleTag = mode === 'dock' ? 'h2' : 'h1';
      brand.appendChild(dot);
      brand.appendChild(el(titleTag, 'ql-brand-title', titleText));
      header.appendChild(brand);

      const actions = el('div', 'ql-header-actions');

      if (state.view !== 'list') {
        const backBtn = createIconButton({
          className: 'ql-icon-btn',
          glyph: '✕',
          label: '返回',
          onClick: () => {
            state.view = 'list';
            state.editingId = null;
            state.confirmDelete = false;
            state.regDraft = null;
            render();
          }
        });
        actions.appendChild(backBtn);
      } else {
        const layoutLabel = state.settings.layout === 'grid' ? '切换为列表视图' : '切换为网格视图';
        const layoutBtn = createIconButton({
          className: 'ql-icon-btn',
          glyph: state.settings.layout === 'grid' ? '☰' : '⊞',
          label: layoutLabel,
          onClick: () => {
            runSafe(async () => {
              const nextLayout = state.settings.layout === 'grid' ? 'list' : 'grid';
              state.activeIndex = 0;
              state.settings = await store.saveSettings({ layout: nextLayout });
              render();
            });
          }
        });
        layoutBtnRef = layoutBtn;
        actions.appendChild(layoutBtn);

        if (mode === 'dock') {
          const pinBtn = createIconButton({
            className: 'ql-icon-btn' + (state.pinned ? ' is-active' : ''),
            glyph: '📌',
            label: state.pinned ? '取消固定面板' : '固定展开面板',
            pressed: state.pinned,
            onClick: () => {
              state.pinned = !state.pinned;
              render();
            }
          });
          actions.appendChild(pinBtn);
        }

        const settingsBtn = createIconButton({
          className: 'ql-icon-btn',
          glyph: '⚙',
          label: '设置与备份',
          onClick: () => {
            state.view = 'settings';
            render();
          }
        });
        actions.appendChild(settingsBtn);

        const addBtn = createIconButton({
          className: 'ql-icon-btn is-primary',
          glyph: '+',
          label: '新增快捷方式',
          onClick: () => {
            state.view = 'form';
            state.editingId = null;
            state.confirmDelete = false;
            render();
          }
        });
        actions.appendChild(addBtn);
      }

      header.appendChild(actions);
      return header;
    }

    function getFilteredItems() {
      const kw = state.search.trim().toLowerCase();
      if (!kw) return state.items;
      return state.items.filter(
        (x) => x.name.toLowerCase().includes(kw) || x.url.toLowerCase().includes(kw)
      );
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
        const { label: searchLabel, input } = createLabeledInput({
          idPrefix: 'search',
          labelText: '搜索快捷方式',
          srOnlyLabel: true,
          inputClassName: 'ql-input',
          type: 'search',
          placeholder: '搜索名称或协议，按回车直接打开...',
          value: state.search
        });
        input.setAttribute('aria-label', '搜索快捷方式');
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
        searchBar.appendChild(searchLabel);
        searchBar.appendChild(input);
        frag.appendChild(searchBar);
      }

      const body = el('div', 'ql-body');
      const itemsHost = el('div');
      itemsHostRef = itemsHost;
      renderItemsContainer(itemsHost);
      body.appendChild(itemsHost);

      frag.appendChild(body);
      return frag;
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

      if (state.settings.layout === 'list') {
        const list = el('div', 'ql-list');
        filtered.forEach((item, idx) => {
          const isActive = idx === state.activeIndex;
          const row = el('div', 'ql-row' + (isActive ? ' is-active' : ''));
          if (canDragSort) bindDragSort(row, item.id);

          const launchBtn = el('button', 'ql-row-launch');
          launchBtn.type = 'button';
          launchBtn.title = item.name + '\n' + item.url;
          if (isActive) launchBtn.setAttribute('aria-current', 'true');
          launchBtn.addEventListener('click', () => handleLaunch(item));

          launchBtn.appendChild(createAvatarNode(item, protocol));

          const info = el('span', 'ql-row-info');
          info.appendChild(el('span', 'ql-row-name', item.name));
          info.appendChild(el('span', 'ql-row-url', item.url));
          launchBtn.appendChild(info);
          row.appendChild(launchBtn);

          const editBtn = createIconButton({
            className: 'ql-row-edit',
            glyph: '✎',
            label: `编辑 ${item.name}`,
            title: `编辑 ${item.name}`,
            onClick: (e) => {
              e.stopPropagation();
              state.view = 'form';
              state.editingId = item.id;
              state.confirmDelete = false;
              render();
            }
          });
          row.appendChild(editBtn);

          list.appendChild(row);
        });
        host.appendChild(list);
      } else {
        const grid = el('div', 'ql-grid');
        filtered.forEach((item, idx) => {
          const isActive = idx === state.activeIndex;
          const card = el('div', 'ql-card' + (isActive ? ' is-active' : ''));
          if (canDragSort) bindDragSort(card, item.id);

          const launchBtn = el('button', 'ql-card-launch');
          launchBtn.type = 'button';
          launchBtn.title = item.name + '\n' + item.url;
          if (isActive) launchBtn.setAttribute('aria-current', 'true');
          launchBtn.addEventListener('click', () => handleLaunch(item));

          launchBtn.appendChild(createAvatarNode(item, protocol));
          launchBtn.appendChild(el('span', 'ql-card-name', item.name));
          card.appendChild(launchBtn);

          const editBtn = createIconButton({
            className: 'ql-card-edit',
            glyph: '✎',
            label: `编辑 ${item.name}`,
            title: `编辑 ${item.name}`,
            onClick: (e) => {
              e.stopPropagation();
              state.view = 'form';
              state.editingId = item.id;
              state.confirmDelete = false;
              render();
            }
          });
          card.appendChild(editBtn);

          grid.appendChild(card);
        });
        host.appendChild(grid);
      }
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

      if (!existing) {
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

      // 名称
      const nameField = el('div', 'ql-field');
      const { label: nameLabel, input: nameInput } = createLabeledInput({
        idPrefix: 'name',
        labelText: '名称',
        inputClassName: 'ql-input',
        type: 'text',
        maxLength: 40,
        placeholder: '例如：Obsidian 笔记 / VS Code',
        value: formState.name,
        required: true
      });
      nameField.appendChild(nameLabel);
      nameField.appendChild(nameInput);
      form.appendChild(nameField);

      // URL / 自定义协议
      const urlField = el('div', 'ql-field');
      const schemeTag = el('span', 'ql-badge-tag ql-hidden');
      const { label: urlLabel, input: urlInput } = createLabeledInput({
        idPrefix: 'url',
        labelText: '自定义协议或链接',
        extraLabelEl: schemeTag,
        inputClassName: 'ql-input',
        type: 'text',
        placeholder: '例如：obsidian://open?vault=Notes 或 vscode://',
        value: formState.url,
        required: true
      });
      urlField.appendChild(urlLabel);
      urlField.appendChild(urlInput);

      const errorId = nextId('form-error');
      const errorText = el('div', 'ql-error-text ql-hidden');
      errorText.id = errorId;
      errorText.setAttribute('role', 'alert');
      urlField.appendChild(errorText);

      let activeImgInput = null;

      function clearFormError() {
        errorText.textContent = '';
        errorText.classList.add('ql-hidden');
        [nameInput, urlInput, activeImgInput].forEach((inp) => {
          if (!inp) return;
          inp.removeAttribute('aria-describedby');
          inp.removeAttribute('aria-invalid');
        });
      }

      function setFormError(msg, targetInput) {
        clearFormError();
        errorText.textContent = msg;
        errorText.classList.remove('ql-hidden');
        if (targetInput) {
          targetInput.setAttribute('aria-describedby', errorId);
          targetInput.setAttribute('aria-invalid', 'true');
        }
      }

      nameInput.addEventListener('input', (e) => {
        formState.name = e.target.value;
        if (nameInput.getAttribute('aria-invalid') === 'true' && formState.name.trim()) {
          clearFormError();
        }
      });

      function updateUrlBadge() {
        const v = urlInput.value.trim();
        if (!v) {
          schemeTag.classList.add('ql-hidden');
          if (urlInput.getAttribute('aria-invalid') === 'true') {
            clearFormError();
          }
          return;
        }
        const check = protocol.validateUrl(v);
        if (check.valid) {
          schemeTag.classList.remove('ql-hidden', 'is-error');
          schemeTag.textContent = check.kind === 'custom' ? `自定义协议 ${check.scheme}://` : '网页链接';
          clearFormError();
        } else {
          schemeTag.classList.remove('ql-hidden');
          schemeTag.classList.add('is-error');
          schemeTag.textContent = '格式有误';
          setFormError(check.reason, urlInput);
        }
      }

      urlInput.addEventListener('input', (e) => {
        formState.url = e.target.value;
        updateUrlBadge();
      });
      updateUrlBadge();
      form.appendChild(urlField);

      // 图标类型
      const iconField = el('div', 'ql-field');
      const iconDetailBox = el('div');

      const types = [
        { value: 'auto', label: '首字徽章' },
        { value: 'emoji', label: 'Emoji' },
        { value: 'image', label: '图片图标' }
      ];

      function renderIconDetail() {
        iconDetailBox.textContent = '';
        activeImgInput = null;
        if (formState.iconType === 'emoji') {
          const { label: emojiLabel, input: emojiInput } = createLabeledInput({
            idPrefix: 'emoji',
            labelText: '自定义 Emoji 图标',
            srOnlyLabel: true,
            inputClassName: 'ql-input',
            type: 'text',
            placeholder: '输入任意 Emoji，如 📝',
            value: iconDraft.emoji
          });
          emojiInput.addEventListener('input', (e) => {
            iconDraft.emoji = e.target.value;
          });
          iconDetailBox.appendChild(emojiLabel);
          iconDetailBox.appendChild(emojiInput);

          const chips = el('div', 'ql-emoji-chips');
          QUICK_EMOJIS.forEach((em) => {
            const chip = createIconButton({
              className: 'ql-chip',
              glyph: em,
              label: `选择 Emoji ${em}`,
              onClick: () => {
                iconDraft.emoji = em;
                emojiInput.value = em;
              }
            });
            chips.appendChild(chip);
          });
          iconDetailBox.appendChild(chips);
        } else if (formState.iconType === 'image') {
          const row = el('div', 'ql-upload-row');
          const { label: imgLabel, input: imgInput } = createLabeledInput({
            idPrefix: 'img',
            labelText: '图片图标地址',
            srOnlyLabel: true,
            inputClassName: 'ql-input',
            type: 'text',
            placeholder: '粘贴图片 URL 或右侧上传本地图',
            value: iconDraft.image
          });
          activeImgInput = imgInput;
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

          row.appendChild(imgLabel);
          row.appendChild(imgInput);
          row.appendChild(uploadBtn);
          row.appendChild(fileInput);
          iconDetailBox.appendChild(row);
        }
      }

      const iconSeg = createSegmentedGroup({
        labelText: '图标样式',
        options: types,
        currentValue: formState.iconType,
        onSelect: (nextType) => {
          formState.iconType = nextType;
          iconSeg.setValue(nextType);
          renderIconDetail();
        }
      });

      iconField.appendChild(iconSeg.labelEl);
      iconField.appendChild(iconSeg.groupEl);
      iconField.appendChild(iconDetailBox);
      renderIconDetail();
      form.appendChild(iconField);

      // 底部操作按钮
      const footer = el('div', 'ql-form-footer');
      const leftGroup = el('div', 'ql-form-footer-group');
      const rightGroup = el('div', 'ql-form-footer-group');

      if (existing) {
        const upBtn = createIconButton({
          className: 'ql-btn is-sm',
          glyph: '↑',
          label: '前移一位',
          onClick: () => {
            runSafe(async () => {
              const oldIdx = state.items.findIndex((x) => x.id === existing.id);
              state.items = await store.moveItem(existing.id, -1);
              const newIdx = state.items.findIndex((x) => x.id === existing.id);
              showToast(newIdx === oldIdx ? '已在最前位置' : '已前移一位');
            });
          }
        });

        const downBtn = createIconButton({
          className: 'ql-btn is-sm',
          glyph: '↓',
          label: '后移一位',
          onClick: () => {
            runSafe(async () => {
              const oldIdx = state.items.findIndex((x) => x.id === existing.id);
              state.items = await store.moveItem(existing.id, 1);
              const newIdx = state.items.findIndex((x) => x.id === existing.id);
              showToast(newIdx === oldIdx ? '已在最后位置' : '已后移一位');
            });
          }
        });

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
            state.view = 'list';
            state.editingId = null;
            state.confirmDelete = false;
            showToast('已删除');
            render();
          });
        });

        leftGroup.appendChild(upBtn);
        leftGroup.appendChild(downBtn);
        leftGroup.appendChild(delBtn);
      }

      const cancelBtn = el('button', 'ql-btn', '取消');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        state.view = 'list';
        state.editingId = null;
        state.confirmDelete = false;
        render();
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
          setFormError('请填写名称', nameInput);
          nameInput.focus();
          return;
        }
        if (!urlCheck.valid) {
          setFormError(urlCheck.reason, urlInput);
          urlInput.focus();
          return;
        }
        const activeIconValue =
          formState.iconType === 'emoji'
            ? iconDraft.emoji.trim()
            : formState.iconType === 'image'
            ? iconDraft.image.trim()
            : '';

        if (formState.iconType === 'image' && activeIconValue && !protocol.validateImageUrl(activeIconValue)) {
          setFormError('图片地址无效，请填 http(s) 图片链接或上传本地图片', activeImgInput || urlInput);
          if (activeImgInput) activeImgInput.focus();
          return;
        }

        try {
          const payload = {
            name,
            url: urlCheck.url,
            iconType: formState.iconType,
            iconValue: activeIconValue
          };
          if (existing) {
            const res = await store.updateItem(existing.id, payload);
            state.items = res.items;
            clearStaleSearch();
            showToast('已更新 ' + name);
          } else {
            const res = await store.addItem(payload);
            state.items = res.items;
            showToast('已添加 ' + name);
          }
          state.view = 'list';
          state.editingId = null;
          state.confirmDelete = false;
          render();
        } catch (err) {
          setFormError(err.message || '保存失败', urlInput);
        }
      });

      body.appendChild(form);

      setTimeout(() => nameInput.focus(), 20);
      return body;
    }

    function renderSettingsView() {
      const body = el('div', 'ql-body');
      const wrap = el('div', 'ql-form');

      function addSegField(labelText, optionsList, currentValue, onSelect, isTwo) {
        const field = el('div', 'ql-field');
        const segGroup = createSegmentedGroup({
          labelText,
          options: optionsList,
          currentValue,
          isTwo,
          onSelect: (val) => {
            runSafe(() => onSelect(val));
          }
        });
        field.appendChild(segGroup.labelEl);
        field.appendChild(segGroup.groupEl);
        wrap.appendChild(field);
        return segGroup;
      }

      addSegField(
        '边缘停靠位置（支持拖拽、下方按钮或方向键调节）',
        [
          { value: 'right', label: '靠右边缘' },
          { value: 'left', label: '靠左边缘' }
        ],
        state.settings.side,
        async (val) => {
          state.settings = await store.saveSettings({ side: val });
          notifySettings();
          render();
        },
        true
      );

      // 垂直停靠高度单点预设与微调控件（替代纯拖拽，满足 WCAG 2.2 SC 2.5.7）
      const posField = el('div', 'ql-field');
      const posPresets = [
        { value: 16, label: '靠上' },
        { value: 42, label: '居中' },
        { value: 80, label: '靠下' }
      ];
      let posUpBtn = null;
      let posDownBtn = null;
      let posSeg = null;

      function syncPosControls() {
        const pct = Number.isFinite(state.settings.topPercent) ? state.settings.topPercent : 42;
        if (posSeg) {
          posSeg.labelEl.textContent = `垂直停靠高度（当前 ${pct}%）`;
          posSeg.setValue(pct);
        }
        if (posUpBtn) posUpBtn.disabled = pct <= 8;
        if (posDownBtn) posDownBtn.disabled = pct >= 88;
      }

      async function updateTopPercent(nextPercent) {
        const clamped = Math.max(8, Math.min(88, Math.round(nextPercent)));
        state.settings = await store.saveSettings({ topPercent: clamped });
        notifySettings();
        syncPosControls();
        showToast(`停靠高度已调整为 ${state.settings.topPercent}%`);
      }

      posSeg = createSegmentedGroup({
        labelText: `垂直停靠高度（当前 ${state.settings.topPercent}%）`,
        options: posPresets,
        currentValue: state.settings.topPercent,
        onSelect: (val) => {
          runSafe(() => updateTopPercent(val));
        }
      });

      const posRow = el('div', 'ql-pos-controls');
      posRow.appendChild(posSeg.groupEl);

      const posSteps = el('div', 'ql-pos-steps');
      posUpBtn = createIconButton({
        className: 'ql-btn is-sm',
        glyph: '↑',
        label: '向上微调停靠位置',
        disabled: state.settings.topPercent <= 8,
        onClick: () => {
          runSafe(() => updateTopPercent(state.settings.topPercent - 5));
        }
      });
      posDownBtn = createIconButton({
        className: 'ql-btn is-sm',
        glyph: '↓',
        label: '向下微调停靠位置',
        disabled: state.settings.topPercent >= 88,
        onClick: () => {
          runSafe(() => updateTopPercent(state.settings.topPercent + 5));
        }
      });
      posSteps.appendChild(posUpBtn);
      posSteps.appendChild(posDownBtn);
      posRow.appendChild(posSteps);

      posField.appendChild(posSeg.labelEl);
      posField.appendChild(posRow);
      wrap.appendChild(posField);

      addSegField(
        '边缘栏呼出方式',
        [
          { value: true, label: '悬停自动滑出' },
          { value: false, label: '仅点击展开' }
        ],
        state.settings.hoverOpen,
        async (val) => {
          state.settings = await store.saveSettings({ hoverOpen: val });
          notifySettings();
          render();
        },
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
        async (val) => {
          state.settings = await store.saveSettings({ theme: val });
          notifySettings();
          render();
        },
        false
      );

      addSegField(
        '自定义协议打开方式',
        [
          { value: 'direct', label: '原页直连（不开新页）' },
          { value: 'relay', label: '同源中转（自动返回）' }
        ],
        state.settings.launchMode,
        async (val) => {
          state.settings = await store.saveSettings({ launchMode: val });
          notifySettings();
          render();
        },
        true
      );

      if (state.settings.launchMode === 'relay') {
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
      }

      wrap.appendChild(el('div', 'ql-divider'));

      // 当前网站隐藏与黑名单管理
      if (currentHostname || (state.settings.hiddenHosts && state.settings.hiddenHosts.length > 0)) {
        const siteField = el('div', 'ql-field');
        siteField.appendChild(el('div', 'ql-label', '站点边缘栏显示控制（全屏视频会自动隐藏）'));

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
            const rmBtn = createIconButton({
              className: 'ql-host-remove',
              glyph: '×',
              label: `取消隐藏 ${h}`,
              onClick: () => {
                runSafe(async () => {
                  state.settings = await store.toggleHiddenHost(h, false);
                  notifySettings();
                  showToast(`已恢复 ${h} 的边缘栏`);
                  render();
                });
              }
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
      backupField.appendChild(el('div', 'ql-label', '数据迁移与快速导入（也支持直接拖入 .reg 文件）'));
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
      btnRow.appendChild(exportBtn);
      btnRow.appendChild(importBtn);
      btnRow.appendChild(sampleBtn);
      btnRow.appendChild(importInput);
      backupField.appendChild(btnRow);
      wrap.appendChild(backupField);

      const tipText =
        state.settings.launchMode === 'relay'
          ? '同源中转模式：每种协议全站只需勾选一次“始终允许”，之后拉起软件约 1 秒自动关闭中转页并切回原网页。'
          : '原页直连模式（默认）：在网页边缘点击直接拉起软件，绝不新开标签页、浏览器保持原网页。如希望跨网站只确认一次，可切至“同源中转”。';
      const tip = el('div', 'ql-tip-box', tipText);
      wrap.appendChild(tip);

      body.appendChild(wrap);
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

      draft.entries.forEach((entry, idx) => {
        const row = el('div', 'ql-reg-item');

        const { label: checkLabel, input: checkbox } = createLabeledInput({
          idPrefix: 'reg-check',
          labelText: `选择导入 ${entry.name || entry.url || `第 ${idx + 1} 项`}`,
          srOnlyLabel: true,
          inputClassName: 'ql-reg-check',
          type: 'checkbox',
          checked: entry.selected
        });
        checkbox.addEventListener('change', (e) => {
          entry.selected = e.target.checked;
          updateSubmitLabel();
        });

        const fields = el('div', 'ql-reg-fields');

        const nameRow = el('div', 'ql-reg-name-row');
        const iconPreview = el('span', 'ql-reg-icon-badge');
        iconPreview.setAttribute('aria-hidden', 'true');
        if (entry.iconType === 'emoji' && entry.iconValue) {
          iconPreview.textContent = entry.iconValue;
        } else {
          const badge = protocol.getBadgeInfo(entry.name, entry.url);
          iconPreview.textContent = badge.char;
          iconPreview.style.background = badge.gradient;
          iconPreview.style.color = '#fff';
          iconPreview.style.border = 'none';
        }
        const { label: nameLabel, input: nameInput } = createLabeledInput({
          idPrefix: 'reg-name',
          labelText: `第 ${idx + 1} 项显示名称`,
          srOnlyLabel: true,
          inputClassName: 'ql-input',
          type: 'text',
          maxLength: 40,
          value: entry.name,
          placeholder: '显示名称'
        });
        nameInput.addEventListener('input', (e) => {
          entry.name = e.target.value;
        });
        nameRow.appendChild(iconPreview);
        nameRow.appendChild(nameLabel);
        nameRow.appendChild(nameInput);

        const { label: urlLabel, input: urlInput } = createLabeledInput({
          idPrefix: 'reg-url',
          labelText: `第 ${idx + 1} 项协议链接`,
          srOnlyLabel: true,
          inputClassName: 'ql-input ql-reg-url-input',
          type: 'text',
          value: entry.url,
          placeholder: '协议链接（可追加参数）'
        });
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
        fields.appendChild(urlLabel);
        fields.appendChild(urlInput);
        fields.appendChild(meta);

        row.appendChild(checkLabel);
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
        state.regDraft = null;
        state.view = 'list';
        render();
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
          state.regDraft = null;
          state.view = 'list';
          showToast(`已从 .reg 导入 ${res.added.length} 个快捷方式`);
          render();
        });
      });

      rightGroup.appendChild(cancelBtn);
      rightGroup.appendChild(submitBtn);
      footer.appendChild(rePickBtn);
      footer.appendChild(rightGroup);
      wrap.appendChild(footer);

      body.appendChild(wrap);
      return body;
    }

    function render() {
      itemsHostRef = null;
      layoutBtnRef = null;
      viewSlot.textContent = '';
      viewSlot.appendChild(renderHeader());
      if (state.view === 'form') {
        viewSlot.appendChild(renderFormView());
      } else if (state.view === 'settings') {
        viewSlot.appendChild(renderSettingsView());
      } else if (state.view === 'reg-import') {
        viewSlot.appendChild(renderRegImportView());
      } else {
        viewSlot.appendChild(renderListView());
      }
      renderToastOnly();
      notifyLock();
    }

    function refreshListInPlace() {
      const needsSearchBar = state.items.length > 0;
      if (!itemsHostRef || needsSearchBar !== hasSearchBarRendered) {
        render();
        return;
      }
      if (layoutBtnRef) {
        updateIconButton(layoutBtnRef, {
          glyph: state.settings.layout === 'grid' ? '☰' : '⊞',
          label: state.settings.layout === 'grid' ? '切换为列表视图' : '切换为网格视图'
        });
      }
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
        state.view = 'list';
        state.editingId = null;
        state.confirmDelete = false;
        state.regDraft = null;
        state.activeIndex = 0;
        render();
        focusPrimary();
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
        notifySettings();
        render();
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
      const prevLayout = state.settings && state.settings.layout;

      if (itemsChanged) {
        state.items = data.items;
      }
      if (settingsChanged) {
        state.settings = data.settings;
        notifySettings();
      }
      const layoutChanged = settingsChanged && state.settings.layout !== prevLayout;
      if (state.view === 'list' && (itemsChanged || layoutChanged)) {
        refreshListInPlace();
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

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { mountPanel };
  }
})(globalThis);
