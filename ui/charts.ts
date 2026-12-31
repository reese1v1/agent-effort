import type { DailySeriesPoint, EffortBreakdown } from '../src/types.ts';

export const DIM_COLORS = {
  coding: 'var(--ae-coding, #6366f1)',
  reading: 'var(--ae-reading, #0284c7)',
  debug: 'var(--ae-debug, #d97706)',
  writing: 'var(--ae-writing, #059669)',
  delegation: 'var(--ae-delegation, #db2777)',
} as const;

export function esc(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtMin(minutes: number): string {
  if (!Number.isFinite(minutes)) return '—';
  if (minutes < 1) return '<1 分钟';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} 分钟`;
  const hours = minutes / 60;
  if (rounded < 480 && Number(hours.toFixed(1)) < 8) return `${hours.toFixed(1)} 小时`;
  return `${(minutes / 480).toFixed(1)} 人日`;
}

export function renderShareBar(breakdown: EffortBreakdown): string {
  const parts = [
    { key: 'coding', label: '编码', val: breakdown.codingMin, color: DIM_COLORS.coding },
    { key: 'reading', label: '阅读调研', val: breakdown.readingMin, color: DIM_COLORS.reading },
    { key: 'debug', label: '调试排障', val: breakdown.debugMin, color: DIM_COLORS.debug },
    { key: 'writing', label: '思考写作', val: breakdown.writingMin, color: DIM_COLORS.writing },
    { key: 'delegation', label: '协作调度', val: breakdown.delegationMin, color: DIM_COLORS.delegation },
  ].filter((p) => p.val > 0.01);

  const total = Math.max(breakdown.totalMin, 0.01);
  let x = 0;
  const rects = parts
    .map((p) => {
      const rawW = (p.val / total) * 100;
      const drawW = Math.min(Math.max(rawW, 0.6), Math.max(0, 100 - x));
      const pct = Math.round((p.val / total) * 100);
      const rect = `<rect x="${x.toFixed(2)}%" y="0" width="${drawW.toFixed(2)}%" height="12" fill="${p.color}"><title>${esc(`${p.label}: ${fmtMin(p.val)} (${pct}%)`)}</title></rect>`;
      x += drawW;
      return rect;
    })
    .join('');

  const rows = parts
    .map((p) => {
      const pct = Math.round((p.val / total) * 100);
      return `
        <div class="share-row">
          <span class="legend-swatch" style="background:${p.color}"></span>
          <span class="share-row-label">${esc(p.label)}</span>
          <span class="share-row-val num">${esc(fmtMin(p.val))}</span>
          <span class="share-row-pct num">${pct}%</span>
        </div>
      `;
    })
    .join('');

  return `
    <div class="share-bar-wrap">
      <svg class="share-svg" width="100%" height="12" role="img" aria-label="工时维度占比条">
        ${rects}
      </svg>
      <div class="share-rows">${rows || '<div class="empty-state" style="padding:12px">暂无统计</div>'}</div>
    </div>
  `;
}

export function renderDailyChart(series: DailySeriesPoint[]): string {
  if (series.length === 0) {
    return '<div class="empty-state">所选时间范围内暂无记录</div>';
  }
  const view = series.slice(-14);
  const maxVal = Math.max(...view.map((p) => p.totalMin), 1);
  const chartW = 600;
  const chartH = 166;
  const padL = 6;
  const padR = 54;
  const padB = 24;
  const padT = 12;
  const plotW = chartW - padL - padR;
  const innerH = chartH - padB - padT;
  const slotW = plotW / view.length;
  const barW = Math.min(34, Math.max(10, slotW * 0.56));

  const gridLines = [0, 0.5, 1]
    .map((ratio) => {
      const y = chartH - padB - ratio * innerH;
      const valLabel = ratio === 0 ? '0' : fmtMin(maxVal * ratio);
      const strokeDash = ratio === 0 ? '' : 'stroke-dasharray="3 3"';
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${chartW - padR}" y2="${y.toFixed(1)}" stroke="var(--ae-border)" stroke-width="1" ${strokeDash} />
        <text x="${chartW - padR + 6}" y="${(y + 3.5).toFixed(1)}" font-size="9.5" fill="var(--ae-text-muted)" class="num">${esc(valLabel)}</text>
      `;
    })
    .join('');

  const bars = view
    .map((pt, i) => {
      const cx = padL + i * slotW + slotW / 2;
      const bx = cx - barW / 2;
      let curY = chartH - padB;
      const rawSegs = [
        { k: 'coding', v: pt.codingMin, c: DIM_COLORS.coding },
        { k: 'reading', v: pt.readingMin, c: DIM_COLORS.reading },
        { k: 'debug', v: pt.debugMin, c: DIM_COLORS.debug },
        { k: 'writing', v: pt.writingMin, c: DIM_COLORS.writing },
        { k: 'delegation', v: pt.delegationMin, c: DIM_COLORS.delegation },
      ].filter((s) => s.v > 0);

      const segs = rawSegs
        .map((s, idx) => {
          const h = (s.v / maxVal) * innerH;
          curY -= h;
          const isTop = idx === rawSegs.length - 1;
          const rx = isTop ? 3 : 0.8;
          return `<rect x="${bx.toFixed(1)}" y="${curY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(h, 1.5).toFixed(1)}" fill="${s.c}" rx="${rx}" />`;
        })
        .join('');

      const label = pt.date.slice(5);
      return `<g class="chart-bar-group"><title>${esc(`${pt.date}: 共 ${fmtMin(pt.totalMin)}`)}</title>${segs}<text x="${cx.toFixed(1)}" y="${chartH - 6}" text-anchor="middle" font-size="10" fill="var(--ae-text-muted)" class="num">${esc(label)}</text></g>`;
    })
    .join('');

  const legend = [
    { label: '编码', color: DIM_COLORS.coding },
    { label: '阅读调研', color: DIM_COLORS.reading },
    { label: '调试排障', color: DIM_COLORS.debug },
    { label: '思考写作', color: DIM_COLORS.writing },
    { label: '协作调度', color: DIM_COLORS.delegation },
  ]
    .map(
      (item) =>
        `<span class="legend-item"><span class="legend-swatch" style="background:${item.color}"></span>${esc(item.label)}</span>`,
    )
    .join('');

  return `
    <div class="chart-box">
      <svg viewBox="0 0 ${chartW} ${chartH}" width="100%" height="${chartH}" role="img" aria-label="每日等价工时趋势图">
        ${gridLines}
        ${bars}
      </svg>
      <div class="chart-legend-inline">${legend}</div>
    </div>
  `;
}
