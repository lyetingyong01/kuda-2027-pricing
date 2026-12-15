import { processRequest } from './handlers.js';

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const limit = 32 * 1024;
  if (Number(req.headers['content-length']) > limit) throw new RangeError();
  const parsed = req.body;
  let raw;
  if (parsed === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new RangeError();
      chunks.push(chunk);
    }
    raw = Buffer.concat(chunks).toString('utf8');
  } else if (Buffer.isBuffer(parsed)) raw = parsed.toString('utf8');
  else if (typeof parsed === 'string') raw = parsed;
  else raw = JSON.stringify(parsed);
  if (Buffer.byteLength(raw) > limit) throw new RangeError();
  return JSON.parse(raw);
}

export async function handle(req, res, route, database, secure = true) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  let body;
  if (req.method === 'POST') {
    try { body = await readBody(req); }
    catch { return send(res, 400, { error: '请求数据过大或格式不正确。' }); }
  }
  try {
    const result = await processRequest({
      route, method: req.method, headers: req.headers, body,
      db: database(), secure, initialPassword: process.env.KUDA_INITIAL_PASSWORD,
    });
    if (result.cookie) res.setHeader('Set-Cookie', result.cookie);
    if (result.status === 429) res.setHeader('Retry-After', '900');
    send(res, result.status, result.data);
  } catch {
    send(res, 503, { error: '服务配置暂不可用，请稍后重试。' });
  }
}
