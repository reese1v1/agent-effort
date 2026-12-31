import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type {
  ConversationDetailPayload,
  DashboardPayload,
  DimensionMultipliers,
  PluginSettings,
  PresetId,
} from '../src/types.ts';
import { DIM_COLORS, esc, fmtMin, renderDailyChart, renderShareBar } from './charts.ts';

interface ToolPayload {
  view?: 'conversation' | 'global';
  dashboard?: DashboardPayload;
  conversation?: ConversationDetailPayload | null;
}

interface ToolInputHint {
  conversationId?: string;
  view?: 'conversation' | 'global';
  rangeDays?: 1 | 7 | 30 | 0;
}

const RANGES: Array<{ id: 1 | 7 | 30 | 0; label: string }> = [
  { id: 1, label: '24h' },
  { id: 7, label: '7天' },
  { id: 30, label: '30天' },
  { id: 0, label: '全部' },
];

const ICONS = {
  clock: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  grid: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>`,
  search: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  back: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>`,
  refresh: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
  sliders: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2.5" fill="var(--ae-bg)"/><circle cx="15" cy="17" r="2.5" fill="var(--ae-bg)"/></svg>`,
  download: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>`,
  chevron: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`,
  arrowDown: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="m6 13 6 6 6-6"/></svg>`,
} as const;

const state: {
  view: 'conversation' | 'global';
  mobilePane: 'list' | 'detail';
  rangeDays: 1 | 7 | 30 | 0;
  dashboard: DashboardPayload | null;
  conversation: ConversationDetailPayload | null;
  missingConversationId: string | null;
  expandedTurns: Set<number>;
  showSettings: boolean;
  hideZeroTurns: boolean;
  searchQuery: string;
  sortBy: 'updatedAt' | 'totalMin';
  sortDir: 'desc' | 'asc';
  busy: boolean;
  toast: string;
  bootError: string;
  exportModalJson: string | null;
} = {
  view: 'global',
  mobilePane: 'detail',
  rangeDays: 7,
  dashboard: null,
  conversation: null,
  missingConversationId: null,
  expandedTurns: new Set(),
  showSettings: false,
  hideZeroTurns: true,
  searchQuery: '',
  sortBy: 'updatedAt',
  sortDir: 'desc',
  busy: false,
  toast: '',
  bootError: '',
  exportModalJson: null,
};

const app = new App({ name: 'Agent Effort', version: '0.1.0' }, {});
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let pendingToolInput: ToolInputHint = {};
let gotToolResult = false;
let dashboardReqSeq = 0;
let convReqSeq = 0;
let settingsReqSeq = 0;
let pendingMultipliers: DimensionMultipliers | null = null;
let activeSliderDim: keyof DimensionMultipliers | null = null;
let deferredRender = false;

function fmtSec(sec: number): string {
  if (sec < 60) return `${Math.max(0, Math.round(sec))}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${s}s`;
}

function fmtShort(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0m';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  if (minutes < 480) return `${(minutes / 60).toFixed(1)}h`;
  return `${(minutes / 480).toFixed(1)}d`;
}

function fmtShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}

const RMB_INT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
const RMB_DEC = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function activeDailyRate(settings: PluginSettings | null = currentSettings()): number {
  if (!settings) return 1000;
  return settings.dailyRates?.[settings.activePreset] ?? 1000;
}

function fmtCost(minutes: number, dailyRate: number): string {
  if (!Number.isFinite(minutes) || !Number.isFinite(dailyRate) || minutes <= 0 || dailyRate <= 0) {
    return '¥0';
  }
  const amount = (minutes / 480) * dailyRate;
  if (amount > 0 && amount < 10) {
    return `¥${RMB_DEC.format(amount)}`;
  }
  return `¥${RMB_INT.format(Math.round(amount))}`;
}

function renderSalaryStrip(totalMin: number, minMin: number, maxMin: number): string {
  const settings = currentSettings();
  if (!settings || !settings.showSalaryEstimate) return '';
  const rate = activeDailyRate(settings);
  const preset = (state.dashboard?.presets ?? state.conversation?.presets ?? []).find(
    (p) => p.id === settings.activePreset,
  );
  const tierLabel = preset ? preset.label : '当前档位';
  return `
    <div class="salary-strip">
      <div class="salary-main">
        <span class="salary-label">等价工资</span>
        <span class="salary-value num">${fmtCost(totalMin, rate)}</span>
        <span class="salary-range num">${fmtCost(minMin, rate)} – ${fmtCost(maxMin, rate)}</span>
      </div>
      <button class="salary-rate-btn num" type="button" data-open-rates="1" title="点击修改各级别日薪">
        ${esc(tierLabel)} ¥${RMB_INT.format(rate)}/天 · 调整
      </button>
    </div>
  `;
}

function applyTheme(theme: 'light' | 'dark'): void {
  applyDocumentTheme(theme);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

function currentSettings(): PluginSettings | null {
  return state.dashboard?.settings ?? state.conversation?.settings ?? null;
}

function sidebarConversations(): Array<{
  id: string;
  title: string;
  updatedAt: string;
  turnCount: number;
  totalMin: number;
}> {
  if (state.conversation?.availableConversations?.length) {
    return state.conversation.availableConversations;
  }
  if (state.dashboard?.conversations?.length) {
    return state.dashboard.conversations.map((c) => ({
      id: c.id,
      title: c.title,
      updatedAt: c.updatedAt,
      turnCount: c.turnCount,
      totalMin: c.totalMin,
    }));
  }
  return [];
}

function filteredConversations() {
  const all = sidebarConversations();
  const q = state.searchQuery.trim().toLowerCase();
  const zeroCount = all.filter((c) => c.turnCount === 0).length;
  const dir = state.sortDir === 'asc' ? 1 : -1;
  const items = all
    .filter((c) => {
      if (state.hideZeroTurns && c.turnCount === 0) return false;
      if (q && !c.title.toLowerCase().includes(q) && !c.id.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => {
      if (state.sortBy === 'totalMin') {
        const diff = a.totalMin - b.totalMin;
        if (Math.abs(diff) > 0.001) return diff * dir;
      }
      const ta = Date.parse(a.updatedAt);
      const tb = Date.parse(b.updatedAt);
      const va = Number.isFinite(ta) ? ta : 0;
      const vb = Number.isFinite(tb) ? tb : 0;
      return (va - vb) * dir;
    });
  return { items, zeroCount };
}

function syncToastDom(): void {
  const existing = document.querySelector('.toast');
  if (!state.toast) {
    existing?.remove();
    return;
  }
  if (existing) {
    existing.textContent = state.toast;
  } else {
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.textContent = state.toast;
    document.body.appendChild(el);
  }
}

function notify(msg: string): void {
  state.toast = msg;
  syncToastDom();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = '';
    syncToastDom();
  }, 2400);
}

function requestRender(): void {
  if (activeSliderDim !== null) {
    deferredRender = true;
    return;
  }
  deferredRender = false;
  render();
}

function syncSliderVars(slider: HTMLInputElement): void {
  slider.style.setProperty('--attr-min', slider.min || '0.1');
  slider.style.setProperty('--attr-max', slider.max || '5');
  slider.style.setProperty('--control-value', slider.value);
  slider.setAttribute('aria-valuetext', `${Number(slider.value).toFixed(2)} 倍`);
}

function applyToolPayload(
  payload: ToolPayload | undefined,
  opts?: {
    applyDashboard?: boolean;
    applyConversation?: boolean;
    requestedConversationId?: string;
  },
): void {
  if (!payload) return;
  const applyDash = opts?.applyDashboard ?? true;
  const applyConv = opts?.applyConversation ?? true;

  if (payload.view) {
    state.view = payload.view;
    state.mobilePane = 'detail';
  }
  if (applyDash && payload.dashboard) {
    state.dashboard = payload.dashboard;
    state.rangeDays = payload.dashboard.rangeDays;
  }
  if (applyConv && 'conversation' in payload) {
    const prevId = state.conversation?.id ?? null;
    const nextConv = payload.conversation ?? null;
    const nextId = nextConv?.id ?? null;
    state.conversation = nextConv;
    state.missingConversationId =
      nextConv === null && opts?.requestedConversationId
        ? opts.requestedConversationId
        : null;

    if (prevId !== nextId) {
      state.expandedTurns.clear();
      if (nextConv && nextConv.turns.length > 0) {
        state.expandedTurns.add(nextConv.turns[0].metrics.turnIndex);
      }
    } else if (nextConv && nextConv.turns.length > 0 && state.expandedTurns.size === 0) {
      state.expandedTurns.add(nextConv.turns[0].metrics.turnIndex);
    }
  }
  requestRender();
}

async function callAppTool<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await app.callServerTool({ name, arguments: args });
    return (res.structuredContent ?? null) as T | null;
  } catch (err) {
    notify(`请求失败：${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

async function refreshAll(): Promise<void> {
  state.busy = true;
  const btn = document.getElementById('btn-refresh') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  const dSeq = ++dashboardReqSeq;
  const cSeq = ++convReqSeq;
  const sSeq = ++settingsReqSeq;
  const targetConvId = state.conversation?.id;
  const data = await callAppTool<{
    scan: { scanned: number; updated: number };
    dashboard: DashboardPayload;
    conversation: ConversationDetailPayload | null;
  }>('app_rescan_all', {
    rangeDays: state.rangeDays,
    conversationId: targetConvId,
  });
  state.busy = false;
  if (data) {
    if (sSeq === settingsReqSeq) pendingMultipliers = null;
    applyToolPayload(data, {
      applyDashboard: dSeq === dashboardReqSeq,
      applyConversation: cSeq === convReqSeq,
      requestedConversationId: targetConvId,
    });
    notify(`已同步 ${data.scan.scanned} 段对话（更新 ${data.scan.updated}）`);
  } else {
    requestRender();
  }
}

async function selectPreset(presetId: PresetId): Promise<void> {
  const s = currentSettings();
  if (!s) return;
  pendingMultipliers = null;
  if (presetId === 'custom') {
    state.showSettings = true;
  }
  const sSeq = ++settingsReqSeq;
  const dSeq = ++dashboardReqSeq;
  const cSeq = ++convReqSeq;
  const targetConvId = state.conversation?.id;
  const data = await callAppTool<ToolPayload>('app_save_settings', {
    activePreset: presetId,
    rangeDays: state.rangeDays,
    conversationId: targetConvId,
  });
  if (data) {
    applyToolPayload(data, {
      applyDashboard: dSeq === dashboardReqSeq,
      applyConversation: cSeq === convReqSeq,
      requestedConversationId: targetConvId,
    });
  } else if (sSeq === settingsReqSeq) {
    requestRender();
  }
}

async function saveSettingPatch(
  patch: Partial<PluginSettings>,
  opts?: { clearPendingOnDone?: boolean },
): Promise<void> {
  const sSeq = ++settingsReqSeq;
  const dSeq = ++dashboardReqSeq;
  const cSeq = ++convReqSeq;
  const targetConvId = state.conversation?.id;
  const data = await callAppTool<ToolPayload>('app_save_settings', {
    ...patch,
    rangeDays: state.rangeDays,
    conversationId: targetConvId,
  });
  if (data) {
    if (sSeq === settingsReqSeq && activeSliderDim === null && opts?.clearPendingOnDone !== false) {
      pendingMultipliers = null;
    }
    applyToolPayload(data, {
      applyDashboard: dSeq === dashboardReqSeq,
      applyConversation: cSeq === convReqSeq,
      requestedConversationId: targetConvId,
    });
  } else if (sSeq === settingsReqSeq) {
    pendingMultipliers = null;
    requestRender();
  }
}

async function switchRange(rangeDays: 1 | 7 | 30 | 0): Promise<void> {
  const dSeq = ++dashboardReqSeq;
  const data = await callAppTool<{ dashboard: DashboardPayload }>('app_get_dashboard', {
    rangeDays,
  });
  if (dSeq !== dashboardReqSeq) return;
  if (data?.dashboard) {
    state.dashboard = data.dashboard;
    state.rangeDays = data.dashboard.rangeDays;
    requestRender();
  }
}

async function openConversation(conversationId?: string): Promise<void> {
  const cSeq = ++convReqSeq;
  const args: Record<string, unknown> = conversationId ? { conversationId } : {};
  const data = await callAppTool<{ conversation: ConversationDetailPayload | null }>(
    'app_get_conversation',
    args,
  );
  if (cSeq !== convReqSeq) return;
  if (data) {
    applyToolPayload(
      { view: 'conversation', conversation: data.conversation },
      { applyDashboard: false, requestedConversationId: conversationId },
    );
  }
}

async function exportStats(): Promise<void> {
  const data = await callAppTool<{ exported: unknown }>('app_export_json', {});
  if (!data?.exported) return;
  const json = JSON.stringify(data.exported, null, 2);
  try {
    await navigator.clipboard.writeText(json);
    notify('已复制脱敏统计 JSON 到剪贴板');
  } catch {
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `agent-effort-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch {
      // Download may be blocked by sandboxed iframe; modal fallback guarantees access.
    }
    state.exportModalJson = json;
    requestRender();
    notify('已尝试下载，如未触发请在弹窗中手动复制');
  }
}

function buildConvListHtml(items: ReturnType<typeof sidebarConversations>): string {
  if (items.length === 0) {
    return '<div class="empty-state">没有匹配的对话</div>';
  }
  return items
    .map((c) => {
      const active = state.view === 'conversation' && state.conversation?.id === c.id;
      const dateStr = fmtShortDate(c.updatedAt);
      return `
        <button class="conv-item ${active ? 'active' : ''} ${c.turnCount === 0 ? 'is-zero' : ''}" type="button" data-open-conv="${esc(c.id)}">
          <div class="conv-item-top">
            <span class="conv-item-title">${esc(c.title)}</span>
            <span class="conv-item-hours num">${fmtShort(c.totalMin)}</span>
          </div>
          <div class="conv-item-meta num">
            <span>${c.turnCount} 轮</span>
            ${dateStr ? `<span>·</span><span>${esc(dateStr)}</span>` : ''}
          </div>
        </button>
      `;
    })
    .join('');
}

function bindConvListItems(): void {
  document.querySelectorAll<HTMLButtonElement>('#conv-list [data-open-conv]').forEach((btn) => {
    btn.onclick = () => void openConversation(btn.dataset.openConv!);
  });
}

function updateSidebarListOnly(): void {
  const { items, zeroCount } = filteredConversations();
  const listEl = document.getElementById('conv-list');
  if (listEl) {
    listEl.innerHTML = buildConvListHtml(items);
    bindConvListItems();
  }
  const countEl = document.getElementById('sidebar-count');
  if (countEl) countEl.textContent = `${items.length} 段`;
  const zeroEl = document.getElementById('hidden-zero-count');
  if (zeroEl) zeroEl.textContent = state.hideZeroTurns ? `已隐藏 ${zeroCount}` : `含 ${zeroCount} 条`;
  document.querySelectorAll<HTMLButtonElement>('[data-sort-by]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.sortBy === state.sortBy));
  });
  const dirBtn = document.getElementById('btn-sort-dir');
  if (dirBtn) {
    const label = state.sortDir === 'desc' ? '当前倒序，点击切换为正序' : '当前正序，点击切换为倒序';
    dirBtn.dataset.dir = state.sortDir;
    dirBtn.title = label;
    dirBtn.setAttribute('aria-label', label);
  }
}

function renderSidebar(): string {
  const { items, zeroCount } = filteredConversations();
  const globalBadge = state.dashboard ? fmtShort(state.dashboard.totals.totalMin) : '';
  return `
    <aside class="sidebar" aria-label="对话导航栏">
      <div class="sidebar-top">
        <div class="brand-row">
          <div class="brand">
            <span class="brand-mark">${ICONS.clock}</span>
            <div>
              <div class="brand-name">Agent Effort</div>
              <div class="brand-sub">AI 工时量化仪</div>
            </div>
          </div>
          <span class="section-sub num" id="sidebar-count">${items.length} 段</span>
        </div>

        <button class="nav-global-btn ${state.view === 'global' ? 'active' : ''}" id="btn-nav-global" type="button">
          <span class="nav-global-left">${ICONS.grid}<span>全局总览</span></span>
          <span class="nav-global-badge num">${esc(globalBadge)}</span>
        </button>

        <div class="search-wrap">
          <span class="search-icon">${ICONS.search}</span>
          <input class="search-input" id="search-input" type="search" placeholder="搜索对话…" value="${esc(state.searchQuery)}" aria-label="搜索对话" />
        </div>

        <div class="filter-row">
          <label class="filter-toggle">
            <input type="checkbox" id="chk-hide-zero" ${state.hideZeroTurns ? 'checked' : ''} />
            <span>隐藏 0 轮内部会话</span>
          </label>
          <span class="filter-count num" id="hidden-zero-count">${state.hideZeroTurns ? `已隐藏 ${zeroCount}` : `含 ${zeroCount} 条`}</span>
        </div>
      </div>

      <div class="sidebar-list-head">
        <span>对话列表</span>
        <div class="sort-controls">
          <div class="sort-pills" role="group" aria-label="对话排序方式">
            <button class="sort-pill" type="button" data-sort-by="updatedAt" aria-pressed="${state.sortBy === 'updatedAt'}">时间</button>
            <button class="sort-pill" type="button" data-sort-by="totalMin" aria-pressed="${state.sortBy === 'totalMin'}">工时</button>
          </div>
          <button class="sort-dir-btn" id="btn-sort-dir" type="button" data-dir="${state.sortDir}" title="${state.sortDir === 'desc' ? '当前倒序，点击切换为正序' : '当前正序，点击切换为倒序'}" aria-label="${state.sortDir === 'desc' ? '当前倒序，点击切换为正序' : '当前正序，点击切换为倒序'}">${ICONS.arrowDown}</button>
        </div>
      </div>
      <div class="conv-list" id="conv-list">${buildConvListHtml(items)}</div>
    </aside>
  `;
}

function renderPresetBar(): string {
  const dash = state.dashboard;
  const conv = state.conversation;
  const presets = dash?.presets ?? conv?.presets ?? [];
  const settings = currentSettings();
  if (!settings || presets.length === 0) return '';

  const active = presets.find((p) => p.id === settings.activePreset) ?? presets[1];
  const pills = presets
    .map(
      (p) =>
        `<button class="preset-pill ${p.id === settings.activePreset ? 'active' : ''}" data-preset="${esc(p.id)}" type="button" aria-pressed="${p.id === settings.activePreset}"><span class="preset-emoji" aria-hidden="true">${esc(p.emoji)}</span><span>${esc(p.label)}</span></button>`,
    )
    .join('');

  return `
    <div class="preset-section">
      <div class="preset-bar" role="group" aria-label="工程师段位预设">${pills}</div>
      <div class="preset-tagline"><strong>${esc(active.label)}</strong><span>·</span><span>${esc(active.tagline)}</span></div>
    </div>
  `;
}

function renderSettingsPanel(): string {
  const settings = currentSettings();
  if (!settings || !state.showSettings) {
    return '';
  }
  const m = pendingMultipliers ?? settings.customMultipliers;
  const dims: Array<{ key: keyof DimensionMultipliers; label: string }> = [
    { key: 'coding', label: '编码修改' },
    { key: 'reading', label: '阅读调研' },
    { key: 'debug', label: '调试排障' },
    { key: 'writing', label: '思考写作' },
  ];

  const sliders = dims
    .map(
      (d) => `
      <div class="slider-row">
        <div class="slider-row-head">
          <label for="slider-${d.key}">${esc(d.label)}</label>
          <span class="slider-val num">${m[d.key].toFixed(2)}×</span>
        </div>
        <input class="ae-slider" id="slider-${d.key}" type="range" min="0.1" max="5" step="0.05" value="${m[d.key]}" data-dim="${d.key}" aria-valuetext="${m[d.key].toFixed(2)} 倍" />
      </div>
    `,
    )
    .join('');

  const presets = state.dashboard?.presets ?? state.conversation?.presets ?? [];
  const rateInputs = presets
    .map(
      (p) => `
      <label class="rate-field">
        <span>${esc(p.emoji)} ${esc(p.label)}</span>
        <div class="rate-input-wrap">
          <span class="rate-prefix">¥</span>
          <input class="rate-input num" type="number" min="0" max="100000" step="50" value="${settings.dailyRates[p.id]}" data-rate-preset="${esc(p.id)}" aria-label="${esc(p.label)}日薪" />
        </div>
      </label>
    `,
    )
    .join('');

  return `
    <section class="panel settings-panel" aria-label="自定义倍率与偏好">
      <div class="section-title">
        <span>自定义倍率与偏好</span>
        <button class="icon-btn" type="button" id="btn-reset-mult">重置倍率 1.0×</button>
      </div>
      <div class="slider-grid">${sliders}</div>
      <div class="rates-section">
        <div class="rates-head">
          <span>各级别工程师日薪（¥ / 人日，8小时）</span>
          <button class="icon-btn" type="button" id="btn-reset-rates">恢复默认日薪</button>
        </div>
        <div class="rates-grid">${rateInputs}</div>
      </div>
      <div class="toggle-row">
        <label class="toggle-chip"><input type="checkbox" id="chk-salary" ${settings.showSalaryEstimate ? 'checked' : ''} /> <span>显示等价工资</span></label>
        <label class="toggle-chip"><input type="checkbox" id="chk-fun" ${settings.showFunComparisons ? 'checked' : ''} /> <span>趣味等值换算</span></label>
        <label class="toggle-chip"><input type="checkbox" id="chk-preview" ${settings.includePromptPreview ? 'checked' : ''} /> <span>显示问题预览（前40字）</span></label>
        <label class="toggle-chip"><input type="checkbox" id="chk-sub" ${settings.includeSubagentEffort ? 'checked' : ''} /> <span>计入子代理并发工时</span></label>
      </div>
    </section>
  `;
}

function renderActionButtons(): string {
  return `
    <div class="detail-actions">
      <button class="icon-btn square" id="btn-refresh" type="button" title="重新扫描本地对话" aria-label="重新扫描本地对话" ${state.busy ? 'disabled' : ''}>${ICONS.refresh}</button>
      <button class="icon-btn square ${state.showSettings ? 'active' : ''}" id="btn-settings" type="button" title="自定义参数" aria-label="自定义参数" aria-expanded="${state.showSettings}">${ICONS.sliders}</button>
      <button class="icon-btn square" id="btn-export" type="button" title="导出脱敏 JSON" aria-label="导出脱敏 JSON">${ICONS.download}</button>
    </div>
  `;
}

function renderRangePills(currentRange: 1 | 7 | 30 | 0): string {
  return `
    <div class="range-pills" role="group" aria-label="时间范围">
      ${RANGES.map(
        (r) =>
          `<button class="range-pill" type="button" data-range="${r.id}" aria-pressed="${r.id === currentRange}">${r.label}</button>`,
      ).join('')}
    </div>
  `;
}

function renderGlobalView(): string {
  const d = state.dashboard;
  if (!d) return '<div class="loading">暂无全局数据</div>';
  const rate = activeDailyRate(d.settings);
  const showSalary = d.settings.showSalaryEstimate;
  const topMax = Math.max(...d.topConversations.map((c) => c.totalMin), 1);
  const topRows = d.topConversations
    .map((c, i) => {
      const share = Math.max(4, Math.round((c.totalMin / topMax) * 100));
      return `
      <button class="rank-item" type="button" data-open-conv="${esc(c.id)}">
        <div class="rank-top">
          <div class="rank-left">
            <span class="rank-badge num ${i === 0 ? 'top1' : ''}">#${i + 1}</span>
            <div class="rank-title-wrap">
              <div class="rank-title">${esc(c.title)}</div>
              <div class="rank-meta num">${c.turnCount} 轮 · AI ${fmtSec(c.aiDurationSec)} · ${c.speedupRatio}×${showSalary ? ` · ≈ ${fmtCost(c.totalMin, rate)}` : ''}</div>
            </div>
          </div>
          <div class="rank-val num">${fmtMin(c.totalMin)}</div>
        </div>
        <div class="rank-bar-track" aria-hidden="true">
          <div class="rank-bar-fill" style="width:${share}%"></div>
        </div>
      </button>
    `;
    })
    .join('');

  return `
    <div class="detail-header">
      <div class="detail-title-group">
        <button class="icon-btn mobile-back-btn" id="btn-mobile-back" type="button">${ICONS.back}<span>对话列表</span></button>
        <div class="detail-eyebrow">跨对话汇总 · 点击左侧或榜单下钻</div>
        <h1 class="detail-title">全局工作量总览</h1>
      </div>
      ${renderActionButtons()}
    </div>

    ${renderPresetBar()}
    ${renderSettingsPanel()}

    <section class="panel hero">
      <div class="hero-top">
        <div>
          <div class="hero-label">累计等价人类工时（估算区间）</div>
          <div class="hero-figure">
            <span class="hero-value num">${fmtMin(d.totals.totalMin)}</span>
            <span class="hero-range num">${fmtMin(d.totals.minMin)} – ${fmtMin(d.totals.maxMin)}</span>
          </div>
        </div>
        ${renderRangePills(d.rangeDays)}
      </div>
      ${renderSalaryStrip(d.totals.totalMin, d.totals.minMin, d.totals.maxMin)}
      <div class="hero-meta">
        <span class="num">AI 实际耗时 ${fmtSec(d.totalAiDurationSec)}</span>
        <span class="badge-speed num">约 ${d.totals.speedupRatio}× 加速</span>
      </div>
      ${d.funComparison ? `<div class="fun-banner"><span aria-hidden="true">☕</span><span>${esc(d.funComparison)}</span></div>` : ''}
    </section>

    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-title">有效对话</div><div class="kpi-num num">${d.conversationCount}</div></div>
      <div class="kpi-card"><div class="kpi-title">累计轮次</div><div class="kpi-num num">${d.turnCount}</div></div>
      <div class="kpi-card"><div class="kpi-title">编码占比</div><div class="kpi-num num">${d.totals.totalMin > 0 ? Math.round((d.totals.codingMin / d.totals.totalMin) * 100) : 0}%</div></div>
      <div class="kpi-card"><div class="kpi-title">平均单轮</div><div class="kpi-num num">${d.turnCount > 0 ? fmtMin(d.totals.totalMin / d.turnCount) : '—'}</div></div>
    </div>

    <section class="panel">
      <div class="section-title">
        <span>每日等价工时趋势</span>
        <span class="section-sub num">${d.dailySeries.length} 天有活动</span>
      </div>
      ${renderDailyChart(d.dailySeries)}
    </section>

    <div class="two-col">
      <section class="panel">
        <div class="section-title"><span>维度分布</span></div>
        ${renderShareBar(d.totals)}
      </section>
      <section class="panel">
        <div class="section-title">
          <span>最能干 Top 5 对话</span>
          <span class="section-sub">点击下钻明细</span>
        </div>
        <div class="list">${topRows || '<div class="empty-state">暂无对话</div>'}</div>
      </section>
    </div>
  `;
}

function renderConversationView(): string {
  const c = state.conversation;
  if (!c) {
    if (state.missingConversationId) {
      return `
        <div class="detail-header">
          <div class="detail-title-group">
            <button class="icon-btn mobile-back-btn" id="btn-mobile-back" type="button">${ICONS.back}<span>对话列表</span></button>
            <h1 class="detail-title">未找到对话</h1>
          </div>
          ${renderActionButtons()}
        </div>
        <div class="panel empty-state">
          <div>未找到对话 <code>${esc(state.missingConversationId)}</code>（可能已被移除或尚未生成日志）。</div>
          <div style="margin-top:12px;display:flex;justify-content:center;gap:8px">
            <button class="icon-btn" type="button" id="btn-open-latest">查看最新对话</button>
            <button class="icon-btn" type="button" id="btn-go-global">返回全局总览</button>
          </div>
        </div>
      `;
    }
    return `
      <div class="detail-header">
        <div class="detail-title-group">
          <button class="icon-btn mobile-back-btn" id="btn-mobile-back" type="button">${ICONS.back}<span>对话列表</span></button>
          <h1 class="detail-title">暂无对话记录</h1>
        </div>
        ${renderActionButtons()}
      </div>
      <div class="panel empty-state">还没有发现任何对话记录，点击右上角刷新图标试试。</div>
    `;
  }

  const dateStr = fmtShortDate(c.updatedAt);
  const convRate = activeDailyRate(c.settings);
  const showConvSalary = c.settings.showSalaryEstimate;
  const turnCards = c.turns
    .map(({ metrics: m, effort: e }) => {
      const open = state.expandedTurns.has(m.turnIndex);
      const filesAdded = m.filesTouched.reduce((s, f) => s + f.addedLines, 0);
      const title = m.promptPreview || `第 ${m.turnIndex + 1} 轮`;
      return `
        <div class="turn-card ${open ? 'is-open' : ''}">
          <button class="turn-header" type="button" data-turn="${m.turnIndex}" aria-expanded="${open}">
            <span class="turn-title-wrap">
              <span class="turn-chevron">${ICONS.chevron}</span>
              <span class="turn-idx num">#${m.turnIndex + 1}</span>
              <span class="turn-preview">${esc(title)}</span>
            </span>
            <span class="turn-right">
              <span class="turn-dur num">${fmtMin(e.totalMin)}</span>
              <span class="turn-ai num">${fmtSec(m.aiDurationSec)}</span>
            </span>
          </button>
          ${
            open
              ? `<div class="turn-body">
                  <div class="turn-meta-line num">
                    <span>区间 ${fmtMin(e.minMin)} – ${fmtMin(e.maxMin)}</span>
                    ${showConvSalary ? `<span>·</span><span>等价工资 ≈ ${fmtCost(e.totalMin, convRate)}</span>` : ''}
                    <span>·</span>
                    <span>约 ${e.speedupRatio}× 加速</span>
                    <span>·</span>
                    <span>模型 ${esc(m.model || '未知')}</span>
                  </div>
                  <div class="chip-row">
                    ${e.codingMin > 0 ? `<span class="chip num"><span class="legend-swatch" style="background:${DIM_COLORS.coding}"></span>编码 ${fmtMin(e.codingMin)} (+${filesAdded}行)</span>` : ''}
                    ${e.readingMin > 0 ? `<span class="chip num"><span class="legend-swatch" style="background:${DIM_COLORS.reading}"></span>调研 ${fmtMin(e.readingMin)} (${m.uniqueFilesRead}文件/${m.webSearches}搜)</span>` : ''}
                    ${e.debugMin > 0 ? `<span class="chip num"><span class="legend-swatch" style="background:${DIM_COLORS.debug}"></span>调试 ${fmtMin(e.debugMin)} (${m.lightCmds + m.heavyCmds}命令/${m.commandsFailed}失败)</span>` : ''}
                    ${e.writingMin > 0 ? `<span class="chip num"><span class="legend-swatch" style="background:${DIM_COLORS.writing}"></span>写作 ${fmtMin(e.writingMin)}</span>` : ''}
                    ${e.delegationMin > 0 ? `<span class="chip num"><span class="legend-swatch" style="background:${DIM_COLORS.delegation}"></span>协作 ${fmtMin(e.delegationMin)} (${m.subagentCalls}次)</span>` : ''}
                  </div>
                </div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  return `
    <div class="detail-header">
      <div class="detail-title-group">
        <button class="icon-btn mobile-back-btn" id="btn-mobile-back" type="button">${ICONS.back}<span>对话列表</span></button>
        <div class="detail-eyebrow num">
          <span>当前选中对话</span><span>·</span><span>${c.turnCount} 轮</span>${dateStr ? `<span>·</span><span>${esc(dateStr)}</span>` : ''}
        </div>
        <h1 class="detail-title">${esc(c.title)}</h1>
      </div>
      ${renderActionButtons()}
    </div>

    ${renderPresetBar()}
    ${renderSettingsPanel()}

    <section class="panel hero">
      <div class="hero-label">本段对话累计等价工时</div>
      <div class="hero-figure">
        <span class="hero-value num">${fmtMin(c.total.totalMin)}</span>
        <span class="hero-range num">${fmtMin(c.total.minMin)} – ${fmtMin(c.total.maxMin)}</span>
      </div>
      ${renderSalaryStrip(c.total.totalMin, c.total.minMin, c.total.maxMin)}
      <div class="hero-meta">
        <span class="num">${c.turnCount} 轮</span>
        <span class="num">AI 耗时 ${fmtSec(c.aiDurationSec)}</span>
        <span class="badge-speed num">约 ${c.total.speedupRatio}× 加速</span>
      </div>
      ${c.funComparison ? `<div class="fun-banner"><span aria-hidden="true">☕</span><span>${esc(c.funComparison)}</span></div>` : ''}
      ${c.turnCount > 0 ? `<div style="margin-top:4px">${renderShareBar(c.total)}</div>` : '<div class="detail-eyebrow">此会话为内部子任务/Worker 记录，无直接用户提问轮次。</div>'}
    </section>

    <section class="panel">
      <div class="section-title">
        <span>逐轮明细（最新在顶）</span>
        <span class="section-sub num">${c.turns.length < c.turnCount ? `已加载最近 ${c.turns.length} / ${c.turnCount} 轮` : `${c.turnCount} 轮`}</span>
      </div>
      <div class="list">${turnCards || '<div class="empty-state">暂无用户轮次明细</div>'}</div>
      ${
        c.turns.length < c.turnCount
          ? `<div style="margin-top:10px;text-align:center"><button class="icon-btn" type="button" id="btn-load-full-conv" data-conv-id="${esc(c.id)}">加载全部 ${c.turnCount} 轮明细</button></div>`
          : ''
      }
    </section>
  `;
}

function renderExportDialog(): string {
  if (state.exportModalJson === null) return '';
  return `
    <dialog class="export-dialog" id="export-dialog" closedby="any" aria-labelledby="export-dialog-title">
      <div class="dialog-inner">
        <div class="section-title" style="margin:0">
          <h2 class="dialog-title" id="export-dialog-title">导出统计 JSON</h2>
          <button class="icon-btn" type="button" id="btn-close-export">关闭</button>
        </div>
        <div style="font-size:12px;color:var(--ae-text-sub)">如未自动下载，请选中下方文本手动复制：</div>
        <textarea class="export-textarea" id="export-textarea" readonly>${esc(state.exportModalJson)}</textarea>
        <div class="modal-actions">
          <button class="icon-btn" type="button" id="btn-copy-export">复制全文</button>
          <button class="icon-btn active" type="button" id="btn-close-export-footer">完成</button>
        </div>
      </div>
    </dialog>
  `;
}

let lastRenderedViewKey = '';

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;

  if (state.bootError) {
    root.innerHTML = `
      <div class="error-box">
        <div>初始化失败：${esc(state.bootError)}</div>
        <button class="icon-btn" type="button" id="btn-retry-boot">重试连接</button>
      </div>
    `;
    document.getElementById('btn-retry-boot')?.addEventListener('click', () => {
      state.bootError = '';
      render();
      void boot();
    });
    return;
  }

  const prevConvScroll = document.getElementById('conv-list')?.scrollTop ?? 0;
  const prevDetailScroll = document.querySelector<HTMLElement>('.detail')?.scrollTop ?? 0;
  const viewKey = state.view === 'global' ? 'global' : `conv:${state.conversation?.id ?? ''}`;
  const sameView = viewKey === lastRenderedViewKey;
  lastRenderedViewKey = viewKey;

  const paneClass = state.mobilePane === 'list' ? 'mobile-show-list' : 'mobile-show-detail';
  root.innerHTML = `
    <div class="workspace ${paneClass}">
      ${renderSidebar()}
      <main class="detail">
        ${state.view === 'conversation' ? renderConversationView() : renderGlobalView()}
        <div class="disclaimer">提示：工时基于可观测工程行为估算，仅供直观感受 Agent 产出，不计入原始 Input / Cache Token。</div>
      </main>
    </div>
    ${renderExportDialog()}
  `;

  const nextConvList = document.getElementById('conv-list');
  if (nextConvList && prevConvScroll > 0) {
    nextConvList.scrollTop = prevConvScroll;
  }
  const nextDetail = document.querySelector<HTMLElement>('.detail');
  if (nextDetail) {
    nextDetail.scrollTop = sameView ? prevDetailScroll : 0;
  }

  bindEvents();
}

function bindEvents(): void {
  bindConvListItems();

  document.getElementById('btn-nav-global')?.addEventListener('click', () => {
    state.view = 'global';
    state.mobilePane = 'detail';
    render();
  });

  document.getElementById('btn-mobile-back')?.addEventListener('click', () => {
    state.mobilePane = 'list';
    render();
  });

  document.getElementById('search-input')?.addEventListener('input', (e) => {
    state.searchQuery = (e.target as HTMLInputElement).value;
    updateSidebarListOnly();
  });

  document.getElementById('chk-hide-zero')?.addEventListener('change', (e) => {
    state.hideZeroTurns = (e.target as HTMLInputElement).checked;
    updateSidebarListOnly();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-sort-by]').forEach((btn) => {
    btn.onclick = () => {
      const next = btn.dataset.sortBy as 'updatedAt' | 'totalMin';
      if (state.sortBy !== next) {
        state.sortBy = next;
        updateSidebarListOnly();
      }
    };
  });

  document.getElementById('btn-sort-dir')?.addEventListener('click', () => {
    state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
    updateSidebarListOnly();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.onclick = () => void selectPreset(btn.dataset.preset as PresetId);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-range]').forEach((btn) => {
    btn.onclick = () => void switchRange(Number(btn.dataset.range) as 1 | 7 | 30 | 0);
  });

  document.querySelectorAll<HTMLButtonElement>('.detail [data-open-conv]').forEach((btn) => {
    btn.onclick = () => void openConversation(btn.dataset.openConv!);
  });

  document.getElementById('btn-open-latest')?.addEventListener('click', () => {
    void openConversation();
  });
  document.getElementById('btn-go-global')?.addEventListener('click', () => {
    state.view = 'global';
    state.mobilePane = 'detail';
    render();
  });
  document.getElementById('btn-load-full-conv')?.addEventListener('click', (e) => {
    const id = (e.currentTarget as HTMLButtonElement).dataset.convId;
    if (id) void openConversation(id);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-turn]').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.turn);
      if (state.expandedTurns.has(idx)) state.expandedTurns.delete(idx);
      else state.expandedTurns.add(idx);
      render();
    };
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => void refreshAll());
  document.getElementById('btn-settings')?.addEventListener('click', () => {
    state.showSettings = !state.showSettings;
    render();
  });
  document.getElementById('btn-export')?.addEventListener('click', () => void exportStats());

  const dialog = document.getElementById('export-dialog') as HTMLDialogElement | null;
  if (dialog) {
    if (!dialog.open) {
      dialog.showModal();
    }
    const clearModal = () => {
      if (state.exportModalJson !== null) {
        state.exportModalJson = null;
        requestRender();
      }
    };
    dialog.addEventListener('close', clearModal, { once: true });
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dialog.close();
      });
    }
    document.getElementById('btn-close-export')?.addEventListener('click', () => dialog.close());
    document.getElementById('btn-close-export-footer')?.addEventListener('click', () => dialog.close());
    document.getElementById('btn-copy-export')?.addEventListener('click', async () => {
      const ta = document.getElementById('export-textarea') as HTMLTextAreaElement | null;
      if (!ta) return;
      ta.focus();
      ta.select();
      try {
        await navigator.clipboard.writeText(ta.value);
        notify('已复制 JSON 到剪贴板');
      } catch {
        notify('请按 Ctrl/Cmd + C 手动复制');
      }
    });
    const ta = document.getElementById('export-textarea') as HTMLTextAreaElement | null;
    if (ta) {
      ta.focus();
      ta.select();
    }
  }

  document.getElementById('btn-reset-mult')?.addEventListener('click', () => {
    pendingMultipliers = null;
    void saveSettingPatch({
      activePreset: 'custom',
      customMultipliers: { coding: 1, reading: 1, debug: 1, writing: 1 },
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-open-rates]').forEach((btn) => {
    btn.onclick = () => {
      state.showSettings = true;
      render();
      const target = document.querySelector<HTMLInputElement>(
        `[data-rate-preset="${currentSettings()?.activePreset ?? 'normal'}"]`,
      );
      target?.focus();
    };
  });

  document.getElementById('btn-reset-rates')?.addEventListener('click', () => {
    void saveSettingPatch({
      dailyRates: { rookie: 400, normal: 1000, senior: 1800, god: 3200, custom: 1200 },
    });
  });

  document.querySelectorAll<HTMLInputElement>('[data-rate-preset]').forEach((input) => {
    input.addEventListener('change', () => {
      const s = currentSettings();
      if (!s) return;
      const presetKey = input.dataset.ratePreset as PresetId;
      const raw = Number(input.value);
      const val = Number.isFinite(raw) ? Math.round(Math.min(100000, Math.max(0, raw))) : s.dailyRates[presetKey];
      void saveSettingPatch({
        dailyRates: { ...s.dailyRates, [presetKey]: val },
      });
    });
  });

  document.getElementById('chk-salary')?.addEventListener('change', (e) => {
    void saveSettingPatch({ showSalaryEstimate: (e.target as HTMLInputElement).checked });
  });
  document.getElementById('chk-fun')?.addEventListener('change', (e) => {
    void saveSettingPatch({ showFunComparisons: (e.target as HTMLInputElement).checked });
  });
  document.getElementById('chk-preview')?.addEventListener('change', (e) => {
    void saveSettingPatch({ includePromptPreview: (e.target as HTMLInputElement).checked });
  });
  document.getElementById('chk-sub')?.addEventListener('change', (e) => {
    void saveSettingPatch({ includeSubagentEffort: (e.target as HTMLInputElement).checked });
  });

  document.querySelectorAll<HTMLInputElement>('[data-dim]').forEach((input) => {
    const key = input.dataset.dim as keyof DimensionMultipliers;
    syncSliderVars(input);
    const finishDrag = () => {
      if (activeSliderDim === key) {
        activeSliderDim = null;
        if (deferredRender) requestRender();
      }
    };
    input.addEventListener('pointerdown', () => {
      activeSliderDim = key;
    });
    input.addEventListener('pointerup', finishDrag);
    input.addEventListener('pointercancel', finishDrag);
    input.addEventListener('blur', finishDrag);
    input.addEventListener('input', () => {
      const s = currentSettings();
      const val = Number(input.value);
      activeSliderDim = key;
      syncSliderVars(input);
      if (s) {
        pendingMultipliers = { ...(pendingMultipliers ?? s.customMultipliers), [key]: val };
      }
      const badge = input.parentElement?.querySelector('.slider-val');
      if (badge) badge.textContent = `${val.toFixed(2)}×`;
    });
    input.addEventListener('change', () => {
      const s = currentSettings();
      if (!s) return;
      const val = Number(input.value);
      const nextDraft: DimensionMultipliers = {
        ...(pendingMultipliers ?? s.customMultipliers),
        [key]: val,
      };
      pendingMultipliers = nextDraft;
      activeSliderDim = null;
      void saveSettingPatch({
        activePreset: 'custom',
        customMultipliers: { ...nextDraft },
      });
    });
  });
}

// Register handlers BEFORE connect() so no notification is missed.
app.ontoolinput = (params) => {
  const args = (params?.arguments ?? {}) as ToolInputHint;
  pendingToolInput = {
    conversationId: typeof args.conversationId === 'string' ? args.conversationId : pendingToolInput.conversationId,
    view: args.view === 'conversation' || args.view === 'global' ? args.view : pendingToolInput.view,
    rangeDays:
      args.rangeDays === 1 || args.rangeDays === 7 || args.rangeDays === 30 || args.rangeDays === 0
        ? args.rangeDays
        : pendingToolInput.rangeDays,
  };
};

app.ontoolresult = (result) => {
  const payload = result.structuredContent as ToolPayload | undefined;
  if (!payload) return;
  if (payload.dashboard || 'conversation' in payload) {
    gotToolResult = true;
    dashboardReqSeq += 1;
    convReqSeq += 1;
    settingsReqSeq += 1;
  }
  applyToolPayload(payload, {
    requestedConversationId: pendingToolInput.conversationId,
  });
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot(): Promise<void> {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    if (!gotToolResult && !state.dashboard) {
      const rangeDays = pendingToolInput.rangeDays ?? state.rangeDays;
      const requestedConvId = pendingToolInput.conversationId;
      const dSeq = dashboardReqSeq;
      const cSeq = convReqSeq;
      const [d, c] = await Promise.all([
        callAppTool<{ dashboard: DashboardPayload }>('app_get_dashboard', { rangeDays }),
        callAppTool<{ conversation: ConversationDetailPayload | null }>(
          'app_get_conversation',
          requestedConvId ? { conversationId: requestedConvId } : {},
        ),
      ]);
      if (gotToolResult) return;
      applyToolPayload(
        {
          view: pendingToolInput.view ?? (requestedConvId ? 'conversation' : undefined),
          dashboard: d?.dashboard,
          conversation: c?.conversation ?? null,
        },
        {
          applyDashboard: dSeq === dashboardReqSeq,
          applyConversation: cSeq === convReqSeq,
          requestedConversationId: requestedConvId,
        },
      );
    }
  } catch (err) {
    state.bootError = err instanceof Error ? err.message : String(err);
    render();
  }
}

void boot();
