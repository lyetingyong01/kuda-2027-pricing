import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { get, head, put, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob';

// 预览与生产有独立的服务端密钥、对象路径和管理员凭证。
export function store() {
  const scope = process.env.VERCEL_ENV;
  const secret = process.env.KUDA_STORE_SECRET;
  if (!['production', 'preview'].includes(scope) || !secret || Buffer.from(secret, 'base64url').length !== 32) {
    throw new Error('Missing server configuration');
  }
  const key = Buffer.from(secret, 'base64url');
  const file = 'kuda/' + scope + '/ledger-v1.bin';

  return {
    async read(forWrite = false) {
      // 写操作先取存储 API 的版本号，再读最新数据。下载响应的 ETag 可能带 HTTP 引号。
      // 如果两次请求之间发生更新，下方的 ifMatch 仍会阻止覆盖。
      let meta;
      if (forWrite) {
        try { meta = await head(file); }
        catch (error) {
          if (error instanceof BlobNotFoundError) return null;
          throw error;
        }
        if (!meta.etag) throw new Error('Missing write precondition');
      }
      const result = await get(file, { access: 'private', useCache: false });
      if (result === null && !meta) return null;
      if (result === null) throw new Error('Missing record');
      if (result.statusCode !== 200 || !result.blob.etag) throw new Error('Invalid read');
      const payload = Buffer.from(await new Response(result.stream).arrayBuffer());
      const decrypt = createDecipheriv('aes-256-gcm', key, payload.subarray(0, 12));
      decrypt.setAAD(Buffer.from(file));
      decrypt.setAuthTag(payload.subarray(12, 28));
      const plain = Buffer.concat([decrypt.update(payload.subarray(28)), decrypt.final()]);
      const state = JSON.parse(plain.toString('utf8'));
      if (!state?.history?.length || !state.password?.digest) throw new Error('Invalid state');
      return { state, etag: meta?.etag ?? result.blob.etag };
    },
    async write(state, etag) {
      const iv = randomBytes(12);
      const encrypt = createCipheriv('aes-256-gcm', key, iv);
      encrypt.setAAD(Buffer.from(file));
      const data = Buffer.concat([encrypt.update(JSON.stringify(state), 'utf8'), encrypt.final()]);
      const payload = Buffer.concat([iv, encrypt.getAuthTag(), data]);
      // 首次创建禁止覆盖；后续写入须匹配刚读取的 ETag，防止并行发布丢失版本。
      try {
        await put(file, payload, {
          access: 'private', addRandomSuffix: false, contentType: 'application/octet-stream',
          allowOverwrite: !!etag, ...(etag ? { ifMatch: etag } : {})
        });
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError || /already exists/i.test(error.message)) {
          throw Object.assign(new Error('Version changed'), { code: 'CONFLICT' });
        }
        throw error;
      }
    }
  };
}
