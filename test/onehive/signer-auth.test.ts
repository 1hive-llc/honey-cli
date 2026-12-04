import { request } from 'node:http';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestExternalSignature } from '../../src/onehive/signer-client.js';
import { startSignerDaemon, type UnlockedSigner } from '../../src/onehive/signer-daemon.js';
import type { SignerRequest } from '../../src/onehive/signer-protocol.js';
import { temporaryFixtureDirectory } from '../temp-fixtures.js';

const signer: UnlockedSigner = { address: `0x${'1'.repeat(40)}`, privateKey: `0x${'2'.repeat(64)}`, label: 'synthetic' };
const token = 'synthetic-auth-token-only-for-tests-0123456789';

async function fixture() {
  const directory = await temporaryFixtureDirectory('signer-auth-');
  const tokenFile = join(directory, 'token');
  const auditLogPath = join(directory, 'audit');
  await writeFile(tokenFile, token, { mode: 0o600 });
  return { directory, tokenFile, auditLogPath };
}

afterEach(() => vi.unstubAllEnvs());

describe('signer v1 transport authentication', () => {
  it('refuses to start a TCP listener without a private token or away from loopback', async () => {
    vi.stubEnv('HONEY_SIGNER_TOKEN_FILE', undefined);
    const { tokenFile } = await fixture();
    await expect(startSignerDaemon({ signer, host: '127.0.0.1', port: 0 })).rejects.toThrow('HONEY_SIGNER_TOKEN_FILE');
    await expect(startSignerDaemon({ signer, host: '0.0.0.0', port: 0, tokenFile })).rejects.toThrow('loopback');
    await expect(startSignerDaemon({ signer, host: '127.0.0.1', port: 0, tokenFile: tokenFile + '-missing' })).rejects.toThrow('private regular file');
  });

  it('rejects unauthenticated requests before parsing and redacts credentials on authenticated refusals', async () => {
    const { tokenFile, auditLogPath } = await fixture();
    const daemon = await startSignerDaemon({ signer, host: '127.0.0.1', port: 0, tokenFile, deps: { auditLogPath } });
    const endpoint = daemon.url + '/v1/sign';
    try {
      for (const headers of [undefined, { authorization: 'Bearer incorrect' }]) {
        const response = await fetch(endpoint, { method: 'POST', body: 'invalid JSON', ...(headers ? { headers } : {}) });
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: 'unauthorized' });
      }
      await expect(readFile(auditLogPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
      const response = await fetch(endpoint, {
        method: 'POST', headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ version: 1, requestId: 'request-1' })
      });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ version: 1, requestId: 'request-1', status: 'rejected' });
      expect(await readFile(auditLogPath, 'utf8')).not.toContain(token);
    } finally {
      await daemon.close();
    }
  });

  it('preserves Unix v1 requests and refuses to replace a pre-existing path', async () => {
    const { directory, auditLogPath } = await fixture();
    const socketPath = join(directory, 'signer.sock');
    const daemon = await startSignerDaemon({ signer, socketPath, deps: { auditLogPath } });
    try {
      expect((await stat(socketPath)).mode & 0o777).toBe(0o600);
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const req = request({ socketPath, path: '/v1/sign', method: 'POST' }, res => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
        req.end('{}');
      });
      expect(status).toBe(403);
    } finally {
      await daemon.close();
    }
    await writeFile(socketPath, 'existing fixture');
    await expect(startSignerDaemon({ signer, socketPath })).rejects.toThrow();
    expect(await readFile(socketPath, 'utf8')).toBe('existing fixture');
  });

  it('loads credentials only for a permitted HTTP endpoint and sends them outside the v1 body', async () => {
    const { tokenFile } = await fixture();
    const request = { version: 1, requestId: 'request-1' } as SignerRequest;
    const fetchImpl = vi.fn(async (_url, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${token}`);
      expect(String(init?.body)).not.toContain(token);
      expect(init?.redirect).toBe('error');
      return Response.json({ version: 1, requestId: 'request-1', status: 'rejected' });
    });
    await expect(requestExternalSignature(request, { tokenFile, url: 'http://127.0.0.1:1', fetchImpl })).resolves.toMatchObject({ status: 'rejected' });
    await expect(requestExternalSignature(request, { tokenFile, url: 'http://signer.example.invalid', fetchImpl })).rejects.toThrow('requires HTTPS');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('keeps an echoed bearer token out of client errors', async () => {
    const { tokenFile } = await fixture();
    const request = { version: 1, requestId: 'request-1' } as SignerRequest;
    const url = 'https://signer.example.invalid';
    const response = await requestExternalSignature(request, {
      url, tokenFile, fetchImpl: async () => new Response(token, { status: 500 })
    }).catch(error => error);
    expect(response.message).toContain('HTTP 500');
    expect(response.message).not.toContain(token);
    await expect(requestExternalSignature(request, {
      url, tokenFile,
      fetchImpl: async () => Response.json({ version: 1, requestId: 'request-1', status: 'rejected', message: token })
    })).rejects.toThrow('contained an authentication credential');
  });
});
