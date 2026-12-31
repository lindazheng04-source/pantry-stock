// Pure HTML Rendering Templates for Pantry Stock (All dynamic strings escaped)
import { CATEGORIES, DEFAULT_ACTORS, UNIT_PRESETS } from './constants.js';
import {
  buildRestockPlainText,
  formatRelativeTime,
  getItemStatus,
  getStatusLabel,
  getSuggestedRestockAdd,
  isNeedsRestock
} from './storage.js';
import { buildFamilyShareUrl, isValidAppsScriptUrl } from './sync.js';

export function escapeHtml(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ICONS = {
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="square"><path d="M20 11a8 8 0 1 0 2 5.3"/><path d="M20 4v7h-7"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="square"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"><path d="M4 20h4.5L19 9.5 14.5 5 4 15.5V20z"/><path d="M12.5 7l4.5 4.5"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"><rect x="9" y="9" width="11" height="11"/><path d="M5 15H4V4h11v1"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M19 14.5A7.2 7.2 0 0 1 9.5 5a7.2 7.2 0 1 0 9.5 9.5z"/></svg>'
};

export function getThemeIcon(isDark) {
  return isDark ? ICONS.moon : ICONS.sun;
}

export function renderActorBar(config, syncMeta) {
  const actors = [...DEFAULT_ACTORS, ...(config.customActors || [])];
  const uniqueActors = Array.from(new Set(actors));
  const chips = uniqueActors
    .map((name) => {
      const active = config.actor === name ? ' is-active' : '';
      return `<button type="button" class="actor-chip${active}" data-action="select-actor" data-actor="${escapeHtml(name)}">${escapeHtml(name)}</button>`;
    })
    .join('');

  const syncBtnHtml = isValidAppsScriptUrl(config.apiUrl)
    ? `<button type="button" class="refresh-mini-btn" data-action="sync-now" ${syncMeta.isSyncing ? 'disabled' : ''}>
         ${ICONS.refresh}
         <span>${syncMeta.isSyncing ? '同步中…' : '立即同步'}</span>
       </button>`
    : `<button type="button" class="refresh-mini-btn" data-action="open-cloud-settings">
         <span>綁定 Google Sheets →</span>
       </button>`;

  return `
    <div class="actor-group">
      <span class="actor-label">操作人</span>
      ${chips}
      <button type="button" class="actor-chip" data-action="add-custom-actor">+ 自訂</button>
    </div>
    ${syncBtnHtml}
  `;
}

export function renderNavTabs(activeTab, restockCount) {
  const badge = restockCount > 0 ? `<span class="tab-badge">${restockCount}</span>` : '';
  return `
    <button type="button" class="nav-tab${activeTab === 'inventory' ? ' is-active' : ''}" data-action="switch-tab" data-tab="inventory">
      <span>庫存總覽</span>
    </button>
    <button type="button" class="nav-tab${activeTab === 'restock' ? ' is-active' : ''}" data-action="switch-tab" data-tab="restock">
      <span>待補貨清單</span>${badge}
    </button>
    <button type="button" class="nav-tab${activeTab === 'logs' ? ' is-active' : ''}" data-action="switch-tab" data-tab="logs">
      <span>異動紀錄</span>
    </button>
  `;
}

export function renderSyncBanner(syncMeta, pendingCount, config) {
  const hasCloud = isValidAppsScriptUrl(config.apiUrl);
  if (!hasCloud) return '';

  if (syncMeta.authError) {
    return `
      <div class="sync-banner is-error" role="alert">
        <div class="sync-banner-text">
          <span>通行碼驗證未通過，${pendingCount > 0 ? `尚有 ${pendingCount} 筆變更安全保留於本機。` : '請輸入正確的存取金鑰。'}</span>
        </div>
        <div class="sync-banner-actions">
          <button type="button" class="btn btn-xs btn-danger" data-action="open-passcode-modal">輸入通行碼</button>
        </div>
      </div>
    `;
  }

  if (pendingCount > 0 || syncMeta.lastError) {
    const isErr = Boolean(syncMeta.lastError);
    const msg = pendingCount > 0
      ? `有 ${pendingCount} 筆操作待同步至 Google Sheets${syncMeta.lastError ? `（${syncMeta.lastError}）` : '（離線暫存中，不會遺失）'}`
      : `雲端同步失敗：${syncMeta.lastError}`;
    return `
      <div class="sync-banner${isErr ? ' is-error' : ''}" role="status">
        <div class="sync-banner-text">
          <span>${escapeHtml(msg)}</span>
        </div>
        <div class="sync-banner-actions">
          <button type="button" class="btn btn-xs btn-secondary" data-action="retry-sync" ${syncMeta.isSyncing ? 'disabled' : ''}>
            ${syncMeta.isSyncing ? '重試中…' : '立即重試'}
          </button>
        </div>
      </div>
    `;
  }

  return '';
}

export function renderInventoryView(state, ui) {
  const items = state.items || [];
  const counts = { all: items.length, empty: 0, low: 0, ok: 0 };
  const catCounts = { 全部: items.length };
  CATEGORIES.forEach((c) => { catCounts[c] = 0; });

  items.forEach((item) => {
    const st = getItemStatus(item);
    counts[st] += 1;
    if (catCounts[item.category] !== undefined) {
      catCounts[item.category] += 1;
    }
  });

  const summaryHtml = `
    <section class="summary-grid" aria-label="庫存狀態統計">
      <button type="button" class="summary-card${ui.statusFilter === 'all' ? ' is-selected' : ''}" data-action="filter-status" data-status="all">
        <span class="summary-label">全部品項</span>
        <span class="summary-value">${counts.all}</span>
      </button>
      <button type="button" class="summary-card is-empty${ui.statusFilter === 'empty' ? ' is-selected' : ''}" data-action="filter-status" data-status="empty">
        <span class="summary-label"><span class="status-dot status-empty"></span>見底</span>
        <span class="summary-value">${counts.empty}</span>
      </button>
      <button type="button" class="summary-card is-low${ui.statusFilter === 'low' ? ' is-selected' : ''}" data-action="filter-status" data-status="low">
        <span class="summary-label"><span class="status-dot status-low"></span>偏少</span>
        <span class="summary-value">${counts.low}</span>
      </button>
      <button type="button" class="summary-card is-ok${ui.statusFilter === 'ok' ? ' is-selected' : ''}" data-action="filter-status" data-status="ok">
        <span class="summary-label"><span class="status-dot status-ok"></span>充足</span>
        <span class="summary-value">${counts.ok}</span>
      </button>
    </section>
  `;

  const catOptions = ['全部', ...CATEGORIES];
  const catPillsHtml = catOptions
    .map((cat) => {
      const active = ui.categoryFilter === cat ? ' is-active' : '';
      return `
        <button type="button" class="cat-pill${active}" data-action="filter-category" data-category="${escapeHtml(cat)}">
          <span>${escapeHtml(cat)}</span>
          <span class="cat-pill-count">${catCounts[cat] || 0}</span>
        </button>
      `;
    })
    .join('');

  const filterBarHtml = `
    <section class="filter-bar" aria-label="分類篩選與搜尋">
      <div class="category-pills">${catPillsHtml}</div>
      <div class="search-box">
        <span class="search-icon" aria-hidden="true">${ICONS.search}</span>
        <input type="search" class="search-input" id="search-input" placeholder="搜尋品項…" value="${escapeHtml(ui.searchQuery || '')}" aria-label="搜尋品項">
      </div>
    </section>
  `;

  if (items.length === 0) {
    return `
      ${summaryHtml}
      ${filterBarHtml}
      <div class="empty-state">
        <h2 class="empty-state-title">目前還沒有日用品紀錄</h2>
        <p class="empty-state-desc">可以先新增第一項常備日用品，或載入常見家庭範例清單快速開始，之後隨時綁定 Google Sheets 與家人同步。</p>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-primary" data-action="open-add-modal">新增第一個品項</button>
          <button type="button" class="btn btn-secondary" data-action="load-sample-items">載入家庭常備範例</button>
        </div>
      </div>
    `;
  }

  const q = (ui.searchQuery || '').trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (ui.categoryFilter !== '全部' && item.category !== ui.categoryFilter) return false;
    if (ui.statusFilter !== 'all' && getItemStatus(item) !== ui.statusFilter) return false;
    if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) return false;
    return true;
  });

  if (filtered.length === 0) {
    return `
      ${summaryHtml}
      ${filterBarHtml}
      <div class="empty-state">
        <h2 class="empty-state-title">沒有符合條件的品項</h2>
        <p class="empty-state-desc">試著切換分類、狀態篩選或清除搜尋關鍵字。</p>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-secondary" data-action="reset-filters">重設篩選</button>
        </div>
      </div>
    `;
  }

  // 依狀態緊急度排序：見底 -> 偏少 -> 充足，同狀態依名稱排序
  const statusWeight = { empty: 0, low: 1, ok: 2 };
  const sortItems = (list) => [...list].sort((a, b) => {
    const wa = statusWeight[getItemStatus(a)];
    const wb = statusWeight[getItemStatus(b)];
    if (wa !== wb) return wa - wb;
    return a.name.localeCompare(b.name, 'zh-Hant');
  });

  const groupsToRender = ui.categoryFilter === '全部'
    ? CATEGORIES.map((cat) => ({
      cat,
      items: sortItems(filtered.filter((it) => it.category === cat))
    })).filter((g) => g.items.length > 0)
    : [{ cat: ui.categoryFilter, items: sortItems(filtered) }];

  const sectionsHtml = groupsToRender
    .map((group) => `
      <section class="category-group">
        <div class="category-heading">
          <h2 class="category-title">${escapeHtml(group.cat)}</h2>
          <span class="category-meta">${group.items.length} 項</span>
        </div>
        <div class="item-list">
          ${group.items.map(renderItemRow).join('')}
        </div>
      </section>
    `)
    .join('');

  return `${summaryHtml}${filterBarHtml}${sectionsHtml}`;
}

function renderItemRow(item) {
  const status = getItemStatus(item);
  const statusText = getStatusLabel(status);
  const restockFlag = isNeedsRestock(item) ? '<span class="restock-flag">待補貨</span>' : '';
  const updatedTime = formatRelativeTime(item.updatedAt);
  const updatedMeta = item.updatedBy
    ? `${escapeHtml(item.updatedBy)}${updatedTime ? ` · ${escapeHtml(updatedTime)}` : ''}`
    : (updatedTime ? escapeHtml(updatedTime) : '尚未更新');

  return `
    <article class="item-card status-${status}" data-item-id="${escapeHtml(item.id)}">
      <div class="item-info">
        <div class="item-title-row">
          <h3 class="item-name">${escapeHtml(item.name)}</h3>
          <span class="status-badge status-${status}">
            <span class="status-dot status-${status}" aria-hidden="true"></span>
            <span>${statusText}</span>
          </span>
          ${restockFlag}
        </div>
        <div class="item-meta-row">
          <span>安全線：${item.minThreshold} ${escapeHtml(item.unit)}</span>
          <span>・</span>
          <span>最後更新：${updatedMeta}</span>
        </div>
      </div>

      <div class="item-controls">
        <div class="stepper" role="group" aria-label="${escapeHtml(item.name)} 數量調整">
          <button type="button" class="step-btn" data-action="adjust-item" data-id="${escapeHtml(item.id)}" data-delta="-1" ${item.quantity <= 0 ? 'disabled' : ''} aria-label="減少 1 ${escapeHtml(item.unit)}">−1</button>
          <div class="step-qty" aria-live="polite">
            <span class="step-qty-num">${item.quantity}</span>
            <span class="step-qty-unit">${escapeHtml(item.unit)}</span>
          </div>
          <button type="button" class="step-btn" data-action="adjust-item" data-id="${escapeHtml(item.id)}" data-delta="1" aria-label="增加 1 ${escapeHtml(item.unit)}">+1</button>
        </div>
        <button type="button" class="edit-icon-btn" data-action="open-edit-modal" data-id="${escapeHtml(item.id)}" aria-label="編輯 ${escapeHtml(item.name)}" title="編輯品項">
          ${ICONS.edit}
        </button>
      </div>
    </article>
  `;
}

export function renderRestockView(state) {
  const restockItems = (state.items || [])
    .filter(isNeedsRestock)
    .sort((a, b) => {
      const wa = getItemStatus(a) === 'empty' ? 0 : 1;
      const wb = getItemStatus(b) === 'empty' ? 0 : 1;
      if (wa !== wb) return wa - wb;
      return a.category.localeCompare(b.category, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant');
    });

  if (restockItems.length === 0) {
    return `
      <div class="empty-state">
        <h2 class="empty-state-title">目前沒有待補貨品項</h2>
        <p class="empty-state-desc">所有日用品都在安全庫存線之上，安心度日。</p>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-secondary" data-action="switch-tab" data-tab="inventory">回到庫存總覽</button>
        </div>
      </div>
    `;
  }

  const emptyCount = restockItems.filter((it) => getItemStatus(it) === 'empty').length;
  const lowCount = restockItems.length - emptyCount;
  const plainText = buildRestockPlainText(state.items);

  const rowsHtml = restockItems
    .map((item) => {
      const status = getItemStatus(item);
      const addSuggested = getSuggestedRestockAdd(item);
      return `
        <article class="restock-row status-${status}">
          <div class="item-info">
            <div class="item-title-row">
              <h3 class="item-name">${escapeHtml(item.name)}</h3>
              <span class="status-badge status-${status}">
                <span class="status-dot status-${status}" aria-hidden="true"></span>
                <span>${getStatusLabel(status)}</span>
              </span>
            </div>
            <div class="item-meta-row">
              <span>${escapeHtml(item.category)}</span>
              <span>・</span>
              <span>剩餘 ${item.quantity} ${escapeHtml(item.unit)}（安全線 ${item.minThreshold} ${escapeHtml(item.unit)}）</span>
            </div>
          </div>
          <button type="button" class="btn btn-soft btn-sm" data-action="open-single-restock" data-id="${escapeHtml(item.id)}">
            ${ICONS.check}
            <span>買齊補貨 (+${addSuggested}${escapeHtml(item.unit)})</span>
          </button>
        </article>
      `;
    })
    .join('');

  return `
    <section class="restock-toolbar">
      <div class="restock-summary-text">
        <h2 class="restock-heading">待補貨共 ${restockItems.length} 項</h2>
        <p class="restock-sub">見底 ${emptyCount} 項・偏少 ${lowCount} 項</p>
      </div>
      <div class="restock-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-action="copy-restock-text">
          ${ICONS.copy}
          <span>一鍵複製純文字清單</span>
        </button>
        <button type="button" class="btn btn-primary btn-sm" data-action="open-batch-restock">
          ${ICONS.check}
          <span>買齊批量回填</span>
        </button>
      </div>
    </section>

    <div class="item-list">
      ${rowsHtml}
    </div>

    <section class="restock-preview-box" aria-label="純文字清單預覽">
      <p class="restock-preview-title">純文字清單預覽（可直接貼到 LINE 群組或傳給媽媽）</p>
      <pre class="restock-preview-pre">${escapeHtml(plainText)}</pre>
    </section>
  `;
}

export function renderLogsView(state, config, syncMeta) {
  const logs = state.logs || [];
  const refreshBtn = isValidAppsScriptUrl(config.apiUrl)
    ? `<button type="button" class="btn btn-secondary btn-xs" data-action="sync-now" ${syncMeta.isSyncing ? 'disabled' : ''}>重新抓取雲端紀錄</button>`
    : '';

  if (logs.length === 0) {
    return `
      <div class="empty-state">
        <h2 class="empty-state-title">尚無異動紀錄</h2>
        <p class="empty-state-desc">進行 -1、+1、新增或買齊補貨後，系統會在這裡精簡記錄時間、品項、異動量與操作人。</p>
      </div>
    `;
  }

  const rows = logs
    .map((log) => {
      const d = String(log.delta || '');
      const cls = d.startsWith('+') ? ' is-plus' : (d.startsWith('-') ? ' is-minus' : '');
      return `
        <li class="log-row">
          <div class="log-main">
            <span class="log-item-name">${escapeHtml(log.itemName)}</span>
            <div class="log-meta">
              <span class="log-actor">${escapeHtml(log.actor || '我')}</span>
              <span>${escapeHtml(formatRelativeTime(log.timestamp))}</span>
            </div>
          </div>
          <span class="log-delta${cls}">${escapeHtml(d)}</span>
        </li>
      `;
    })
    .join('');

  return `
    <section class="logs-card">
      <div class="logs-header">
        <h2 class="logs-title">最近異動紀錄（最多顯示 ${logs.length} 筆）</h2>
        ${refreshBtn}
      </div>
      <ul class="logs-list">${rows}</ul>
    </section>
  `;
}

/* ==================== Modals ==================== */

export function renderItemFormModal(item = null) {
  const isEdit = Boolean(item);
  const name = isEdit ? item.name : '';
  const category = isEdit ? item.category : CATEGORIES[0];
  const quantity = isEdit ? item.quantity : 1;
  const unit = isEdit ? item.unit : '包';
  const minThreshold = isEdit ? item.minThreshold : 1;

  const catChips = CATEGORIES.map((c) => `
    <button type="button" class="choice-chip${c === category ? ' is-selected' : ''}" data-action="pick-form-cat" data-value="${escapeHtml(c)}">${escapeHtml(c)}</button>
  `).join('');

  const unitChips = UNIT_PRESETS.map((u) => `
    <button type="button" class="choice-chip${u === unit ? ' is-selected' : ''}" data-action="pick-form-unit" data-value="${escapeHtml(u)}">${escapeHtml(u)}</button>
  `).join('');

  return `
    <div class="modal-header">
      <h2 class="modal-title" id="modal-title">${isEdit ? '編輯品項' : '新增日用品'}</h2>
      <button type="button" class="modal-close" data-action="close-modal" aria-label="關閉">&times;</button>
    </div>

    <form id="item-form" class="form-stack" data-mode="${isEdit ? 'edit' : 'create'}" data-id="${isEdit ? escapeHtml(item.id) : ''}">
      <div class="field">
        <label class="field-label" for="item-name-input">品項名稱</label>
        <input type="text" id="item-name-input" name="name" class="input" required maxlength="80" placeholder="例如：抽取式衛生紙、洗碗精" value="${escapeHtml(name)}">
      </div>

      <div class="field">
        <span class="field-label">分類</span>
        <input type="hidden" id="item-category-input" name="category" value="${escapeHtml(category)}">
        <div class="chip-row" id="form-cat-chips">${catChips}</div>
      </div>

      <div class="field-row">
        <div class="field">
          <label class="field-label" for="item-qty-input">目前數量</label>
          <input type="number" id="item-qty-input" name="quantity" class="input" min="0" step="any" required value="${quantity}">
        </div>
        <div class="field">
          <label class="field-label" for="item-min-input">安全庫存線</label>
          <input type="number" id="item-min-input" name="minThreshold" class="input" min="0" step="any" required value="${minThreshold}">
        </div>
      </div>
      <p class="field-hint">目前數量低於或等於安全庫存線時，會自動標記「偏少／待補貨」；歸零則標記「見底」。</p>

      <div class="field">
        <label class="field-label" for="item-unit-input">單位</label>
        <input type="text" id="item-unit-input" name="unit" class="input" required maxlength="12" placeholder="卷、瓶、包、盒…" value="${escapeHtml(unit)}">
        <div class="chip-row" id="form-unit-chips">${unitChips}</div>
      </div>

      <div class="modal-footer">
        ${isEdit ? `<button type="button" class="btn btn-danger btn-sm" data-action="delete-item" data-id="${escapeHtml(item.id)}">刪除品項</button>` : '<span></span>'}
        <div class="modal-footer-right">
          <button type="button" class="btn btn-secondary btn-sm" data-action="close-modal">取消</button>
          <button type="submit" class="btn btn-primary btn-sm">${isEdit ? '儲存變更' : '加入清單'}</button>
        </div>
      </div>
    </form>
  `;
}

export function renderRestockModal(targetItems) {
  const isSingle = targetItems.length === 1;
  const rows = targetItems
    .map((item) => {
      const add = getSuggestedRestockAdd(item);
      return `
        <div class="batch-row">
          <input type="checkbox" class="batch-check" name="restock_checked" value="${escapeHtml(item.id)}" checked aria-label="勾選 ${escapeHtml(item.name)}">
          <div class="batch-item-meta">
            <span class="batch-item-name">${escapeHtml(item.name)}</span>
            <span class="batch-item-sub">目前 ${item.quantity} ${escapeHtml(item.unit)}（安全線 ${item.minThreshold}）</span>
          </div>
          <label class="batch-qty-wrap">
            <span>補</span>
            <input type="number" class="batch-qty-input" data-restock-qty="${escapeHtml(item.id)}" min="1" step="any" value="${add}" aria-label="${escapeHtml(item.name)} 補貨數量">
            <span>${escapeHtml(item.unit)}</span>
          </label>
        </div>
      `;
    })
    .join('');

  return `
    <div class="modal-header">
      <h2 class="modal-title" id="modal-title">${isSingle ? `買齊補貨：${escapeHtml(targetItems[0].name)}` : '買齊批量回填'}</h2>
      <button type="button" class="modal-close" data-action="close-modal" aria-label="關閉">&times;</button>
    </div>

    <form id="restock-form" class="form-stack">
      <p class="field-hint">確認本次買回來的數量，送出後會直接加回庫存並記一筆異動紀錄。</p>
      <div class="batch-list">${rows}</div>
      <div class="modal-footer">
        <span></span>
        <div class="modal-footer-right">
          <button type="button" class="btn btn-secondary btn-sm" data-action="close-modal">取消</button>
          <button type="submit" class="btn btn-primary btn-sm">確認回填庫存</button>
        </div>
      </div>
    </form>
  `;
}

export function renderCloudSettingsModal(config, itemCount) {
  const hasUrl = isValidAppsScriptUrl(config.apiUrl);
  const momUrl = hasUrl ? buildFamilyShareUrl(config, '媽媽') : '';

  return `
    <div class="modal-header">
      <h2 class="modal-title" id="modal-title">Google Sheets 雲端同步設定</h2>
      <button type="button" class="modal-close" data-action="close-modal" aria-label="關閉">&times;</button>
    </div>

    <form id="cloud-config-form" class="form-stack">
      <div class="field">
        <label class="field-label" for="cloud-url-input">Apps Script 網頁應用程式網址（Web App URL）</label>
        <input type="url" id="cloud-url-input" name="apiUrl" class="input" placeholder="https://script.google.com/macros/s/.../exec" value="${escapeHtml(config.apiUrl || '')}">
        <p class="field-hint">留空即維持純本機離線模式；貼上後會自動啟用雲端同步。</p>
      </div>

      <div class="field">
        <label class="field-label" for="cloud-key-input">簡易通行碼 / Passcode（選填）</label>
        <input type="password" id="cloud-key-input" name="accessKey" class="input" autocomplete="off" placeholder="若 Code.gs 未設定通行碼可留空" value="${escapeHtml(config.accessKey || '')}">
        <p class="field-hint">僅存於本機瀏覽器 localStorage，避免連結意外外流被路人修改。</p>
      </div>

      <div class="modal-footer" style="border-top: none; padding-top: 0;">
        ${hasUrl ? '<button type="button" class="btn btn-danger btn-xs" data-action="disconnect-cloud">解除綁定</button>' : '<span></span>'}
        <div class="modal-footer-right">
          <button type="button" class="btn btn-secondary btn-sm" data-action="close-modal">關閉</button>
          <button type="submit" class="btn btn-primary btn-sm">儲存並立即同步</button>
        </div>
      </div>
    </form>

    ${hasUrl ? `
      <div class="share-box">
        <p class="share-box-title">分享給家人（免登入 Google 帳號、免手動貼設定）</p>
        <p class="share-box-desc">點下方按鈕複製專屬連結貼給媽媽，她在手機點開後會自動存入同步網址、通行碼並切換身分為「媽媽」。</p>
        <div class="share-actions">
          <button type="button" class="btn btn-primary btn-xs" data-action="copy-family-link" data-actor="媽媽">複製「媽媽」專屬連結</button>
          <button type="button" class="btn btn-secondary btn-xs" data-action="copy-family-link" data-actor="我">複製「我」專屬連結</button>
          ${itemCount > 0 ? '<button type="button" class="btn btn-soft btn-xs" data-action="push-local-to-cloud">將本機資料推送至 Sheets</button>' : ''}
        </div>
        <input type="text" class="input" readonly value="${escapeHtml(momUrl)}" aria-label="媽媽專屬連結預覽" style="height: 32px; font-size: 0.75rem; font-family: var(--font-mono);">
      </div>
    ` : ''}

    <div class="info-box">
      <strong>快速建立步驟：</strong><br>
      1. 開一份新的 Google 試算表 → 點「擴充功能 → Apps Script」。<br>
      2. 貼入本專案 <code>apps-script/Code.gs</code> 並執行一次 <code>setupSheets</code>（自動建立 <code>Items</code> 與 <code>Logs</code> 工作表）。<br>
      3. 右上角「部署 → 新增部署 → 網頁應用程式」，執行身分選「我」、誰可以存取選「所有人」，複製 <code>/exec</code> 網址貼到上方即可。
    </div>
  `;
}

export function renderPasscodePromptModal() {
  return `
    <div class="modal-header">
      <h2 class="modal-title" id="modal-title">請輸入存取通行碼</h2>
      <button type="button" class="modal-close" data-action="close-modal" aria-label="關閉">&times;</button>
    </div>

    <form id="passcode-form" class="form-stack">
      <p class="field-hint">此 Google Sheets 庫存已啟用簡易通行碼保護，輸入一次後會自動存於本機瀏覽器，下次開啟免再輸入。</p>
      <div class="field">
        <label class="field-label" for="passcode-prompt-input">通行碼（Passcode）</label>
        <input type="password" id="passcode-prompt-input" name="accessKey" class="input" required autocomplete="off" placeholder="輸入家庭通行碼">
      </div>
      <div class="modal-footer">
        <span></span>
        <div class="modal-footer-right">
          <button type="button" class="btn btn-secondary btn-sm" data-action="close-modal">稍後</button>
          <button type="submit" class="btn btn-primary btn-sm">確認並重試同步</button>
        </div>
      </div>
    </form>
  `;
}

export function renderImportConfirmModal(parsed, hasCloud) {
  return `
    <div class="modal-header">
      <h2 class="modal-title" id="modal-title">匯入 JSON 備份</h2>
      <button type="button" class="modal-close" data-action="close-modal" aria-label="關閉">&times;</button>
    </div>

    <div class="form-stack">
      <div class="info-box">
        讀取到 <strong>${parsed.items.length} 項日用品</strong>${parsed.logs.length ? `與 ${parsed.logs.length} 筆異動紀錄` : ''}。請選擇匯入方式：
      </div>

      ${hasCloud ? `
        <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; color:var(--ink-secondary); cursor:pointer;">
          <input type="checkbox" id="import-push-cloud" checked style="width:16px; height:16px; accent-color:var(--accent-green);">
          <span>同時同步回寫至 Google Sheets</span>
        </label>
      ` : ''}

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary btn-sm" data-action="close-modal">取消</button>
        <div class="modal-footer-right">
          <button type="button" class="btn btn-soft btn-sm" data-action="confirm-import" data-mode="merge">合併匯入</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="confirm-import" data-mode="replace">覆蓋現有資料</button>
        </div>
      </div>
    </div>
  `;
}
