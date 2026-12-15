import { WEIGHTS, PACKS, SERVICES, TIERS, applyConfig, unitPrice, calculate, money, cnyMoney, validRate, CNY_REFERENCE } from './pricing.js';
import { renderNotes, weightText } from './config.js';

const $ = id => document.getElementById(id);
const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const pageURL = new URL(location.href);
let priceConfig;
let priceVersion = -1;
let ready = false;
let useCNY = pageURL.searchParams.get('currency')?.toUpperCase() === 'CNY';
let exchangeRate = CNY_REFERENCE.rate;
const currencySymbol = () => useCNY ? '¥' : 'RM';
const amount = cents => useCNY ? cnyMoney(cents, exchangeRate) : money(cents);
const priceText = cents => currencySymbol() + ' ' + amount(cents);
const rateSource = () => exchangeRate === CNY_REFERENCE.rate
  ? '欧洲央行参考汇率 · ' + CNY_REFERENCE.date : '自定义汇率';
const fxNote = '人民币按马币总额折算，单价与分项四舍五入后可能有尾差。';
const number = value => Number(value).toLocaleString('en-US');
const rate = cents => cents === 0 ? '<span class="free">免费</span>' : priceText(cents);
const interval = (from, to) => to === Infinity ? `第${from}天起` :
  from === to ? `第${from}天` : `第${from}–${to}天`;
const packName = item => item.id === 'own' ? item.name : '含' + item.name;
const illustrations = {
  own: '<path d="M3 7h18v14H3zM3 7l3-4h12l3 4M12 3v4m-2 0h4v5l-2-1-2 1zm-3 10h4"/>',
  bag: '<path d="M5 3h14l2 18H3L5 3Z"/><path d="M5 7h14M8 10h7v5H8zm0 8h5"/>',
  wrap: '<rect x="3" y="3" width="18" height="18" rx="2"/>' +
    [7,12,17].map(y => [7,12,17].map(x => `<circle cx="${x}" cy="${y}" r="1.35"/>`).join('')).join(''),
  column: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 4v16m5-16v16m5-16v16M3 6h18M3 18h18"/>',
  box: '<path d="m12 2 10 5-10 5L2 7l10-5ZM2 7v10l10 5 10-5V7M12 22V12M7 4.5l10 5V13"/>'
};

function showTerms(config) {
  document.title = config.title + '与费用计算器｜KUDA 快马海外仓';
  $('page-title').textContent = config.title;
  $('announcement').hidden = !config.announcement;
  $('announcement').textContent = config.announcement;
  $('free-perk').hidden = !config.freeDays;
  $('free-perk').querySelector('span').textContent = `首${config.freeDays}天免仓储费`;
  $('weight-note').textContent = `超过 ${weightText(config.maxL)} 的包裹单独报价。`;
  $('storage-note').textContent = config.freeDays
    ? `按实际库龄分段计费，首 ${config.freeDays} 天免费。`
    : '按实际库龄分段计费。';
  const notes = renderNotes(config);
  $('notes').replaceChildren(...notes.map(text => {
    const li = document.createElement('li');
    li.textContent = text;
    return li;
  }));
  document.querySelector('footer').hidden = !notes.length;
}

function showRates() {
  $('weights').innerHTML = '<tr><th scope="col">服务项目</th>' + WEIGHTS.map(w =>
    `<th scope="col">${w.id} ${w.name}<small>${w.range}</small></th>`).join('') + '</tr>';
  $('packs').innerHTML = PACKS.map(p => `<tr>
    <th scope="row"><span class="pack-name"><svg viewBox="0 0 24 24" aria-hidden="true">${illustrations[p.id]}</svg>${packName(p)}</span></th>
    ${WEIGHTS.map(w => `<td>${amount(unitPrice(w.id, p.id))}</td>`).join('')}</tr>`).join('');
  const row = (name, price) => `<tr><th scope="row">${name}</th><td>${price}</td></tr>`;
  $('tiers').innerHTML = TIERS.map(t => row(interval(t.from, t.to), rate(t.rate))).join('');
  $('extras').innerHTML = row('卸货', rate(0)) +
    SERVICES.map(s => row(s.name, priceText(s.fee) + ' / 件')).join('') +
    row('多件商品附加费', rate(0)) + row('复杂组装及加工', '单独报价');
}

const fields = ['volume','age','days',...SERVICES.map(s => s.id)];
const input = (name, id, suffix, initial = '') => `
  <label>${name}<span class="control">
    <input ${id === 'qty' ? 'class="qty"' : 'id="'+id+'"'} inputmode="${id === 'volume' ? 'decimal' : 'numeric'}"
      type="text" autocomplete="off" value="${initial}" placeholder="0" data-valid="${initial}">
    <span>${suffix}</span></span></label>`;
const select = (name, type, options, selected) => `
  <label>${name}<span class="control">
    <select class="${type}">${options.map(o =>
      `<option value="${o.id}"${o.id === selected ? ' selected' : ''}>${type === 'weight' ? o.id+' ' : ''}${o.name}</option>`
    ).join('')}</select>${icon('down')}</span></label>`;
$('services-list').innerHTML = SERVICES.map(s => input(
  {shelf:'商品上架数量', returns:'退货数量', label:'贴标数量', repack:'换包装数量', pickup:'退仓自提数量'}[s.id], s.id, '件')).join('');
$('storage-list').innerHTML = input('库存体积', 'volume', 'CBM') + input('当前已存放天数', 'age', '天') + input('预计继续存放天数', 'days', '天');

function addOrder(initial = '') {
  const el = document.createElement('div');
  el.className = 'order';
  el.innerHTML = `
    <div class="group-title"></div>
    <div class="order-fields">
      ${select('包裹重量等级', 'weight', WEIGHTS, 'S')}
      ${select('包材类型', 'pack', PACKS, 'bag')}
      ${input('出库包裹数量', 'qty', '单', initial)}
    </div>
    <div class="line-amount">
      <span>每单综合收费 <b class="unit-price"></b></span>
      <span>小计 <b class="subtotal"></b></span>
    </div>`;
  $('orders').append(el);
  renumber();
  return el;
}
function renumber() {
  const groups = document.querySelectorAll('.order');
  groups.forEach((node, i) => {
    const label = '第 ' + (i+1) + ' 组';
    const head = node.querySelector('.group-title');
    head.hidden = groups.length === 1;
    head.innerHTML = groups.length === 1 ? '' :
      `<span>${label}</span><button class="remove-order" aria-label="删除${label}">${icon('trash')}删除</button>`;
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', label);
  });
  update();
}

const feeKeys = ['outbound','shelf','returns','other','storage'];
let quoteText = '';
function update() {
  if (!ready) return;
  const nodes = [...document.querySelectorAll('.order')];
  const orders = nodes.map(node => ({
    weight: node.querySelector('.weight').value,
    pack: node.querySelector('.pack').value,
    qty: node.querySelector('.qty').value
  }));
  const volume = $('volume').value === '.' ? '0' : $('volume').value || '0';
  const age = Number($('age').value);
  const days = Number($('days').value);
  const services = Object.fromEntries(SERVICES.map(s => [s.id, Number($(s.id).value)]));
  let fees;
  try {
    fees = calculate({orders, services, volume, age, days});
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    $('error').hidden = false;
    $('error').textContent = err.message + '，请调整输入。';
    $('print-quote').textContent = $('error').textContent;
    $('copy').disabled = $('print').disabled = true;
    for (const key of feeKeys) $('fee-'+key).textContent = '—';
    $('total').textContent = '—';
    for (const id of ['service-fee','storage-fee','breakdown']) $(id).textContent = '';
    for (const el of document.querySelectorAll('.line-amount b')) el.textContent = '—';
    return;
  }
  $('error').hidden = true;
  $('copy').disabled = $('print').disabled = false;
  nodes.forEach((node,i) => {
    node.querySelector('.unit-price').textContent = priceText(fees.orders[i].unit);
    node.querySelector('.subtotal').textContent = priceText(fees.orders[i].subtotal);
  });
  for (const key of feeKeys) $('fee-'+key).textContent = priceText(fees[key]);
  const extra = fees.shelf + fees.returns + fees.other;
  $('service-fee').textContent = extra ? priceText(extra) : '';
  $('storage-fee').textContent = fees.storage ? priceText(fees.storage) : '';
  $('breakdown').innerHTML = Number(volume) > 0 ? fees.breakdown.map(t =>
    `<div class="tier-row"><span>${interval(t.from,t.to)} · ${t.days} 天 · ${priceText(t.rate)} / CBM / 天</span><span>${priceText(t.subtotal)}</span></div>`
  ).join('') : '';
  $('total').innerHTML = '<span>' + currencySymbol() + '</span> ' + amount(fees.total);
  makeQuote(fees, services, volume, age, days);
}

// 打印和剪贴板使用同一份明细，折叠状态不影响报价。
function makeQuote(fees, services, volume, age, days) {
  const code = useCNY ? '人民币 CNY' : 'MYR';
  const lines = [`KUDA 快马海外仓｜${priceConfig.title} · 费用预估（${code}）`];
  if (priceConfig.announcement) lines.push(priceConfig.announcement);
  const print = $('print-quote');
  print.innerHTML = `<h2>费用预估明细（${code}）</h2>`;
  if (useCNY) {
    const info = `1 MYR = ${exchangeRate} CNY（${rateSource()}）`;
    const note = document.createElement('div');
    note.textContent = info;
    const explanation = document.createElement('div');
    explanation.textContent = fxNote;
    note.append(explanation);
    print.append(note);
    lines.push(info, fxNote);
  }
  function heading(text) {
    lines.push('', text);
    const node = document.createElement('h3');
    node.textContent = text;
    print.append(node);
  }
  function row(label, cents, total = false) {
    const price = priceText(cents);
    lines.push(label + '　' + price);
    const node = document.createElement('p');
    if (total) node.className = 'print-total';
    const name = document.createElement('span');
    const amount = document.createElement('b');
    name.textContent = label;
    amount.textContent = price;
    node.append(name, amount);
    print.append(node);
  }
  const unitText = cents => useCNY ? ' · 参考单价 ' + priceText(cents) : ' × ' + priceText(cents);
  heading('出库订单');
  fees.orders.forEach(({weight, pack, qty, unit, subtotal}, i) => {
    const w = WEIGHTS.find(w => w.id === weight);
    const p = PACKS.find(p => p.id === pack);
    row(`${i+1}. ${w.id} ${w.name}（${w.range}） · ${packName(p)} · ${number(qty)} 单${unitText(unit)}`, subtotal);
  });
  row('出库及包材费用', fees.outbound);
  heading('入库及增值服务');
  for (const s of SERVICES) row(`${s.name} · ${number(services[s.id])} 件${unitText(s.fee)}`, services[s.id] * s.fee);
  row('入库及增值服务合计', fees.shelf + fees.returns + fees.other);
  heading(`仓储费用 · ${volume} CBM · 当前库龄 ${age} 天 · 继续存放 ${days} 天`);
  if (Number(volume) > 0) {
    for (const t of fees.breakdown) row(`${interval(t.from,t.to)} · ${t.days} 天${unitText(t.rate)} / CBM / 天`, t.subtotal);
  }
  row('仓储费用合计', fees.storage);
  row('预计总费用', fees.total, true);
  const notes = renderNotes(priceConfig);
  if (notes.length) lines.push('', '计费说明', ...notes);
  quoteText = lines.join('\n');
  if ($('manual-copy').open) {
    const textarea = $('manual-copy').querySelector('textarea');
    textarea.value = quoteText;
    textarea.select();
  }
}

let toastTimer;
function notify(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 2400);
}
function reset() {
  for (const id of fields) $(id).value = $(id).dataset.valid = '';
  for (const id of ['storage','services']) $(id).open = false;
  $('orders').replaceChildren();
  addOrder('1000');
}
$('calculator').addEventListener('input', event => {
  const field = event.target;
  if (field.closest('.fx-editor')) return;
  if (field.matches('input')) {
    const decimal = field.id === 'volume';
    const original = field.value.trim().replace(/，/g, ',');
    const value = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(original) ? original.replace(/,/g, '') : original;
    const valid = decimal ? /^\d*(?:\.\d*)?$/.test(value) : /^\d*$/.test(value);
    if (!valid || value.length > 40 || Number(value) > 999999999) {
      field.value = field.dataset.valid;
      notify(!valid ? (decimal ? '请输入非负体积，可含小数' : '请输入非负整数') : '输入超出范围，最大值为 999,999,999');
      return;
    }
    field.value = field.dataset.valid = value;
  }
  update();
});
$('calculator').addEventListener('change', event => {
  if (event.target.matches('select')) update();
});
$('calculator').addEventListener('focusout', event => {
  const field = event.target;
  if (!field.matches('input') || field.closest('.fx-editor')) return;
  const normalized = field.value.replace(/\.$/, '').replace(/^0+(?=\d)/,'').replace(/^\./,'0.');
  if (field.value !== normalized) {
    field.value = field.dataset.valid = normalized;
    update();
  }
});
$('add-order').addEventListener('click', () => addOrder().querySelector('select').focus());
$('orders').addEventListener('click', event => {
  const button = event.target.closest('.remove-order');
  if (!button) return;
  button.closest('.order').remove();
  renumber();
});
$('reset').addEventListener('click', () => {
  reset();
  notify('已恢复默认示例');
});
$('copy').addEventListener('click', async () => {
  if (!ready || !quoteText) return;
  const text = quoteText;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (!ready || text !== quoteText) return;
    const dialog = $('manual-copy');
    const textarea = dialog.querySelector('textarea');
    textarea.value = text;
    dialog.showModal();
    textarea.select();
    if (!document.execCommand('copy')) return;
    dialog.close();
  }
  notify('已复制报价明细');
});
$('print').addEventListener('click', () => {
  if (ready && quoteText) window.print();
});
// 手机端也能在费用明细旁直接切换币种和调整汇率。
const summaryEditor = document.querySelector('.fx-editor').cloneNode(true);
summaryEditor.querySelector('input').id = 'summary-rate';
summaryEditor.querySelector('button').id = 'summary-restore';
$('summary-fx').append(summaryEditor);
const rateInputs = [$('exchange-rate'), $('summary-rate')];

function refreshCurrency(editing = null) {
  if (!ready) return;
  $('currency-myr').setAttribute('aria-pressed', String(!useCNY));
  $('currency-cny').setAttribute('aria-pressed', String(useCNY));
  $('toggle-currency').querySelector('span').textContent = useCNY ? '切换为马币' : '切换为人民币';
  document.querySelector('.fx-strip').hidden = !useCNY;
  $('summary-fx').hidden = $('fx-note').hidden = !useCNY;
  $('rate-source').textContent = rateSource() + ' · 可自行调整';
  $('fx-note').textContent = rateSource() + '。' + fxNote;
  document.querySelectorAll('.currency-unit').forEach(el => el.textContent = useCNY ? 'CNY' : 'RM');
  for (const field of rateInputs) {
    if (field !== editing) field.value = exchangeRate;
  }
  showRates();
  update();
}

function changeCurrency(cny) {
  useCNY = cny;
  refreshCurrency();
  const url = new URL(location.href);
  if (cny) url.searchParams.set('currency', 'CNY');
  else url.searchParams.delete('currency');
  history.replaceState(history.state, '', url);
}
$('currency-myr').addEventListener('click', () => changeCurrency(false));
$('currency-cny').addEventListener('click', () => changeCurrency(true));
$('toggle-currency').addEventListener('click', () => changeCurrency(!useCNY));

for (const field of rateInputs) {
  let savedRate;
  field.addEventListener('focus', () => { savedRate = exchangeRate; });
  field.addEventListener('input', () => {
    const value = field.value.trim();
    field.setAttribute('aria-invalid', String(!validRate(value)));
    if (validRate(value)) {
      exchangeRate = String(Number(value));
      refreshCurrency(field);
    }
  });
  field.addEventListener('blur', () => {
    if (!validRate(field.value.trim())) {
      exchangeRate = savedRate || CNY_REFERENCE.rate;
      notify('汇率须大于 0、小于 100，最多 6 位小数。已恢复原值。');
    }
    field.removeAttribute('aria-invalid');
    refreshCurrency();
  });
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter') field.blur();
    if (event.key === 'Escape') {
      exchangeRate = field.value = savedRate;
      field.blur();
    }
  });
}
for (const button of document.querySelectorAll('.fx-editor button')) {
  button.addEventListener('click', () => {
    exchangeRate = CNY_REFERENCE.rate;
    refreshCurrency();
    notify('已恢复参考汇率');
  });
}

// 加载时不使用本地默认值报价。失联时暂停报价，保留所有客户输入供恢复后重算。
function pausePricing(failed = false) {
  ready = false;
  quoteText = '';
  $('copy').disabled = $('print').disabled = true;
  $('print-quote').replaceChildren();
  if ($('manual-copy').open) $('manual-copy').close();
  document.body.dataset.pricing = failed ? 'error' : priceConfig ? 'checking' : 'loading';
  $('price-message').textContent = failed
    ? '暂时无法获取最新收费标准，已暂停报价。请检查网络后重试。'
    : '正在获取最新收费标准…';
  $('price-status').hidden = false;
}

let pending;
let pollTimer;
function cancelCheck() {
  clearTimeout(pollTimer);
  pending?.abort();
  pending = null;
}

async function refreshPrices() {
  if (pending || document.hidden) return;
  clearTimeout(pollTimer);
  if (!navigator.onLine) {
    pausePricing(true);
    return;
  }
  const request = new AbortController();
  pending = request;
  const timeout = setTimeout(() => request.abort(), 12000);
  try {
    const response = await fetch('/api/prices', {
      cache: 'no-store', credentials: 'omit', signal: request.signal,
    });
    if (!response.ok) throw new Error('收费标准暂不可用');
    const { version, config } = await response.json();
    if (pending !== request) return;
    if (!Number.isSafeInteger(version) || version < 0 || version < priceVersion) {
      throw new Error('收费标准版本无效');
    }
    const next = applyConfig(config);
    const changed = version !== priceVersion || JSON.stringify(next) !== JSON.stringify(priceConfig);
    if (changed || !ready) {
      const firstLoad = !priceConfig;
      priceConfig = next;
      priceVersion = version;
      showTerms(priceConfig);
      ready = true;
      refreshCurrency(document.activeElement);
      delete document.body.dataset.pricing;
      $('price-status').hidden = true;
      if (!firstLoad && changed) notify('收费标准已更新，已按新费率重新计算');
    }
  } catch {
    if (pending === request) pausePricing(true);
  } finally {
    clearTimeout(timeout);
    if (pending === request) {
      pending = null;
      if (!document.hidden) pollTimer = setTimeout(refreshPrices, 60000);
    }
  }
}

function recheckPrices() {
  if (pending || document.hidden) return;
  pausePricing();
  refreshPrices();
}

$('retry-prices').addEventListener('click', event => {
  event.preventDefault();
  recheckPrices();
});
window.addEventListener('offline', () => {
  cancelCheck();
  pausePricing(true);
});
window.addEventListener('online', recheckPrices);
window.addEventListener('pageshow', event => {
  if (event.persisted) recheckPrices();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelCheck();
  else recheckPrices();
});

reset();
recheckPrices();

const formats = $('formats');
$('download-rates').onclick = () => {
  if (!ready) return;
  $('export-info').textContent = (useCNY ? '人民币参考价 · 1 MYR = ' + exchangeRate + ' CNY' : '马币 MYR') +
    '，包含出库、仓储、增值服务和计费说明。';
  formats.showModal();
};
$('cancel-save').onclick = () => formats.close();
for (const button of formats.querySelectorAll('[data-save]')) {
  button.onclick = async () => {
    const format = button.dataset.save;
    const buttons = formats.querySelectorAll('button');
    buttons.forEach(b => b.disabled = true);
    try {
      const { saveSheet } = await import('./download.js');
      if (!pending) await refreshPrices();
      if (!ready || pending) throw Error();
      if (!formats.open) return;
      saveSheet(format, useCNY ? 'CNY' : 'MYR', exchangeRate, priceVersion);
      formats.close();
    } catch {
      $('export-info').textContent = '未能下载，请检查网络后重试。';
    } finally {
      buttons.forEach(b => b.disabled = false);
    }
  };
}
