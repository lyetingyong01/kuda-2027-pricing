import { randomBytes, scrypt, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DEFAULT_CONFIG, validateConfig, diffConfig } from '../public/config.js';

const derive = promisify(scrypt);
const TTL = 8 * 3600;
const WINDOW = 15 * 60 * 1000;
const hash = value => createHash('sha256').update(value).digest('base64url');
const random = bytes => randomBytes(bytes).toString('base64url');
const failure = (status, error) => ({ status, data: { error } });
const ok = (data, cookie) => ({ status: 200, data, cookie });
const unauthorized = () => failure(401, '请登录管理员账号。');
const conflict = () => failure(409, '数据已更新。请刷新页面，核对最新版本后重试。');

// 时间对应最初费率在双币版本中的发布时间，初次写入保留同一基线。
const ORIGINAL = { version: 1, at: '2026-12-15T02:52:15.094Z', config: DEFAULT_CONFIG, restoredFrom: null };
function snapshot(state, admin = false) {
  const { version, at, config } = state?.history[0] ?? ORIGINAL;
  const view = { version, at, config: validateConfig(config) };
  if (admin) view.history = state.history;
  return view;
}
async function passwordHash(value, salt) {
  return derive(value, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
}
async function passwordRecord(password) {
  const salt = random(16);
  return { salt, digest: (await passwordHash(password, salt)).toString('base64') };
}
async function matches(value, record) {
  if (typeof value !== 'string' || !value || value.length > 128) return false;
  const result = await passwordHash(value, record.salt);
  return timingSafeEqual(result, Buffer.from(record.digest, 'base64'));
}
function sessionCookie(id, secure) {
  const name = secure ? '__Host-kuda_session' : 'kuda_session';
  return name + '=' + id + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    (id ? TTL : 0) + (secure ? '; Secure' : '');
}
function sessionId(headers, secure) {
  const prefix = (secure ? '__Host-' : '') + 'kuda_session=';
  const item = (headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith(prefix));
  const id = item?.slice(prefix.length);
  return id && /^[\w-]{43}$/.test(id) ? hash(id) : null;
}
function validOrigin(headers, secure) {
  const origin = (secure ? 'https://' : 'http://') + headers.host;
  return !!headers.host && headers.origin === origin && headers['x-kuda-admin'] === '1' &&
    (!headers['sec-fetch-site'] || headers['sec-fetch-site'] === 'same-origin');
}

async function execute({ route, method, headers, body, secure = true, db, initialPassword }) {
  if (route === 'prices') {
    if (method !== 'GET') return failure(405, '只支持读取价格。');
    return ok(snapshot((await db.read())?.state));
  }
  if (route !== 'admin') return failure(404, '页面不存在。');
  if (!['POST', 'GET'].includes(method)) return failure(405, '不支持此请求方式。');
  if (method === 'POST') {
    if (!validOrigin(headers, secure)) return failure(403, '请在本站后台操作。');
    if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] || '')) {
      return failure(415, '仅接受 JSON。');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return failure(400, '请求格式无效。');
  }
  const action = method === 'POST' ? body.action : 'read';
  const sid = sessionId(headers, secure);
  if (action !== 'login' && !sid) return unauthorized();

  const record = await db.read(method === 'POST');
  let state = record?.state;
  const now = Date.now();
  const persist = () => db.write(state, record?.etag);
  if (action === 'login') {
    if (!state) {
      if (!initialPassword || initialPassword.length < 12) return failure(503, '管理员初始密码尚未配置。');
      state = { history: [ORIGINAL], password: await passwordRecord(initialPassword), sessions: [], failures: [] };
    }
    const client = hash(headers['x-vercel-forwarded-for'] || headers['x-real-ip'] || 'local');
    state.failures = state.failures.filter(item => item.at > now - WINDOW);
    if (state.failures.filter(item => item.client === client).length >= 5 || state.failures.length >= 40) {
      return failure(429, '登录失败次数过多，请在 15 分钟后再试。');
    }
    if (!await matches(body.password, state.password)) {
      state.failures.push({ client, at: now });
      await persist();
      return failure(401, '管理员密码不正确。');
    }
    state.failures = state.failures.filter(item => item.client !== client);
    const token = random(32);
    state.sessions = state.sessions.filter(item => item.exp > now && item.id !== sid).slice(-9);
    state.sessions.push({ id: hash(token), exp: now + TTL * 1000 });
    await persist();
    return ok(snapshot(state, true), sessionCookie(token, secure));
  }

  if (!state?.sessions.some(item => item.id === sid && item.exp > now)) return unauthorized();
  if (method === 'GET') return ok(snapshot(state, true));
  if (action === 'logout') {
    state.sessions = state.sessions.filter(item => item.id !== sid);
    await persist();
    return ok({ ok: true }, sessionCookie('', secure));
  }
  if (action === 'password') {
    if (!await matches(body.currentPassword, state.password)) return failure(400, '当前密码不正确。');
    if (typeof body.newPassword !== 'string' || body.newPassword.trim().length < 12 ||
        body.newPassword.length > 128 || body.newPassword === body.currentPassword) {
      return failure(400, '新密码应为 12–128 个字符，且不能与当前密码相同。');
    }
    state.password = await passwordRecord(body.newPassword);
    state.sessions = [];
    state.failures = [];
    await persist();
    return ok({ ok: true }, sessionCookie('', secure));
  }
  if (!['publish', 'restore'].includes(action)) return failure(400, '不支持此操作。');
  const current = state.history[0];
  if (body.version !== current.version) return conflict();
  let config;
  if (action === 'restore') {
    const prior = state.history.find(v => v.version === body.target);
    if (!prior || prior.version === current.version) return failure(400, '请选择历史版本。');
    config = validateConfig(prior.config);
  } else {
    try { config = validateConfig(body.config); }
    catch (error) { return failure(400, error.message); }
  }
  if (!diffConfig(current.config, config).length) return failure(400, '内容与当前版本相同，无需发布。');
  state.history.unshift({
    version: current.version + 1, at: new Date().toISOString(), config,
    restoredFrom: action === 'restore' ? body.target : null,
  });
  await persist();
  return ok(snapshot(state, true));
}

// 缓存及日志均不保留请求内容、密码或会话。
export async function processRequest(request) {
  try {
    return await execute(request);
  } catch (error) {
    if (error.code === 'CONFLICT') return conflict();
    console.error('KUDA storage unavailable', error.name);
    return failure(503, '服务暂时不可用，请稍后重试。');
  }
}
