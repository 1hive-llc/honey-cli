import { createHash, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export function loopbackHost(host: string) {
  return ['127.0.0.1', '::1', '[::1]', 'localhost'].includes(host);
}

export async function readSignerToken(path: string): Promise<string> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > 1024 || (info.mode & 0o077)) throw new Error();
      const token = (await file.readFile('utf8')).trim();
      if (!/^[A-Za-z0-9._~+/=-]{32,1024}$/.test(token)) throw new Error();
      return token;
    } finally {
      await file.close();
    }
  } catch {
    throw new Error('Signer token requires a private regular file containing a bearer token of at least 32 characters.');
  }
}

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

export function bearerAuthenticator(token: string) {
  const expected = digest(token);
  return (authorization: string | undefined) => {
    const match = /^Bearer ([A-Za-z0-9._~+/=-]+)$/i.exec(authorization ?? '');
    return match !== null && timingSafeEqual(expected, digest(match[1]!));
  };
}
