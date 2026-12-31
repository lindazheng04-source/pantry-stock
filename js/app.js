// Main Application Controller for Pantry Stock
import { MAX_LOCAL_LOGS, SAMPLE_ITEMS, THEME_KEY } from './constants.js';
import {
  buildBackupFilename,
  buildRestockPlainText,
  createBackupPayload,
  generateId,
  getBackupReminderInfo,
  getSuggestedRestockAdd,
  isNeedsRestock,
  loadConfig,
  loadState,
  mergeImportedState,
  parseBackupJson,
  roundQty,
  saveConfig,
  saveState,
  toNonNegNumber
} from './storage.js';
import {
  absorbUrlConfigParams,
  buildFamilyShareUrl,
  fetchRemoteSnapshot,
  isValidAppsScriptUrl,
  SyncQueueManager
} from './sync.js';
import {
  getThemeIcon,
  renderActorBar,
  renderCloudSettingsModal,
  renderImportConfirmModal,
  renderInventoryView,
  renderItemFormModal,
  renderLogsView,
  renderNavTabs,
  renderPasscodePromptModal,
  renderRestockModal,
  renderRestockView,
  renderSyncBanner
} from './render.js';

const queueManager = new SyncQueueManager();
let state = loadState();
let config = loadConfig();

const ui = {
  activeTab: 'inventory', // inventory | restock | logs
  categoryFilter: '全部',
  statusFilter: 'all', // all | empty | low | ok
  searchQuery: '',
  pendingImport: null
};

const syncMeta = {
  isSyncing: false,
  lastError: '',
  authError: false
};

// DOM References
const els = {
  themeBtn: document.getElementById('theme-toggle-btn'),
  themeIcon: document.getElementById('theme-btn-icon'),
  themeLabel: document.getElementById('theme-btn-label'),
  cloudBtn: document.getElementById('cloud-settings-btn'),
  syncDot: document.getElementById('sync-status-dot'),
  syncLabel: document.getElementById('sync-status-label'),
  headerAddBtn: document.getElementById('header-add-btn'),
  syncBannerRoot: document.getElementById('sync-banner-root'),
  actorBar: document.getElementById('actor-bar'),
  navTabs: document.getElementById('nav-tabs'),
  appContent: document.getElementById('app-content'),
  backupReminder: document.getElementById('backup-reminder'),
  footerSyncNote: document.getElementById('footer-sync-note'),
  footerCloudBtn: document.getElementById('footer-cloud-btn'),
  exportBtn: document.getElementById('export-json-btn'),
  importBtn: document.getElementById('import-json-btn'),
  importInput: document.getElementById('import-json-input'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalSheet: document.getElementById('modal-sheet'),
  toastRegion: document.getElementById('toast-region')
};

/* ==================== Theme (Light / Dark) ==================== */

function getCurrentIsDark() {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isDark ? '#1E1D1B' : '#F7F4EF');
  if (els.themeIcon) els.themeIcon.innerHTML = getThemeIcon(isDark);
  if (els.themeLabel) els.themeLabel.textContent = isDark ? '黑夜' : '白天';
}

function initTheme() {
  applyTheme(getCurrentIsDark() ? 'dark' : 'light');
  if (els.themeBtn) {
    els.themeBtn.addEventListener('click', () => {
      const next = getCurrentIsDark() ? 'light' : 'dark';
      try { localStorage.setItem(THEME_KEY, next); } catch {}
      applyTheme(next);
    });
  }
}

/* ==================== Toast & Clipboard ==================== */

let toastTimer = null;
function showToast(message) {
  if (!els.toastRegion) return;
  els.toastRegion.innerHTML = `<div class="toast">${message.replace(/</g, '&lt;')}</div>`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toastRegion.innerHTML = '';
  }, 2800);
}

async function copyTextToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/* ==================== Modal ==================== */

function openModal(html) {
  els.modalSheet.innerHTML = html;
  els.modalBackdrop.hidden = false;
  const firstInput = els.modalSheet.querySelector('input:not([type="hidden"]):not([readonly]), button[type="submit"]');
  if (firstInput) firstInput.focus();
}

function closeModal() {
  els.modalBackdrop.hidden = true;
  els.modalSheet.innerHTML = '';
  ui.pendingImport = null;
}

/* ==================== Render ==================== */

function renderHeaderSyncPill() {
  const hasCloud = isValidAppsScriptUrl(config.apiUrl);
  const pending = queueManager.getCount();

  els.syncDot.className = 'sync-dot';
  if (!hasCloud) {
    els.syncLabel.textContent = '本機模式';
    return;
  }

  if (syncMeta.isSyncing) {
    els.syncDot.classList.add('is-syncing');
    els.syncLabel.textContent = '同步中';
  } else if (syncMeta.authError || syncMeta.lastError) {
    els.syncDot.classList.add('is-error');
    els.syncLabel.textContent = pending > 0 ? `待重試 (${pending})` : '同步失敗';
  } else if (pending > 0) {
    els.syncDot.classList.add('is-pending');
    els.syncLabel.textContent = `待同步 (${pending})`;
  } else {
    els.syncDot.classList.add('is-synced');
    els.syncLabel.textContent = 'Sheets 已同步';
  }
}

function renderFooter() {
  const info = getBackupReminderInfo(state.lastBackupAt, (state.items || []).length);
  els.backupReminder.textContent = info.text;
  els.backupReminder.className = `backup-reminder${info.overdue ? ' is-overdue' : ''}`;

  if (isValidAppsScriptUrl(config.apiUrl)) {
    els.footerSyncNote.textContent = state.lastSyncedAt
      ? `已連接 Google Sheets・離線時自動暫存操作`
      : '已設定 Google Sheets・等待首次同步';
  } else {
    els.footerSyncNote.textContent = '純本機模式・可隨時於「雲端設定」綁定 Google Sheets';
  }
}

function renderAll() {
  const restockCount = (state.items || []).filter(isNeedsRestock).length;
  const pendingCount = queueManager.getCount();

  renderHeaderSyncPill();

  const bannerHtml = renderSyncBanner(syncMeta, pendingCount, config);
  els.syncBannerRoot.innerHTML = bannerHtml;
  els.syncBannerRoot.hidden = !bannerHtml;

  els.actorBar.innerHTML = renderActorBar(config, syncMeta);
  els.navTabs.innerHTML = renderNavTabs(ui.activeTab, restockCount);

  if (ui.activeTab === 'inventory') {
    els.appContent.innerHTML = renderInventoryView(state, ui);
  } else if (ui.activeTab === 'restock') {
    els.appContent.innerHTML = renderRestockView(state);
  } else {
    els.appContent.innerHTML = renderLogsView(state, config, syncMeta);
  }

  renderFooter();
}

/* ==================== Local Mutations + Optimistic Sync ==================== */

function pushLocalLog(itemName, delta) {
  const entry = {
    timestamp: new Date().toISOString(),
    itemName,
    delta,
    actor: config.actor || '我'
  };
  state.logs = [entry, ...(state.logs || [])].slice(0, MAX_LOCAL_LOGS);
}

async function triggerCloudFlush({ silent = false } = {}) {
  if (!isValidAppsScriptUrl(config.apiUrl)) return;
  if (queueManager.getCount() === 0) return;

  syncMeta.isSyncing = true;
  renderHeaderSyncPill();

  const res = await queueManager.flush(config, {
    onSnapshot: (snap) => {
      if (snap.items) state.items = snap.items;
      if (snap.logs) state.logs = snap.logs;
      state.lastSyncedAt = snap.serverTime || new Date().toISOString();
      saveState(state);
    },
    onError: (err) => {
      if (err.code === 'UNAUTHORIZED') {
        syncMeta.authError = true;
        syncMeta.lastError = err.error || '通行碼驗證失敗';
      } else {
        syncMeta.lastError = err.error || '背景同步失敗';
      }
    }
  });

  syncMeta.isSyncing = false;

  if (res.ok && !res.skipped) {
    syncMeta.lastError = '';
    syncMeta.authError = false;
    if (!silent && res.flushed > 0) {
      showToast('已同步至 Google Sheets');
    }
  } else if (!res.ok && res.code === 'UNAUTHORIZED') {
    if (!silent) openModal(renderPasscodePromptModal());
  } else if (!res.ok && !silent) {
    showToast('離線或同步失敗，已保留變更待重試');
  }

  renderAll();
}

async function syncPullFromCloud({ silent = false } = {}) {
  if (!isValidAppsScriptUrl(config.apiUrl)) return;

  // 若仍有待寫入操作，先送出佇列再抓最新資料，避免覆蓋剛做的離線操作
  if (queueManager.getCount() > 0) {
    await triggerCloudFlush({ silent: true });
    if (queueManager.getCount() > 0) {
      if (!silent) showToast('尚有未送出的本機變更，請恢復連線後重試');
      renderAll();
      return;
    }
  }

  syncMeta.isSyncing = true;
  renderAll();

  const res = await fetchRemoteSnapshot(config);
  syncMeta.isSyncing = false;

  if (res.ok) {
    syncMeta.lastError = '';
    syncMeta.authError = false;
    state.items = res.items;
    state.logs = res.logs;
    state.lastSyncedAt = res.serverTime || new Date().toISOString();
    saveState(state);
    if (!silent) showToast('已從 Google Sheets 更新最新庫存');
  } else if (res.code === 'UNAUTHORIZED') {
    syncMeta.authError = true;
    syncMeta.lastError = res.error;
    if (!silent) openModal(renderPasscodePromptModal());
  } else {
    syncMeta.lastError = res.error || '無法取得雲端資料';
    if (!silent) showToast(syncMeta.lastError);
  }

  renderAll();
}

function performAdjust(id, delta) {
  const item = (state.items || []).find((it) => it.id === id);
  if (!item) return;

  const current = toNonNegNumber(item.quantity, 0);
  const next = Math.max(0, roundQty(current + delta));
  const actualDelta = roundQty(next - current);
  if (actualDelta === 0) return;

  const now = new Date().toISOString();
  item.quantity = next;
  item.updatedBy = config.actor || '我';
  item.updatedAt = now;

  const deltaStr = actualDelta > 0 ? `+${actualDelta}` : String(actualDelta);
  pushLocalLog(item.name, deltaStr);
  saveState(state);

  if (isValidAppsScriptUrl(config.apiUrl)) {
    queueManager.enqueue('adjust', { id, delta: actualDelta, actor: config.actor || '我' }, `${item.name} ${deltaStr}`);
    renderAll();
    triggerCloudFlush({ silent: true });
  } else {
    renderAll();
  }
}

function performCreateOrUpdate(mode, formData, editId = '') {
  const name = String(formData.get('name') || '').trim().slice(0, 80);
  const category = String(formData.get('category') || '常備').trim();
  const quantity = toNonNegNumber(formData.get('quantity'), 0);
  const minThreshold = toNonNegNumber(formData.get('minThreshold'), 1);
  const unit = String(formData.get('unit') || '個').trim().slice(0, 12) || '個';

  if (!name) {
    showToast('請輸入品項名稱');
    return;
  }

  const now = new Date().toISOString();
  const actor = config.actor || '我';

  if (mode === 'edit' && editId) {
    const existing = state.items.find((it) => it.id === editId);
    if (!existing) return;
    const diff = roundQty(quantity - existing.quantity);
    Object.assign(existing, {
      name,
      category,
      quantity,
      unit,
      minThreshold,
      updatedBy: actor,
      updatedAt: now
    });
    pushLocalLog(name, diff !== 0 ? (diff > 0 ? `+${diff}` : String(diff)) : '編輯');
    saveState(state);

    if (isValidAppsScriptUrl(config.apiUrl)) {
      queueManager.enqueue('update', { item: { ...existing }, actor }, `編輯 ${name}`);
      triggerCloudFlush({ silent: true });
    }
    closeModal();
    renderAll();
    showToast(`已更新「${name}」`);
  } else {
    const newItem = {
      id: generateId('ps'),
      name,
      category,
      quantity,
      unit,
      minThreshold,
      updatedBy: actor,
      updatedAt: now
    };
    state.items.push(newItem);
    pushLocalLog(name, `新增 (${quantity}${unit})`);
    saveState(state);

    if (isValidAppsScriptUrl(config.apiUrl)) {
      queueManager.enqueue('create', { item: newItem, actor }, `新增 ${name}`);
      triggerCloudFlush({ silent: true });
    }
    closeModal();
    renderAll();
    showToast(`已新增「${name}」`);
  }
}

function performDelete(id) {
  const item = state.items.find((it) => it.id === id);
  if (!item) return;
  if (!window.confirm(`確定要刪除「${item.name}」嗎？`)) return;

  state.items = state.items.filter((it) => it.id !== id);
  pushLocalLog(item.name, '刪除');
  saveState(state);

  if (isValidAppsScriptUrl(config.apiUrl)) {
    queueManager.enqueue('delete', { id, actor: config.actor || '我' }, `刪除 ${item.name}`);
    triggerCloudFlush({ silent: true });
  }

  closeModal();
  renderAll();
  showToast(`已刪除「${item.name}」`);
}

function performRestock(entries) {
  if (!entries.length) {
    showToast('請至少勾選一項要補貨的品項');
    return;
  }

  const now = new Date().toISOString();
  const actor = config.actor || '我';
  const validEntries = [];

  entries.forEach(({ id, addQty }) => {
    const item = state.items.find((it) => it.id === id);
    const add = toNonNegNumber(addQty, 0);
    if (!item || add <= 0) return;

    item.quantity = roundQty(item.quantity + add);
    item.updatedBy = actor;
    item.updatedAt = now;
    pushLocalLog(item.name, `+${add}`);
    validEntries.push({ id, addQty: add });
  });

  if (validEntries.length === 0) {
    showToast('補貨數量需大於 0');
    return;
  }

  saveState(state);

  if (isValidAppsScriptUrl(config.apiUrl)) {
    queueManager.enqueue('restock', { entries: validEntries, actor }, `買齊補貨 (${validEntries.length} 項)`);
    triggerCloudFlush({ silent: true });
  }

  closeModal();
  renderAll();
  showToast(`已回填 ${validEntries.length} 項補貨庫存`);
}

function loadSampleItems() {
  const now = new Date().toISOString();
  const actor = config.actor || '我';
  const created = SAMPLE_ITEMS.map((raw) => ({
    id: generateId('ps'),
    ...raw,
    updatedBy: actor,
    updatedAt: now
  }));
  state.items = created;
  pushLocalLog(`載入範例清單 (${created.length} 項)`, '初始化');
  saveState(state);

  if (isValidAppsScriptUrl(config.apiUrl)) {
    queueManager.enqueue('syncImport', { mode: 'merge', items: created, actor }, '載入範例清單');
    triggerCloudFlush({ silent: true });
  }

  renderAll();
  showToast(`已載入 ${created.length} 項家庭常備範例`);
}

/* ==================== Backup Export / Import ==================== */

function handleExportJson() {
  const payload = createBackupPayload(state);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = buildBackupFilename(new Date());
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  state.lastBackupAt = new Date().toISOString();
  saveState(state);
  renderFooter();
  showToast(`已匯出 ${a.download}`);
}

function handleImportFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseBackupJson(String(reader.result || ''));
    if (!parsed.ok) {
      showToast(parsed.error);
      return;
    }
    ui.pendingImport = parsed;
    openModal(renderImportConfirmModal(parsed, isValidAppsScriptUrl(config.apiUrl)));
  };
  reader.onerror = () => showToast('讀取檔案失敗');
  reader.readAsText(file, 'utf-8');
}

/* ==================== Event Delegation ==================== */

function bindEvents() {
  els.headerAddBtn.addEventListener('click', () => openModal(renderItemFormModal(null)));
  els.cloudBtn.addEventListener('click', () => openModal(renderCloudSettingsModal(config, state.items.length)));
  els.footerCloudBtn.addEventListener('click', () => openModal(renderCloudSettingsModal(config, state.items.length)));
  els.exportBtn.addEventListener('click', handleExportJson);
  els.importBtn.addEventListener('click', () => {
    els.importInput.value = '';
    els.importInput.click();
  });
  els.importInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleImportFile(file);
  });

  // Backdrop click & Escape to close modal
  els.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === els.modalBackdrop) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.modalBackdrop.hidden) closeModal();
  });

  // Search input live filtering (preserve focus)
  els.appContent.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'search-input') {
      ui.searchQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderAll();
      const nextInput = document.getElementById('search-input');
      if (nextInput) {
        nextInput.focus();
        if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
      }
    }
  });

  // Global click delegation
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');

    if (action === 'select-actor') {
      const actor = btn.getAttribute('data-actor') || '我';
      config.actor = actor;
      saveConfig(config);
      renderAll();
      showToast(`已切換操作人為「${actor}」`);
    } else if (action === 'add-custom-actor') {
      const input = window.prompt('請輸入自訂操作人暱稱（例如：爸爸、姊姊）：', '');
      if (input && input.trim()) {
        const clean = input.trim().slice(0, 24);
        config.actor = clean;
        if (clean !== '我' && clean !== '媽媽' && !config.customActors.includes(clean)) {
          config.customActors = [...config.customActors, clean].slice(0, 6);
        }
        saveConfig(config);
        renderAll();
        showToast(`已切換操作人為「${clean}」`);
      }
    } else if (action === 'switch-tab') {
      ui.activeTab = btn.getAttribute('data-tab') || 'inventory';
      renderAll();
    } else if (action === 'filter-category') {
      ui.categoryFilter = btn.getAttribute('data-category') || '全部';
      renderAll();
    } else if (action === 'filter-status') {
      const target = btn.getAttribute('data-status') || 'all';
      ui.statusFilter = ui.statusFilter === target && target !== 'all' ? 'all' : target;
      renderAll();
    } else if (action === 'reset-filters') {
      ui.categoryFilter = '全部';
      ui.statusFilter = 'all';
      ui.searchQuery = '';
      renderAll();
    } else if (action === 'adjust-item') {
      const id = btn.getAttribute('data-id');
      const delta = Number(btn.getAttribute('data-delta'));
      if (id && Number.isFinite(delta)) performAdjust(id, delta);
    } else if (action === 'open-add-modal') {
      openModal(renderItemFormModal(null));
    } else if (action === 'open-edit-modal') {
      const id = btn.getAttribute('data-id');
      const item = state.items.find((it) => it.id === id);
      if (item) openModal(renderItemFormModal(item));
    } else if (action === 'delete-item') {
      const id = btn.getAttribute('data-id');
      if (id) performDelete(id);
    } else if (action === 'load-sample-items') {
      loadSampleItems();
    } else if (action === 'copy-restock-text') {
      const text = buildRestockPlainText(state.items);
      const ok = await copyTextToClipboard(text);
      showToast(ok ? '已複製待補貨純文字清單，可直接貼給家人' : '複製失敗，請手動選取下方預覽文字');
    } else if (action === 'open-single-restock') {
      const id = btn.getAttribute('data-id');
      const item = state.items.find((it) => it.id === id);
      if (item) openModal(renderRestockModal([item]));
    } else if (action === 'open-batch-restock') {
      const restockItems = state.items.filter(isNeedsRestock);
      if (restockItems.length > 0) openModal(renderRestockModal(restockItems));
    } else if (action === 'open-cloud-settings') {
      openModal(renderCloudSettingsModal(config, state.items.length));
    } else if (action === 'open-passcode-modal') {
      openModal(renderPasscodePromptModal());
    } else if (action === 'sync-now') {
      await syncPullFromCloud({ silent: false });
    } else if (action === 'retry-sync') {
      if (queueManager.getCount() > 0) {
        await triggerCloudFlush({ silent: false });
      } else {
        await syncPullFromCloud({ silent: false });
      }
    } else if (action === 'copy-family-link') {
      const targetActor = btn.getAttribute('data-actor') || '媽媽';
      const link = buildFamilyShareUrl(config, targetActor);
      const ok = await copyTextToClipboard(link);
      showToast(ok ? `已複製「${targetActor}」免設定專屬連結` : '複製失敗，請手動複製下方網址');
    } else if (action === 'push-local-to-cloud') {
      if (!window.confirm(`確定要將目前本機的 ${state.items.length} 項日用品合併推送到 Google Sheets 嗎？`)) return;
      queueManager.enqueue('syncImport', { mode: 'merge', items: state.items, actor: config.actor || '我' }, '推送本機清單至雲端');
      closeModal();
      renderAll();
      await triggerCloudFlush({ silent: false });
    } else if (action === 'disconnect-cloud') {
      if (!window.confirm('確定要解除綁定 Google Sheets 並切回純本機模式嗎？（本機資料會保留）')) return;
      config.apiUrl = '';
      config.accessKey = '';
      saveConfig(config);
      queueManager.clear();
      syncMeta.lastError = '';
      syncMeta.authError = false;
      closeModal();
      renderAll();
      showToast('已切換回純本機模式');
    } else if (action === 'pick-form-cat') {
      const val = btn.getAttribute('data-value');
      const hidden = document.getElementById('item-category-input');
      if (hidden && val) hidden.value = val;
      const wrap = document.getElementById('form-cat-chips');
      if (wrap) {
        wrap.querySelectorAll('.choice-chip').forEach((el) => {
          el.classList.toggle('is-selected', el.getAttribute('data-value') === val);
        });
      }
    } else if (action === 'pick-form-unit') {
      const val = btn.getAttribute('data-value');
      const input = document.getElementById('item-unit-input');
      if (input && val) input.value = val;
      const wrap = document.getElementById('form-unit-chips');
      if (wrap) {
        wrap.querySelectorAll('.choice-chip').forEach((el) => {
          el.classList.toggle('is-selected', el.getAttribute('data-value') === val);
        });
      }
    } else if (action === 'confirm-import') {
      const mode = btn.getAttribute('data-mode') || 'merge';
      if (!ui.pendingImport) return;
      const pushCloudBox = document.getElementById('import-push-cloud');
      const shouldPushCloud = Boolean(pushCloudBox && pushCloudBox.checked && isValidAppsScriptUrl(config.apiUrl));

      state = mergeImportedState(state, ui.pendingImport, mode);
      saveState(state);

      if (shouldPushCloud) {
        queueManager.enqueue('syncImport', {
          mode,
          items: state.items,
          actor: config.actor || '我'
        }, mode === 'replace' ? '覆蓋匯入至雲端' : '合併匯入至雲端');
      }

      closeModal();
      renderAll();
      showToast(mode === 'replace' ? '已覆蓋匯入備份資料' : '已合併匯入備份資料');

      if (shouldPushCloud) {
        await triggerCloudFlush({ silent: false });
      }
    } else if (action === 'close-modal') {
      closeModal();
    }
  });

  // Modal Form Submissions
  els.modalSheet.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;

    if (form.id === 'item-form') {
      const mode = form.getAttribute('data-mode') || 'create';
      const id = form.getAttribute('data-id') || '';
      performCreateOrUpdate(mode, new FormData(form), id);
    } else if (form.id === 'restock-form') {
      const checked = Array.from(form.querySelectorAll('input[name="restock_checked"]:checked'));
      const entries = checked.map((cb) => {
        const id = cb.value;
        const qtyInput = form.querySelector(`[data-restock-qty="${CSS.escape(id)}"]`);
        return {
          id,
          addQty: qtyInput ? Number(qtyInput.value) : getSuggestedRestockAdd(state.items.find((it) => it.id === id))
        };
      });
      performRestock(entries);
    } else if (form.id === 'cloud-config-form') {
      const fd = new FormData(form);
      const rawUrl = String(fd.get('apiUrl') || '').trim();
      const rawKey = String(fd.get('accessKey') || '').trim();

      if (rawUrl && !isValidAppsScriptUrl(rawUrl)) {
        showToast('請輸入有效的 https:// Apps Script 網址');
        return;
      }

      config.apiUrl = rawUrl;
      config.accessKey = rawKey;
      saveConfig(config);
      syncMeta.authError = false;
      syncMeta.lastError = '';
      closeModal();
      renderAll();

      if (rawUrl) {
        await syncPullFromCloud({ silent: false });
      } else {
        showToast('已儲存設定（本機模式）');
      }
    } else if (form.id === 'passcode-form') {
      const fd = new FormData(form);
      config.accessKey = String(fd.get('accessKey') || '').trim();
      saveConfig(config);
      syncMeta.authError = false;
      syncMeta.lastError = '';
      closeModal();
      if (queueManager.getCount() > 0) {
        await triggerCloudFlush({ silent: false });
      } else {
        await syncPullFromCloud({ silent: false });
      }
    }
  });

  // Auto-flush pending queue when network reconnects
  window.addEventListener('online', () => {
    if (isValidAppsScriptUrl(config.apiUrl) && queueManager.getCount() > 0) {
      showToast('已恢復連線，正在同步暫存操作…');
      triggerCloudFlush({ silent: false });
    }
  });
}

/* ==================== Bootstrap ==================== */

function init() {
  initTheme();

  // 解析媽媽免設定專屬連結（?api=...&key=...&actor=...）
  const absorbed = absorbUrlConfigParams(config);
  if (absorbed.changed) {
    config = absorbed.config;
    saveConfig(config);
    showToast(`已自動套用家庭同步設定（目前操作人：${config.actor}）`);
  }

  bindEvents();
  renderAll();

  if (isValidAppsScriptUrl(config.apiUrl)) {
    syncPullFromCloud({ silent: true });
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

init();
