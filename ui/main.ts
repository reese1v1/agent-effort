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
import { esc, fmtMin, renderDailyChart, renderShareBar } from './charts.ts';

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

const state: {
  view: 'conversation' | 'global';
  rangeDays: 1 | 7 | 30 | 0;
  dashboard: DashboardPayload | null;
  conversation: ConversationDetailPayload | null;
  missingConversationId: string | null;
  expandedTurns: Set<number>;
  showSettings: boolean;
  busy: boolean;
  toast: string;
  bootError: string;
  exportModalJson: string | null;
} = {
  view: 'global',
  rangeDays: 7,
  dashboard: null,
  conversation: null,
  missingConversationId: null,
  expandedTurns: new Set(),
  showSettings: false,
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

function currentSettings(): PluginSettings | null {
  return state.dashboard?.settings ?? state.conversation?.settings ?? null;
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

  if (payload.view) state.view = payload.view;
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
  if (btn) {
    btn.disabled = true;
    btn.textContent = '…';
  }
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
    // Revert unsaved local slider draft on failure.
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
  } else {
    // Restore <select> to current committed range on failure.
    const sel = document.getElementById('range-select') as HTMLSelectElement | null;
    if (sel) sel.value = String(state.rangeDays);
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
      // Download may be blocked by sandboxed iframe; modal fallback below guarantees access.
    }
    state.exportModalJson = json;
    requestRender();
    notify('已尝试下载，如未触发请在弹窗中手动复制');
  }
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
        `<button class="preset-pill ${p.id === settings.activePreset ? 'active' : ''}" data-preset="${esc(p.id)}" type="button">${esc(p.emoji)} ${esc(p.label)}</button>`,
    )
    .join('');

  return `
    <div class="preset-bar">
      ${pills}
      <span class="preset-tagline">${esc(active.tagline)}</span>
    </div>
  `;
}

function renderSettingsPanel(): string {
  const settings = currentSettings();
  if (!settings || (!state.showSettings && settings.activePreset !== 'custom')) {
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
      <label class="slider-row">
        <header><span>${esc(d.label)}</span><strong>${m[d.key].toFixed(2)}×</strong></header>
        <input type="range" min="0.1" max="5" step="0.05" value="${m[d.key]}" data-dim="${d.key}" />
      </label>
    `,
    )
    .join('');

  return `
    <section class="panel">
      <div class="section-title">
        <span>🎛️ 自定义倍率与偏好</span>
        <button class="icon-btn" type="button" id="btn-reset-mult">重置为 1.0×</button>
      </div>
      <div class="slider-grid">${sliders}</div>
      <div class="toggle-row">
        <label><input type="checkbox" id="chk-fun" ${settings.showFunComparisons ? 'checked' : ''} /> 趣味等值换算</label>
        <label><input type="checkbox" id="chk-preview" ${settings.includePromptPreview ? 'checked' : ''} /> 显示问题预览（前40字）</label>
        <label><input type="checkbox" id="chk-sub" ${settings.includeSubagentEffort ? 'checked' : ''} /> 计入子代理并发工时</label>
      </div>
    </section>
  `;
}

function renderGlobalView(): string {
  const d = state.dashboard;
  if (!d) return '<div class="loading">暂无全局数据</div>';
  const topRows = d.topConversations
    .map(
      (c, i) => `
      <button class="rank-item" type="button" data-open-conv="${esc(c.id)}">
        <div style="min-width:0">
          <div class="rank-title">#${i + 1} ${esc(c.title)}</div>
          <div class="rank-meta">${c.turnCount} 轮 · AI ${fmtSec(c.aiDurationSec)} · ${c.speedupRatio}×</div>
        </div>
        <div class="rank-val">${fmtMin(c.totalMin)}</div>
      </button>
    `,
    )
    .join('');

  return `
    <section class="panel hero">
      <div class="hero-top">
        <div>
          <div class="hero-label">累计等价人类工时（估算区间）</div>
          <div>
            <span class="hero-value">${fmtMin(d.totals.totalMin)}</span>
            <span class="hero-range">${fmtMin(d.totals.minMin)} – ${fmtMin(d.totals.maxMin)}</span>
          </div>
        </div>
        <select class="select-ctrl" id="range-select" aria-label="时间范围">
          <option value="1" ${d.rangeDays === 1 ? 'selected' : ''}>近 24 小时</option>
          <option value="7" ${d.rangeDays === 7 ? 'selected' : ''}>近 7 天</option>
          <option value="30" ${d.rangeDays === 30 ? 'selected' : ''}>近 30 天</option>
          <option value="0" ${d.rangeDays === 0 ? 'selected' : ''}>全部历史</option>
        </select>
      </div>
      <div class="hero-meta">
        <span>AI 实际耗时 ${fmtSec(d.totalAiDurationSec)}</span>
        <span class="badge-speed">约 ${d.totals.speedupRatio}× 加速</span>
      </div>
      ${d.funComparison ? `<div class="fun-banner">☕ ${esc(d.funComparison)}</div>` : ''}
    </section>

    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-title">对话总数</div><div class="kpi-num">${d.conversationCount}</div></div>
      <div class="kpi-card"><div class="kpi-title">累计轮次</div><div class="kpi-num">${d.turnCount}</div></div>
      <div class="kpi-card"><div class="kpi-title">编码占比</div><div class="kpi-num">${d.totals.totalMin > 0 ? Math.round((d.totals.codingMin / d.totals.totalMin) * 100) : 0}%</div></div>
      <div class="kpi-card"><div class="kpi-title">平均单轮</div><div class="kpi-num">${d.turnCount > 0 ? fmtMin(d.totals.totalMin / d.turnCount) : '0'}</div></div>
    </div>

    <section class="panel">
      <div class="section-title"><span>每日等价工时趋势</span><span>${d.dailySeries.length} 天有活动</span></div>
      ${renderDailyChart(d.dailySeries)}
    </section>

    <div class="two-col">
      <section class="panel">
        <div class="section-title"><span>维度分布</span></div>
        ${renderShareBar(d.totals)}
      </section>
      <section class="panel">
        <div class="section-title"><span>最能干 Top 5 对话</span><span>点击看明细</span></div>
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
        <div class="empty-state">
          <div>未找到对话 <code>${esc(state.missingConversationId)}</code>（可能已被移除或尚未生成日志）。</div>
          <div style="margin-top:10px;display:flex;justify-content:center;gap:8px">
            <button class="icon-btn" type="button" id="btn-open-latest">查看最新对话</button>
            <button class="icon-btn" type="button" id="btn-go-global">返回全局总览</button>
          </div>
        </div>
      `;
    }
    return '<div class="empty-state">还没有发现任何对话记录，点击右上角 ↻ 试试。</div>';
  }

  const options = c.availableConversations
    .map(
      (item) =>
        `<option value="${esc(item.id)}" ${item.id === c.id ? 'selected' : ''}>${esc(item.title)} (${item.turnCount}轮)</option>`,
    )
    .join('');

  const turnCards = c.turns
    .map(({ metrics: m, effort: e }) => {
      const open = state.expandedTurns.has(m.turnIndex);
      const filesAdded = m.filesTouched.reduce((s, f) => s + f.addedLines, 0);
      const title = m.promptPreview || `第 ${m.turnIndex + 1} 轮`;
      return `
        <div class="turn-card">
          <button class="turn-header" type="button" data-turn="${m.turnIndex}">
            <span class="turn-title-wrap">
              <span class="turn-idx">${open ? '▾' : '▸'} #${m.turnIndex + 1}</span>
              <span class="turn-preview">${esc(title)}</span>
            </span>
            <span class="turn-right">
              <span class="turn-dur">${fmtMin(e.totalMin)}</span>
              <span class="turn-ai">${fmtSec(m.aiDurationSec)}</span>
            </span>
          </button>
          ${
            open
              ? `<div class="turn-body">
                  <div>估算区间：${fmtMin(e.minMin)} – ${fmtMin(e.maxMin)} · 约 ${e.speedupRatio}× 加速 · 模型 ${esc(m.model || '未知')}</div>
                  <div class="chip-row">
                    ${e.codingMin > 0 ? `<span class="chip">编码 ${fmtMin(e.codingMin)} (+${filesAdded}行)</span>` : ''}
                    ${e.readingMin > 0 ? `<span class="chip">调研 ${fmtMin(e.readingMin)} (${m.uniqueFilesRead}文件/${m.webSearches}搜)</span>` : ''}
                    ${e.debugMin > 0 ? `<span class="chip">调试 ${fmtMin(e.debugMin)} (${m.lightCmds + m.heavyCmds}命令/${m.commandsFailed}失败)</span>` : ''}
                    ${e.writingMin > 0 ? `<span class="chip">写作 ${fmtMin(e.writingMin)}</span>` : ''}
                    ${e.delegationMin > 0 ? `<span class="chip">协作 ${fmtMin(e.delegationMin)} (${m.subagentCalls}次)</span>` : ''}
                  </div>
                </div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  return `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <select class="select-ctrl conv-select" id="conv-select" aria-label="选择对话">${options}</select>
    </div>

    <section class="panel hero">
      <div class="hero-label">本段对话累计等价工时</div>
      <div>
        <span class="hero-value">${fmtMin(c.total.totalMin)}</span>
        <span class="hero-range">${fmtMin(c.total.minMin)} – ${fmtMin(c.total.maxMin)}</span>
      </div>
      <div class="hero-meta">
        <span>${c.turnCount} 轮</span>
        <span>AI 耗时 ${fmtSec(c.aiDurationSec)}</span>
        <span class="badge-speed">约 ${c.total.speedupRatio}× 加速</span>
      </div>
      ${c.funComparison ? `<div class="fun-banner">☕ ${esc(c.funComparison)}</div>` : ''}
      <div style="margin-top:6px">${renderShareBar(c.total)}</div>
    </section>

    <section class="panel">
      <div class="section-title">
        <span>逐轮明细（最新在顶）</span>
        <span>${c.turns.length < c.turnCount ? `已加载最近 ${c.turns.length} / ${c.turnCount} 轮` : `${c.turnCount} 轮`}</span>
      </div>
      <div class="list">${turnCards || '<div class="empty-state">暂无轮次</div>'}</div>
      ${
        c.turns.length < c.turnCount
          ? `<div style="margin-top:8px;text-align:center"><button class="icon-btn" type="button" id="btn-load-full-conv" data-conv-id="${esc(c.id)}">加载全部 ${c.turnCount} 轮明细</button></div>`
          : ''
      }
    </section>
  `;
}

function renderExportModal(): string {
  if (state.exportModalJson === null) return '';
  return `
    <div class="modal-backdrop" id="export-modal-backdrop" role="dialog" aria-modal="true" aria-label="导出统计 JSON">
      <div class="modal-card">
        <div class="section-title" style="margin:0">
          <span>导出统计 JSON</span>
          <button class="icon-btn" type="button" id="btn-close-export">关闭</button>
        </div>
        <div style="font-size:12px;color:var(--ae-text-sub)">如未自动下载，请选中下方文本手动复制：</div>
        <textarea class="export-textarea" id="export-textarea" readonly>${esc(state.exportModalJson)}</textarea>
        <div class="modal-actions">
          <button class="icon-btn" type="button" id="btn-copy-export">复制全文</button>
          <button class="icon-btn" type="button" id="btn-close-export-footer">完成</button>
        </div>
      </div>
    </div>
  `;
}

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

  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <span class="brand-dot"></span>
        <span>Agent Effort</span>
      </div>
      <div class="topbar-actions">
        <div class="tabs" role="tablist">
          <button class="tab-btn ${state.view === 'conversation' ? 'active' : ''}" data-view="conversation" type="button">当前对话</button>
          <button class="tab-btn ${state.view === 'global' ? 'active' : ''}" data-view="global" type="button">全局总览</button>
        </div>
        <button class="icon-btn" id="btn-refresh" type="button" title="重新扫描本地对话" ${state.busy ? 'disabled' : ''}>${state.busy ? '…' : '↻'}</button>
        <button class="icon-btn" id="btn-settings" type="button" title="自定义参数">⚙</button>
        <button class="icon-btn" id="btn-export" type="button" title="导出脱敏 JSON">⤓</button>
      </div>
    </header>

    ${renderPresetBar()}
    ${renderSettingsPanel()}
    ${state.view === 'conversation' ? renderConversationView() : renderGlobalView()}
    <div class="disclaimer">提示：工时基于可观测工程行为估算，仅供直观感受 Agent 产出，不计入原始 Input/Cache Token。</div>
    ${renderExportModal()}
  `;

  bindEvents();
}

function bindEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
    btn.onclick = () => {
      const v = btn.dataset.view as 'conversation' | 'global';
      if (v === 'conversation' && !state.conversation) {
        void openConversation();
      } else {
        state.view = v;
        render();
      }
    };
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.onclick = () => void selectPreset(btn.dataset.preset as PresetId);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-open-conv]').forEach((btn) => {
    btn.onclick = () => void openConversation(btn.dataset.openConv!);
  });

  document.getElementById('btn-open-latest')?.addEventListener('click', () => {
    void openConversation();
  });
  document.getElementById('btn-go-global')?.addEventListener('click', () => {
    state.view = 'global';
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

  const closeModal = () => {
    state.exportModalJson = null;
    requestRender();
  };
  document.getElementById('btn-close-export')?.addEventListener('click', closeModal);
  document.getElementById('btn-close-export-footer')?.addEventListener('click', closeModal);
  document.getElementById('export-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeModal();
  });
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

  document.getElementById('range-select')?.addEventListener('change', (e) => {
    const val = Number((e.target as HTMLSelectElement).value) as 1 | 7 | 30 | 0;
    void switchRange(val);
  });

  document.getElementById('conv-select')?.addEventListener('change', (e) => {
    const id = (e.target as HTMLSelectElement).value;
    void openConversation(id);
  });

  document.getElementById('btn-reset-mult')?.addEventListener('click', () => {
    pendingMultipliers = null;
    void saveSettingPatch({
      activePreset: 'custom',
      customMultipliers: { coding: 1, reading: 1, debug: 1, writing: 1 },
    });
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
      if (s) {
        pendingMultipliers = { ...(pendingMultipliers ?? s.customMultipliers), [key]: val };
      }
      const headerVal = input.parentElement?.querySelector('strong');
      if (headerVal) headerVal.textContent = `${val.toFixed(2)}×`;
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
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot(): Promise<void> {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    // If opened without initial payload (or structuredContent was dropped due to size), pull via app tools.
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
