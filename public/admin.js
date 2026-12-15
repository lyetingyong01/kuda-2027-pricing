import { validateConfig, diffConfig, previewRows, weightRanges, renderNotes } from '/config.js';

const $ = id => document.getElementById(id);
const amount = cents => (cents / 100).toFixed(2);
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
});
const stamp = value => value ? dateFormat.format(new Date(value)) + '（马来西亚时间）' : '初始版本';

let active = 'outbound';
let current = null;
let draft = null;
let restoreTarget = null;
let dirty = false;
let busy = false;

// 所有可编辑文案只以文本形式显示，历史版本和预览不解析 HTML。
function node(tag, text = '', className = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

const numeric = new Map();
const services = [
  ['shelf', '商品上架'], ['returns', '普通退货处理'], ['label', '贴标／换标'],
  ['repack', '普通换包装／简单装盒'], ['pickup', '退仓自提']
];

function fields(parent, entries) {
  for (const [key, name, unit = 'RM'] of entries) {
    const item = node('div');
    const label = node('label', name);
    label.htmlFor = key;
    const box = node('div', '', unit === 'RM' ? 'numeric' : 'numeric suffix');
    const input = node('input');
    input.id = key;
    input.inputMode = unit === 'RM' ? 'decimal' : 'numeric';
    input.autocomplete = 'off';
    input.required = true;
    input.setAttribute('aria-label', name + '（' + unit + '）');
    box.append(input, node('span', unit));
    item.append(label, box);
    $(parent).append(item);
    numeric.set(key, {name, unit, input});
  }
}

function setupFields() {
  fields('base-inputs', [['baseS', 'S 小件'], ['baseM', 'M 中件'], ['baseL', 'L 大件']]);
  fields('weight-inputs', [['maxS', 'S 小件上限', 'g'], ['maxM', 'M 中件上限', 'g'], ['maxL', 'L 大件上限', 'g']]);
  fields('pack-inputs', [['bag', '快递袋'], ['wrap', '气泡膜'], ['column', '气泡柱'], ['box', '纸箱']]);
  fields('free-input', [['freeDays', '免费天数', '天']]);
  fields('storage-inputs', [
    ['end2', '第二档截止日', '天'], ['rate2', '第二档每日收费'],
    ['end3', '第三档截止日', '天'], ['rate3', '第三档每日收费'], ['rate4', '第四档每日收费']
  ]);
  fields('service-inputs', services);
}

function readConfig() {
  const value = { title: $('title').value, announcement: $('announcement').value, notes: $('notes').value };
  for (const [key, {name, unit, input}] of numeric) {
    const text = input.value.trim();
    const decimal = unit === 'RM';
    if (decimal ? !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text) : !/^\d+$/.test(text)) {
      input.setAttribute('aria-invalid', 'true');
      throw new Error(name + (decimal ? '须为非负金额，最多两位小数。' : '须为非负整数。'));
    }
    value[key] = decimal ? Math.round(Number(text) * 100) : Number(text);
  }
  return validateConfig(value);
}

function fillConfig() {
  for (const [key, value] of Object.entries(current.config)) {
    $(key).value = numeric.get(key)?.unit === 'RM' ? amount(value) : value;
  }
  refresh();
}

function previewExtra(config) {
  const extra = $('preview-extra');
  extra.replaceChildren();
  if (active === 'outbound') return;
  const heading = node('div', '', 'row');
  const titles = {storage: '仓储收费', services: '入库及增值服务', content: '计费说明'};
  heading.append(node('h3', titles[active]));
  extra.append(heading);
  if (active === 'content') {
    const list = node('ul');
    list.append(...renderNotes(config).map(text => node('li', text)));
    extra.append(list);
    return;
  }
  const storage = active === 'storage';
  heading.append(node('small', storage ? 'RM / CBM / 天' : 'RM / 件'));
  const rows = storage ? [
    ...(config.freeDays ? [['第1–' + config.freeDays + '天', '免费']] : []),
    ['第' + (config.freeDays + 1) + '–' + config.end2 + '天', config.rate2],
    ['第' + (config.end2 + 1) + '–' + config.end3 + '天', config.rate3],
    ['第' + (config.end3 + 1) + '天起', config.rate4]
  ] : [
    ['卸货', '免费'], ...services.map(([key, name]) => [name, config[key]]),
    ['多件商品附加费', '免费'], ['复杂组装及加工', '单独报价']
  ];
  const frame = node('div', '', 'frame');
  const table = node('table');
  for (const [label, fee] of rows) {
    const price = typeof fee === 'number' ? (storage && !fee ? '免费' : 'RM ' + amount(fee)) : fee;
    table.insertRow().append(node('th', label), node('td', price));
  }
  frame.append(table);
  extra.append(frame);
}

function preview(config) {
  $('preview-title').textContent = config.title;
  $('preview-announcement').textContent = config.announcement;
  $('preview-announcement').hidden = !config.announcement;
  const row = node('tr');
  row.append(node('th', '服务项目'));
  const ranges = weightRanges(config);
  ['S 小件', 'M 中件', 'L 大件'].forEach((name, index) => {
    const th = node('th', name);
    th.append(node('small', ranges[index]));
    row.append(th);
  });
  const table = $('preview');
  table.tHead.replaceChildren(row);
  const body = table.tBodies[0];
  body.replaceChildren();
  const oldPrices = previewRows(current.config);
  let edited = false;
  previewRows(config).forEach((pack, i) => {
    const line = body.insertRow();
    line.append(node('th', pack.name));
    for (const size of ['s','m','l']) {
      const changed = pack[size] !== oldPrices[i][size];
      if (changed) edited = true;
      line.append(node('td', amount(pack[size]), changed ? 'edited' : ''));
    }
  });
  $('preview-note').textContent = edited ? '蓝色数字为本次调整的价格。' : '综合收费为基础出库费与一种包材费之和。';
  previewExtra(config);
}

function comparison(changes) {
  const list = node('dl');
  for (const {label, before, after} of changes) {
    const row = node('div');
    const values = node('dd');
    const long = before.length + after.length > 26 || before.includes('\n') || after.includes('\n');
    if (long) values.className = 'stack';
    values.append(node('span', before), node('span', long ? '↓' : '→'),
      node('span', after));
    row.append(node('dt', label), values);
    list.append(row);
  }
  return list;
}

function refresh() {
  $('fields').querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  $('pending').replaceChildren();
  $('form-error').textContent = '';
  try {
    draft = readConfig();
    const changes = diffConfig(current.config, draft);
    dirty = changes.length > 0;
    $('draft-state').textContent = dirty ? '有 ' + changes.length + ' 项待发布' : '与已发布版本一致';
    if (dirty) $('pending').append(comparison(changes));
    preview(draft);
  } catch (error) {
    draft = null;
    dirty = true;
    $('form-error').textContent = error.message;
    $('draft-state').textContent = '请检查输入后再发布';
    $('preview-note').textContent = '部分输入无效，当前预览保留上次有效的数值。';
  }
  updateButtons();
}

function setTab(tab) {
  active = tab;
  for (const button of $('tabs').children) {
    const key = button.getAttribute('aria-controls');
    button.setAttribute('aria-pressed', String(key === active));
    $(key).hidden = key !== active;
  }
  if (draft) previewExtra(draft);
}

function showHistory() {
  const versions = $('versions');
  versions.replaceChildren();
  current.history.forEach((version, index, all) => {
    const block = node('section', '', 'version');
    const top = node('div', '', 'row');
    const meta = node('div');
    const heading = node('h3', '第 ' + version.version + ' 版');
    meta.append(heading, node('p', stamp(version.at), 'timestamp'));
    if (version.restoredFrom) meta.append(node('p', '从第 ' + version.restoredFrom + ' 版恢复', 'hint'));
    top.append(meta);
    if (version.version === current.version) {
      heading.append(node('span', '当前版本'));
    } else {
      const restore = node('button', '恢复此版', 'secondary');
      restore.dataset.restore = version.version;
      restore.addEventListener('click', () => openRestore(version));
      top.append(restore);
    }
    block.append(top);
    const previous = all[index + 1];
    if (previous) {
      const changes = diffConfig(previous.config, version.config);
      block.append(changes.length ? comparison(changes) : node('p', '内容与上一版一致。', 'hint'));
    } else {
      block.append(node('p', version.version === 1 ? '初始收费标准' : '最早保留的版本', 'hint'));
    }
    versions.append(block);
  });
  $('history-dialog').showModal();
  $('history-dialog').scrollTop = 0;
}

function openRestore(version) {
  restoreTarget = version.version;
  const changes = diffConfig(current.config, version.config);
  $('restore-changes').replaceChildren(comparison(changes));
  $('restore-error').textContent = '';
  $('restore-message').textContent = changes.length
    ? '将第 ' + version.version + ' 版发布为新版本，保留全部历史记录。' + (dirty ? '未发布的编辑将被替换。' : '')
    : '第 ' + version.version + ' 版内容已与当前发布版本一致。';
  $('confirm-restore').disabled = !changes.length;
  $('restore-dialog').showModal();
}

function updateButtons() {
  $('login').disabled = $('password').disabled = $('reveal').disabled = $('fields').disabled = busy;
  $('publish').disabled = busy || !draft || !dirty;
  $('discard').disabled = busy || !dirty;
  for (const id of ['history', 'logout', 'change-password', 'save-password', 'confirm-restore',
                     'cancel-restore', 'cancel-password']) $(id).disabled = busy;
}

function feedback(message = '', failed = false) {
  $('feedback').classList.toggle('error', failed);
  $('feedback').textContent = message;
}

function closeDialogs() {
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  $('password-form').reset();
}

function signedOut(message = '') {
  closeDialogs();
  current = draft = restoreTarget = null;
  dirty = false;
  $('admin').hidden = $('account').hidden = true;
  $('sign-in').hidden = false;
  $('login-error').textContent = message;
  $('login-form').reset();
  $('fields').querySelectorAll('input,textarea').forEach(input => { input.value = ''; });
  for (const id of ['versions', 'restore-changes', 'pending', 'preview-extra', 'preview-announcement',
                    'preview-title', 'version-info', 'feedback']) $(id).replaceChildren();
  $('preview').tBodies[0].replaceChildren();
  $('preview').tHead.replaceChildren();
  window.scrollTo(0,0);
}

function signedIn(data, message) {
  closeDialogs();
  $('login-form').reset();
  passwordVisibility(false);
  if (!numeric.size) setupFields();
  if (!current) setTab('outbound');
  current = data;
  $('version-info').textContent = '已发布第 ' + data.version + ' 版 · ' + stamp(data.at);
  fillConfig();
  $('sign-in').hidden = true;
  $('account').hidden = $('admin').hidden = false;
  feedback(message);
  window.scrollTo(0,0);
}

async function request(action, payload = {}) {
  const response = await fetch('/api/admin', {
    cache: 'no-store',
    credentials: 'same-origin',
    method: action ? 'POST' : 'GET',
    headers: {'Content-Type': 'application/json', 'X-Kuda-Admin': '1'},
    body: action ? JSON.stringify({action, ...payload}) : undefined
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = new Error(result?.error || '请求未成功，请稍后再试。');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function perform(action, payload) {
  if (busy) return;
  busy = true;
  updateButtons();
  feedback();
  for (const id of ['login-error','password-error','restore-error']) $(id).textContent = '';
  if (action === 'login') $('login').textContent = '登录中…';
  if (action === 'publish') $('publish').querySelector('span').textContent = '发布中…';
  try {
    const data = await request(action, payload);
    if (action === 'logout' || action === 'password') {
      signedOut(action === 'password' ? '密码已修改，请使用新密码登录。' : '');
    } else {
      const message = action === 'publish' ? '已发布第 ' + data.version + ' 版，客户页面将使用新设置。' :
        action === 'restore' ? '已恢复第 ' + payload.target + ' 版并发布为第 ' + data.version + ' 版。' : '';
      signedIn(data, message);
    }
  } catch (error) {
    const message = error.status ? error.message : '无法连接管理服务，请检查网络后再试。';
    if (error.status === 401) {
      signedOut(!action || action === 'logout' ? '' : message);
    } else if (!current) {
      $('login-error').textContent = message;
    } else if (error.status === 409) {
      closeDialogs();
      feedback(message, true);
      const reload = node('button', '刷新版本');
      reload.addEventListener('click', () => location.reload());
      $('feedback').append(reload);
      $('feedback').scrollIntoView({block: 'center'});
    } else if (action === 'password') {
      $('password-error').textContent = message;
    } else if (action === 'restore') {
      $('restore-error').textContent = message;
    } else {
      feedback(message, true);
      $('feedback').scrollIntoView({block: 'center'});
    }
  } finally {
    busy = false;
    $('login').textContent = '登录';
    $('publish').querySelector('span').textContent = '保存并发布';
    updateButtons();
  }
}

function passwordVisibility(visible) {
  $('password').type = visible ? 'text' : 'password';
  $('reveal').setAttribute('aria-label', visible ? '隐藏密码' : '显示密码');
  $('reveal').setAttribute('aria-pressed', String(visible));
}
$('reveal').addEventListener('click', () => passwordVisibility($('password').type === 'password'));
$('login-form').addEventListener('submit', event => {
  event.preventDefault();
  const password = $('password').value;
  $('password').value = '';
  passwordVisibility(false);
  perform('login', {password});
});
$('password-form').addEventListener('submit', event => {
  event.preventDefault();
  const currentPassword = $('current-password').value;
  const newPassword = $('new-password').value;
  const matches = newPassword === $('repeat-password').value;
  event.target.reset();
  if (!matches) {
    $('password-error').textContent = '两次新密码不一致，请重新输入。';
    return;
  }
  perform('password', {currentPassword, newPassword});
});

const canLeave = () => !dirty || confirm('仍有未发布的更改，确定放弃吗？');
$('change-password').addEventListener('click', () => {
  if (!canLeave()) return;
  $('password-error').textContent = '';
  $('password-dialog').showModal();
});
$('password-dialog').addEventListener('close', () => $('password-form').reset());
$('logout').addEventListener('click', () => { if (canLeave()) perform('logout'); });
$('fields').addEventListener('input', () => { feedback(); refresh(); });
$('tabs').addEventListener('click', event => {
  const tab = event.target.closest('button');
  if (tab) setTab(tab.getAttribute('aria-controls'));
});
$('publish').addEventListener('click', () => {
  refresh();
  if (dirty && draft) perform('publish', {version: current.version, config: draft});
});
$('discard').addEventListener('click', () => {
  if (canLeave()) { feedback(); fillConfig(); }
});
$('history').addEventListener('click', showHistory);
const previewInView = () => $('preview-panel').getBoundingClientRect().top < innerHeight / 2;
$('jump-preview').addEventListener('click', () => {
  $(previewInView() ? 'tabs' : 'preview-panel').scrollIntoView({block: 'start'});
});
window.addEventListener('scroll', () => {
  if (current && innerWidth <= 700) $('jump-preview').textContent = previewInView() ? '编辑' : '预览';
}, {passive: true});
$('confirm-restore').addEventListener('click', () => perform('restore', {target: restoreTarget, version: current.version}));
$('close-history').addEventListener('click', () => $('history-dialog').close());
$('cancel-restore').addEventListener('click', () => $('restore-dialog').close());
$('cancel-password').addEventListener('click', () => $('password-dialog').close());
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('cancel', e => {
  if (busy) e.preventDefault();
}));
window.addEventListener('beforeunload', event => {
  if (dirty) { event.preventDefault(); event.returnValue = true; }
});
window.addEventListener('pageshow', event => {
  if (event.persisted) { signedOut(); perform(); }
});

perform();
