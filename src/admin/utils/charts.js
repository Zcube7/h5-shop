// 图表：ECharts 按需引入 + 统一的配色和样式。
// 配色经过色觉检查（2 个系列在白底上 CVD ΔE 26.6）；橙色对白底只有 2.88:1，
// 所以每张图都有图例 / 末端标注 + 「表格」视图，不靠颜色单独传达信息。
import * as echarts from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

export { echarts }

export const C = {
  surface: '#ffffff',
  ink: '#191919', // 主文字
  ink2: '#666666', // 坐标轴、图例、副标题
  grid: '#e7e7e7', // 网格线（细实线）
  axis: '#c2c2c2', // 基线
  s1: '#257de0', // 系列 1（蓝）
  s2: '#f47230', // 系列 2（橙）
  track: '#cce3fd', // 进度条底色：同一蓝色系的浅色
  good: '#006c10', // 涨了是好事
  bad: '#dc3c3d', // 涨了是坏事（配箭头和文字，不单靠颜色）
}

const FONT = "system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"

/** 坐标轴刻度：1 万以下写全，以上写「1.5万」 */
export function compact(n) {
  const v = Number(n) || 0
  if (Math.abs(v) < 10000) return v.toLocaleString('zh-CN')
  return `${(v / 10000).toFixed(v % 10000 === 0 ? 0 : 1)}万`
}

/** 分 → 元（数值），给图表用 */
export const centsToNum = (c) => Math.round(Number(c) || 0) / 100

function axisTooltip(fmt) {
  return {
    trigger: 'axis',
    axisPointer: { type: 'line', lineStyle: { color: C.axis, width: 1 } }, // 竖线跟着鼠标对齐到日期
    backgroundColor: '#fff',
    borderColor: 'rgba(11,11,11,0.10)',
    borderWidth: 1,
    padding: [8, 12],
    textStyle: { color: C.ink, fontFamily: FONT, fontSize: 12 },
    extraCssText: 'box-shadow: 0 4px 14px rgba(0,0,0,0.08); border-radius: 6px;',
    // 数值在前、加粗；系列名在后；用一小段线条标识系列
    formatter: (items) => {
      const list = Array.isArray(items) ? items : [items]
      const head = `<div style="margin-bottom:4px;color:${C.ink2}">${list[0]?.axisValueLabel ?? ''}</div>`
      const rows = list
        .map(
          (p) =>
            `<div style="display:flex;align-items:center;gap:8px;line-height:20px">` +
            `<span style="display:inline-block;width:12px;height:2px;border-radius:1px;background:${p.color}"></span>` +
            `<b style="font-variant-numeric:tabular-nums">${fmt(p.value)}</b>` +
            `<span style="color:${C.ink2}">${p.seriesName}</span></div>`,
        )
        .join('')
      return head + rows
    },
  }
}

function baseAxes(categories, fmtAxis) {
  // outerBounds = 坐标轴文字也算在 left/right/top/bottom 留出的范围内（ECharts 6 里代替旧的 containLabel）
  return {
    grid: { left: 8, right: 56, top: 36, bottom: 4, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' },
    xAxis: {
      type: 'category',
      data: categories,
      boundaryGap: true,
      axisLine: { lineStyle: { color: C.axis } },
      axisTick: { show: false },
      axisLabel: { color: C.ink2, fontFamily: FONT, hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: C.grid, width: 1, type: 'solid' } },
      axisLabel: { color: C.ink2, fontFamily: FONT, formatter: fmtAxis },
    },
  }
}

/**
 * 折线图（1~2 个同单位的系列，共用一条纵轴）。
 * series：[{ name, data: number[] }]，按顺序用系列 1、2 的颜色
 */
export function lineOption({ categories, series, fmtValue, fmtAxis = compact, area = true }) {
  const colors = [C.s1, C.s2]
  const multi = series.length > 1
  return {
    textStyle: { fontFamily: FONT },
    animationDuration: 300,
    ...baseAxes(categories, fmtAxis),
    tooltip: axisTooltip(fmtValue),
    legend: multi
      ? {
          top: 0,
          left: 0,
          icon: 'path://M0,4 L14,4 L14,6 L0,6 Z', // 图例用线段，和折线一致
          itemWidth: 14,
          itemHeight: 4,
          textStyle: { color: C.ink2, fontFamily: FONT },
        }
      : undefined,
    series: series.map((s, i) => {
      const last = s.data.length - 1
      return {
        name: s.name,
        type: 'line',
        // 只在最后一个点画圆点（8px，白色描边 2px），其余点靠竖线和提示框读数
        data: s.data.map((v, j) => (j === last ? { value: v, symbol: 'circle', symbolSize: 8 } : v)),
        symbol: 'none',
        color: colors[i],
        lineStyle: { width: 2, cap: 'round', join: 'round' },
        itemStyle: { borderColor: C.surface, borderWidth: 2 },
        areaStyle: area && !multi ? { opacity: 0.1 } : area && i === 0 ? { opacity: 0.08 } : undefined,
        emphasis: { disabled: true },
        // 末端直接标出系列名（文字用中性色，不用系列色）
        endLabel: multi ? { show: true, formatter: '{a}', color: C.ink2, fontFamily: FONT, distance: 6 } : undefined,
      }
    }),
  }
}

/** 柱状图（单系列）。highlightMax：在最大的那根柱子顶上标出数值（并列最大时只标最近的一根，免得标签挤在一起） */
export function barOption({ categories, data, name, fmtValue, fmtAxis = compact, highlightMax = true }) {
  const max = Math.max(...data)
  const maxAt = data.lastIndexOf(max)
  return {
    textStyle: { fontFamily: FONT },
    animationDuration: 300,
    ...baseAxes(categories, fmtAxis),
    grid: { left: 8, right: 8, top: 28, bottom: 4, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' },
    tooltip: { ...axisTooltip(fmtValue), axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(0,0,0,0.04)' } } },
    series: [
      {
        name,
        type: 'bar',
        data: data.map((v, i) =>
          highlightMax && i === maxAt && max > 0
            ? { value: v, label: { show: true, position: 'top', color: C.ink, fontFamily: FONT, formatter: (p) => fmtValue(p.value) } }
            : v,
        ),
        color: C.s1,
        barMaxWidth: 24,
        itemStyle: { borderRadius: [4, 4, 0, 0] }, // 顶端圆角，底部贴基线是直角
        emphasis: { itemStyle: { color: '#519ced' } },
      },
    ],
  }
}

/**
 * 分组柱状图（2 个同单位的系列，并排，共用一条纵轴），例如每天的新进和退出。
 * series：[{ name, data: number[] }]，按顺序用系列 1、2 的颜色；相邻两根柱子之间留 2px 空隙。
 */
export function groupedBarOption({ categories, series, fmtValue, fmtAxis = compact }) {
  const colors = [C.s1, C.s2]
  return {
    textStyle: { fontFamily: FONT },
    animationDuration: 300,
    ...baseAxes(categories, fmtAxis),
    grid: { left: 8, right: 8, top: 36, bottom: 4, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' },
    tooltip: { ...axisTooltip(fmtValue), axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(0,0,0,0.04)' } } },
    legend: {
      top: 0,
      left: 0,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: C.ink2, fontFamily: FONT },
    },
    series: series.map((s, i) => ({
      name: s.name,
      type: 'bar',
      data: s.data,
      color: colors[i],
      barMaxWidth: 14,
      barGap: '12%',
      itemStyle: { borderRadius: [4, 4, 0, 0], borderColor: C.surface, borderWidth: 1 },
      emphasis: { disabled: true },
    })),
  }
}
