// KUDA 2027 费率表。所有金额均以马币的分为单位，100 分 = RM1.00。
export const WEIGHTS = [
  { id: 'S', name: '小件', range: '≤100g', base: 60 },
  { id: 'M', name: '中件', range: '>100g 至500g', base: 80 },
  { id: 'L', name: '大件', range: '>500g 至2kg', base: 100 },
];

// 气泡膜及气泡柱已含外层快递袋。每个包裹只收取一种包材费用。
export const PACKS = [
  { id: 'own', name: '自备包材', fee: 0 },
  { id: 'bag', name: '快递袋', fee: 20 },
  { id: 'wrap', name: '气泡膜', fee: 30 },
  { id: 'column', name: '气泡柱', fee: 60 },
  { id: 'box', name: '纸箱', fee: 120 },
];

export const SERVICES = [
  { id: 'shelf', name: '商品上架', fee: 10 },
  { id: 'returns', name: '普通退货处理', fee: 200 },
  { id: 'label', name: '贴标／换标', fee: 15 },
  { id: 'repack', name: '普通换包装／简单装盒', fee: 30 },
  { id: 'pickup', name: '退仓自提', fee: 50 },
];

export const TIERS = [
  { from: 1, to: 30, rate: 0 },
  { from: 31, to: 90, rate: 100 },
  { from: 91, to: 180, rate: 200 },
  { from: 181, to: Infinity, rate: 500 },
];

const MAX_INPUT = 999_999_999;

function count(value = 0) {
  if (typeof value === 'string' && /^\d*$/.test(value)) value = Number(value);
  if (!Number.isInteger(value) || value < 0 || value > MAX_INPUT) {
    throw new RangeError('数量和天数须为 0 至 999,999,999 的整数');
  }
  return value;
}

function safeCents(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new RangeError('金额超出计算范围');
  return cents;
}

// 直接读取输入框中的十进制文本，保留小数精度。
function parseVolume(value) {
  const raw = value === '' || value == null ? '0' : String(value);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) throw new RangeError('请填写非负库存体积');
  const [whole, fraction = ''] = raw.split('.');
  const numerator = BigInt(whole + fraction);
  const denominator = 10n ** BigInt(fraction.length);
  if (numerator > BigInt(MAX_INPUT) * denominator) throw new RangeError('库存体积超出计算范围');
  return { numerator, denominator };
}

export function unitPrice(weightId, packId) {
  const weight = WEIGHTS.find(item => item.id === weightId);
  const pack = PACKS.find(item => item.id === packId);
  if (!weight || !pack) throw new RangeError('请选择有效的重量等级和包材类型');
  return weight.base + pack.fee;
}

function storageCharge(volume, age, days) {
  const { numerator, denominator } = parseVolume(volume);
  const breakdown = [];
  let cumulative = 0n;
  let storage = 0;
  for (const tier of TIERS) {
    const from = Math.max(tier.from, age + 1);
    const to = Math.min(tier.to, age + days);
    if (from > to) continue;
    const duration = to - from + 1;
    cumulative += numerator * BigInt(duration * tier.rate);
    // 按累计值四舍五入到分，再取差额，使每段明细之和始终等于仓储合计。
    const rounded = safeCents(Number((cumulative + denominator / 2n) / denominator));
    breakdown.push({ from, to, days: duration, rate: tier.rate, subtotal: rounded - storage });
    storage = rounded;
  }
  return { storage, breakdown };
}

export function calculate({ orders = [], services = {}, volume = '', age = 0, days = 0 }) {
  const lines = orders.map(({ weight, pack, qty }) => {
    const unit = unitPrice(weight, pack);
    const quantity = count(qty);
    return { weight, pack, qty: quantity, unit, subtotal: quantity * unit };
  });
  const outbound = safeCents(lines.reduce((sum, line) => sum + line.subtotal, 0));
  const fees = Object.fromEntries(SERVICES.map(({ id, fee }) => [id, count(services[id]) * fee]));
  const { shelf, returns, label, repack, pickup } = fees;
  const other = label + repack + pickup;
  const { storage, breakdown } = storageCharge(volume, count(age), count(days));
  const total = safeCents(outbound + shelf + returns + other + storage);
  return { orders: lines, outbound, shelf, returns, other, storage, total, breakdown };
}

export function money(cents) {
  const amount = safeCents(cents);
  return Math.floor(amount / 100).toLocaleString('en-US') + '.' + String(amount % 100).padStart(2, '0');
}

// 欧洲央行 2026-12-14 欧元参考汇率，7.1966 CNY / 4.4887 MYR。
// 仅在更新费率时查阅 https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml
export const CNY_REFERENCE = { rate: '1.6033', date: '2026-12-14' };

export function validRate(rate) {
  return /^(?:\d{1,2}(?:\.\d{0,6})?|\.\d{1,6})$/.test(rate) && Number(rate) > 0;
}

// 直接使用马币分和十进制汇率换算。即使反复切换，也不从展示的两位小数反推金额。
export function cnyMoney(cents, rate) {
  if (!validRate(rate)) throw new RangeError('汇率须大于 0、小于 100，最多 6 位小数');
  const [whole, fraction = ''] = String(rate).split('.');
  const scale = 10n ** BigInt(fraction.length);
  const converted = (BigInt(safeCents(cents)) * BigInt(whole + fraction) + scale / 2n) / scale;
  return (converted / 100n).toLocaleString('en-US') + '.' + String(converted % 100n).padStart(2, '0');
}
