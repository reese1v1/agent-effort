import type { DailySeriesPoint, EffortBreakdown } from '../src/types.ts';

const COLORS = {
  coding: '#6366f1',
  reading: '#0ea5e9',
  debug: '#f59e0b',
  writing: '#10b981',
  delegation: '#ec4899',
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
  if (minutes < 1) return '<1 分钟';
  if (minutes < 60) return `${Math.round(minutes)} 分钟`;
  if (minutes < 480) return `${(minutes / 60).toFixed(1)} 小时`;
  return `${(minutes / 480).toFixed(1)} 人日`;
}

export function renderShareBar(breakdown: EffortBreakdown): string {
  const parts = [
    { key: 'coding', label: '编码', val: breakdown.codingMin, color: COLORS.coding },
    { key: 'reading', label: '阅读调研', val: breakdown.readingMin, color: COLORS.reading },
    { key: 'debug', label: '调试排障', val: breakdown.debugMin, color: COLORS.debug },
    { key: 'writing', label: '思考写作', val: breakdown.writingMin, color: COLORS.writing },
    { key: 'delegation', label: '协作调度', val: breakdown.delegationMin, color: COLORS.delegation },
  ].filter((p) => p.val > 0.01);

  const total = Math.max(breakdown.totalMin, 0.01);
  let x = 0;
  const rects = parts
    .map((p) => {
      const rawW = (p.val / total) * 100;
      const drawW = Math.min(Math.max(rawW, 0.6), Math.max(0, 100 - x));
      const pct = Math.round((p.val / total) * 100);
      const rect = `<rect x="${x.toFixed(2)}%" y="0" width="${drawW.toFixed(2)}%" height="10" fill="${p.color}"><title>${esc(`${p.label}: ${fmtMin(p.val)} (${pct}%)`)}</title></rect>`;
      x += drawW;
      return rect;
    })
    .join('');

  const legend = parts
    .map((p) => {
      const pct = Math.round((p.val / total) * 100);
      return `<span class="legend-item"><span class="legend-swatch" style="background:${p.color}"></span>${esc(p.label)} ${pct}% (${esc(fmtMin(p.val))})</span>`;
    })
    .join('');

  return `
    <div class="share-bar-wrap">
      <svg width="100%" height="10" role="img" aria-label="工时维度占比条" style="border-radius:999px;overflow:hidden;background:var(--ae-bg-card)">
        ${rects}
      </svg>
      <div class="share-legend">${legend || '<span>暂无统计</span>'}</div>
    </div>
  `;
}

export function renderDailyChart(series: DailySeriesPoint[]): string {
  if (series.length === 0) {
    return '<div class="empty-state">所选时间范围内暂无记录</div>';
  }
  const view = series.slice(-14);
  const maxVal = Math.max(...view.map((p) => p.totalMin), 1);
  const chartW = 560;
  const chartH = 150;
  const padB = 22;
  const padT = 8;
  const innerH = chartH - padB - padT;
  const slotW = chartW / view.length;
  const barW = Math.min(34, Math.max(10, slotW * 0.56));

  const bars = view
    .map((pt, i) => {
      const cx = i * slotW + slotW / 2;
      const bx = cx - barW / 2;
      let curY = chartH - padB;
      const segs = [
        { k: 'coding', v: pt.codingMin, c: COLORS.coding },
        { k: 'reading', v: pt.readingMin, c: COLORS.reading },
        { k: 'debug', v: pt.debugMin, c: COLORS.debug },
        { k: 'writing', v: pt.writingMin, c: COLORS.writing },
        { k: 'delegation', v: pt.delegationMin, c: COLORS.delegation },
      ]
        .filter((s) => s.v > 0)
        .map((s) => {
          const h = (s.v / maxVal) * innerH;
          curY -= h;
          return `<rect x="${bx.toFixed(1)}" y="${curY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(h, 1).toFixed(1)}" fill="${s.c}" rx="1.5" />`;
        })
        .join('');

      const label = pt.date.slice(5);
      return `<g><title>${esc(`${pt.date}: 共 ${fmtMin(pt.totalMin)}`)}</title>${segs}<text x="${cx.toFixed(1)}" y="${chartH - 5}" text-anchor="middle" font-size="10" fill="var(--ae-text-muted)">${esc(label)}</text></g>`;
    })
    .join('');

  return `
    <div class="chart-box">
      <svg viewBox="0 0 ${chartW} ${chartH}" width="100%" height="${chartH}" role="img" aria-label="每日等价工时趋势图">
        <line x1="0" y1="${chartH - padB}" x2="${chartW}" y2="${chartH - padB}" stroke="var(--ae-border)" stroke-width="1" />
        ${bars}
      </svg>
    </div>
  `;
}
