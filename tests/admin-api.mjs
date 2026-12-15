import test from 'node:test';
import assert from 'node:assert/strict';
import { processRequest } from '../server/handlers.js';
import { DEFAULT_CONFIG } from '../public/config.js';

// 只在内存中执行。每次测试都用独立快照和临时测试密码。
const initialPassword = crypto.randomUUID();
const newPassword = crypto.randomUUID();
const host = '127.0.0.1:3100';
const config = { ...DEFAULT_CONFIG, baseS: 61, rate2: 125, announcement: '本地测试' };

function fixture() {
  let saved = null;
  let revision = 0;
  const db = {
    async read() {
      return structuredClone(saved);
    },
    async write(state, etag) {
      if ((etag ?? null) !== (saved?.etag ?? null)) {
        throw Object.assign(new Error('存储版本已变化'), { code: 'CONFLICT' });
      }
      saved = { state: structuredClone(state), etag: 'test-' + ++revision };
    }
  };

  function request(route, body, cookie, overrides = {}) {
    const headers = { host };
    if (cookie) headers.cookie = cookie;
    if (route === 'admin') {
      headers['x-kuda-admin'] = '1';
      headers['content-type'] = 'application/json';
    }
    if (body !== undefined) headers.origin = 'http://' + host;
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete headers[key];
      else headers[key] = value;
    }
    return processRequest({
      route, method: body === undefined ? 'GET' : 'POST', headers, body,
      secure: false, db, initialPassword
    });
  }
  const admin = (cookie, body, headers) => request('admin', body, cookie, headers);
  const login = (password = initialPassword) => admin(null, { action: 'login', password });
  const prices = () => request('prices');
  return { db, request, admin, login, prices };
}

function session(response) {
  assert.equal(response.status, 200);
  assert.match(response.cookie, /;\s*HttpOnly(?:;|$)/i);
  assert.match(response.cookie, /;\s*SameSite=(Strict|Lax)(?:;|$)/i);
  return response.cookie.split(';')[0];
}

function error(response, status) {
  assert.equal(response.status, status);
  assert.deepEqual(Object.keys(response.data), ['error']);
  assert.equal(typeof response.data.error, 'string');
  assert.ok(response.data.error.trim());
}

function checkPublic(response, version, config) {
  assert.equal(response.status, 200);
  const { at } = response.data;
  assert.equal(new Date(at).toISOString(), at);
  assert.deepEqual(response.data, { version, at, config });
}

function checkAdmin(response, version, config, restoredFrom = null) {
  assert.equal(response.status, 200);
  const { at, history } = response.data;
  assert.equal(new Date(at).toISOString(), at);
  assert.deepEqual(response.data, { version, at, config, history });
  assert.deepEqual(history[0], { version, at, config, restoredFrom });
}

test('客户匿名读取当前价格，管理数据及修改接口均需登录', async () => {
  const { prices, request, admin } = fixture();
  checkPublic(await prices(), 1, DEFAULT_CONFIG);
  error(await request('prices', { action: 'publish', version: 1, config }), 405);
  error(await admin(), 401);
  for (const body of [
    { action: 'publish', version: 1, config },
    { action: 'restore', version: 1, target: 1 },
    { action: 'password', currentPassword: initialPassword, newPassword }
  ]) {
    error(await admin(null, body), 401);
  }
  checkPublic(await prices(), 1, DEFAULT_CONFIG);
});

test('登录返回版本和历史，退出即撤销原会话', async () => {
  const { login, admin } = fixture();
  const loggedIn = await login();
  const cookie = session(loggedIn);
  checkAdmin(loggedIn, 1, DEFAULT_CONFIG);
  assert.equal(loggedIn.data.history.length, 1);
  assert.deepEqual((await admin(cookie)).data, loggedIn.data);
  const logout = await admin(cookie, { action: 'logout' });
  assert.equal(logout.status, 200);
  assert.deepEqual(logout.data, { ok: true });
  assert.match(logout.cookie, /Max-Age=0/i);
  error(await admin(cookie), 401);
});

test('拒绝跨站、缺少来源或缺少管理请求头的修改', async () => {
  const { login, admin, prices } = fixture();
  const cookie = session(await login());
  for (const headers of [
    { origin: undefined }, { origin: 'https://example.invalid' }, { 'x-kuda-admin': undefined },
    { 'sec-fetch-site': 'cross-site' }
  ]) {
    error(await admin(cookie, { action: 'publish', version: 1, config }, headers), 403);
  }
  error(await admin(cookie, { action: 'publish', version: 1, config }, { 'content-type': 'text/plain' }), 415);
  error(await admin(cookie, []), 400);
  error(await admin(cookie, null), 400);
  checkPublic(await prices(), 1, DEFAULT_CONFIG);
});

test('发布与恢复均新增快照，历史顺序和客户价格保持一致', async () => {
  const { login, admin, prices } = fixture();
  const original = await login();
  const cookie = session(original);
  const published = await admin(cookie, { action: 'publish', version: 1, config });
  checkAdmin(published, 2, config);
  assert.deepEqual(published.data.history.slice(1), original.data.history);
  checkPublic(await prices(), 2, config);
  const restored = await admin(cookie, { action: 'restore', version: 2, target: 1 });
  checkAdmin(restored, 3, DEFAULT_CONFIG, 1);
  assert.deepEqual(restored.data.history.slice(1), published.data.history);
  assert.deepEqual((await admin(cookie)).data, restored.data);
  checkPublic(await prices(), 3, DEFAULT_CONFIG);
});

test('旧版本的发布或恢复返回 409，保留已发布内容和历史', async () => {
  const { login, admin, prices } = fixture();
  const cookie = session(await login());
  const saved = await admin(cookie, { action: 'publish', version: 1, config });
  checkAdmin(saved, 2, config);
  error(await admin(cookie, { action: 'publish', version: 1, config: DEFAULT_CONFIG }), 409);
  error(await admin(cookie, { action: 'restore', version: 1, target: 1 }), 409);
  assert.deepEqual((await admin(cookie)).data, saved.data);
  checkPublic(await prices(), 2, config);
});

test('并发发布同一版本时仅首个写入生效，存储冲突返回 409', async () => {
  const { login, admin, prices } = fixture();
  const cookie = session(await login());
  const options = [config, { ...config, bag: 55 }];
  const results = await Promise.all(options.map(candidate =>
    admin(cookie, { action: 'publish', version: 1, config: candidate })));
  const winner = results.findIndex(result => result.status === 200);
  assert.notEqual(winner, -1);
  checkAdmin(results[winner], 2, options[winner]);
  error(results[1 - winner], 409);
  assert.equal((await admin(cookie)).data.history.length, 2);
  checkPublic(await prices(), 2, options[winner]);
});

test('非法配置、未知操作和无效恢复请求不生成新版本', async () => {
  const { login, admin, prices } = fixture();
  const original = await login();
  const cookie = session(original);
  const incomplete = { ...config };
  delete incomplete.bag;
  for (const invalid of [
    null, [], incomplete, { ...config, other: 1 }, { ...config, bag: -1 },
    { ...config, rate2: 1.25 }, { ...config, shelf: '10' },
    { ...config, maxS: config.maxM }, { ...config, end2: config.freeDays },
    { ...config, end3: config.end2 }, { ...config, title: ' ' },
    { ...config, announcement: '字'.repeat(301) }, { ...config, notes: '行\n'.repeat(21) }
  ]) {
    error(await admin(cookie, { action: 'publish', version: 1, config: invalid }), 400);
  }
  error(await admin(cookie, { action: 'unknown' }), 400);
  error(await admin(cookie, { action: 'restore', version: 1, target: -1 }), 400);
  error(await admin(cookie, { action: 'restore', version: 1, target: 1 }), 400);
  error(await admin(cookie, { action: 'publish', version: 1, config: DEFAULT_CONFIG }), 400);
  assert.deepEqual((await admin(cookie)).data, original.data);
  checkPublic(await prices(), 1, DEFAULT_CONFIG);
});

test('新密码长度限制为 12 至 128 个字符，拒绝无效输入后原密码仍生效', async () => {
  const { login, admin } = fixture();
  const cookie = session(await login());
  for (const invalid of ['A'.repeat(11), 'A'.repeat(129)]) {
    error(await admin(cookie, {
      action: 'password', currentPassword: initialPassword, newPassword: invalid
    }), 400);
  }
  session(await login());
});

test('已登录仍须提供正确的当前密码才能修改密码', async () => {
  const { login, admin } = fixture();
  const cookie = session(await login());
  const rejected = await admin(cookie, {
    action: 'password', currentPassword: 'Not-The-Local-Password', newPassword
  });
  error(rejected, 400);
  session(await login(initialPassword));
});

test('修改密码后原密码与旧会话失效，已发布版本保持不变', async () => {
  const { db, login, admin, prices } = fixture();
  const cookie = session(await login());
  const otherCookie = session(await login());
  assert.notEqual(cookie, otherCookie);
  assert.equal((await admin(otherCookie)).status, 200);
  const saved = await admin(cookie, { action: 'publish', version: 1, config });
  checkAdmin(saved, 2, config);
  const changed = await admin(cookie, { action: 'password', currentPassword: initialPassword, newPassword });
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.data, { ok: true });
  assert.match(changed.cookie, /Max-Age=0/i);
  error(await admin(cookie), 401);
  error(await admin(otherCookie), 401);
  error(await login(initialPassword), 401);
  const fresh = await login(newPassword);
  session(fresh);
  assert.deepEqual(fresh.data, saved.data);
  checkPublic(await prices(), 2, config);
  const serialized = JSON.stringify(await db.read());
  assert.ok(!serialized.includes(initialPassword) && !serialized.includes(newPassword), '不得保存明文密码');
});

test('连续五次密码错误后限制第六次登录，客户仍能读取价格', async () => {
  const { login, prices } = fixture();
  for (let i = 0; i < 5; i++) error(await login('Incorrect-Local-Test'), 401);
  error(await login('Incorrect-Local-Test'), 429);
  checkPublic(await prices(), 1, DEFAULT_CONFIG);
});
