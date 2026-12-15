// 金额为马币分，重量为克。首个正式版本来自发布前已在使用的 KUDA 2027 价目表。
export const DEFAULT_CONFIG = Object.freeze({
  title: '2027年收费标准',
  announcement: '',
  notes: [
    '所有费用均以马币 MYR 计算，人民币金额仅供参考。',
    '按打包完成后的实际包裹重量计费。',
    '超过{重量上限}的包裹单独报价。',
    '不限制单个包裹内的商品件数。',
    '出库综合价不包含上架、仓储及运输费用。',
    '换包装及简单装盒仅含人工费，额外包材另计。',
    '本计算器仅供费用预估，最终以实际服务账单为准。'
  ].join('\n'),
  baseS: 60, baseM: 80, baseL: 100,
  maxS: 100, maxM: 500, maxL: 2000,
  bag: 20, wrap: 30, column: 60, box: 120,
  freeDays: 30, end2: 90, end3: 180, rate2: 100, rate3: 200, rate4: 500,
  shelf: 10, returns: 200, label: 15, repack: 30, pickup: 50
});

const labels = {
  title: '页面标题', announcement: '公告', notes: '计费说明',
  baseS: 'S 基础出库费', baseM: 'M 基础出库费', baseL: 'L 基础出库费',
  maxS: 'S 重量上限', maxM: 'M 重量上限', maxL: 'L 重量上限',
  bag: '快递袋', wrap: '气泡膜', column: '气泡柱', box: '纸箱',
  freeDays: '免费仓储天数', end2: '第二档截止日', end3: '第三档截止日',
  rate2: '第二档仓储费', rate3: '第三档仓储费', rate4: '第四档仓储费',
  shelf: '商品上架', returns: '普通退货处理', label: '贴标／换标',
  repack: '普通换包装／简单装盒', pickup: '退仓自提'
};
const textLimits = { title: 60, announcement: 300, notes: 2000 };
const days = ['freeDays', 'end2', 'end3'];
const weights = ['maxS', 'maxM', 'maxL'];
const keys = Object.keys(DEFAULT_CONFIG);

export function validateConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || !keys.every(k => Object.hasOwn(input, k))) {
    throw new Error('配置字段不完整或有多余字段，请刷新后重试。');
  }
  const config = {};
  for (const k of keys) {
    let v = input[k];
    if (Object.hasOwn(textLimits, k)) {
      if (typeof v !== 'string') throw new Error(labels[k] + '须为文字。');
      v = v.replace(/\r\n?/g, '\n').trim();
      if (k !== 'announcement' && !v) throw new Error('请填写' + labels[k] + '。');
      if (v.length > textLimits[k]) throw new Error(labels[k] + '不能超过 ' + textLimits[k] + ' 个字符。');
      if (/[\x00-\x08\x0b-\x1f\x7f]/.test(v) || (k === 'title' && v.includes('\n'))) {
        throw new Error(labels[k] + '包含不支持的字符。');
      }
      if (k === 'notes' && v.split('\n').length > 20) throw new Error('计费说明最多 20 行。');
    } else {
      const max = weights.includes(k) ? 1_000_000 : days.includes(k) ? 36_500 : 9_999_999;
      if (!Number.isSafeInteger(v) || v < (weights.includes(k) ? 1 : 0) || v > max) {
        throw new Error('请检查' + labels[k] + '的数值和单位。');
      }
    }
    config[k] = v;
  }
  if (!(config.maxS < config.maxM && config.maxM < config.maxL)) {
    throw new Error('重量上限须按 S、M、L 依次递增。');
  }
  if (!(config.freeDays < config.end2 && config.end2 < config.end3)) {
    throw new Error('免费天数、第二档和第三档截止天数须依次递增。');
  }
  return config;
}

export const weightText = g => g >= 1000 ? (g / 1000) + 'kg' : g + 'g';

export function weightRanges(c) {
  const [s, m, l] = weights.map(k => weightText(c[k]));
  return ['≤' + s, '>' + s + ' 至' + m, '>' + m + ' 至' + l];
}

export function renderNotes(config) {
  return config.notes.replaceAll('{重量上限}', weightText(config.maxL))
    .replaceAll('{免费天数}', String(config.freeDays))
    .split('\n').map(line => line.trim()).filter(Boolean);
}

export function previewRows(config) {
  return [['自备包材', 0], ['含快递袋', config.bag], ['含气泡膜', config.wrap],
    ['含气泡柱', config.column], ['含纸箱', config.box]].map(([name, fee]) => ({
    name, s: config.baseS + fee, m: config.baseM + fee, l: config.baseL + fee
  }));
}

function describe(key, value) {
  if (typeof value === 'string') return value || '（无）';
  if (weights.includes(key)) return weightText(value);
  if (days.includes(key)) return value + ' 天';
  return 'RM ' + (value / 100).toFixed(2) + (key.startsWith('rate') ? ' / CBM / 天' : '');
}

export function diffConfig(before, after) {
  return keys.filter(k => before[k] !== after[k]).map(k => ({
    label: labels[k], before: describe(k, before[k]), after: describe(k, after[k])
  }));
}
