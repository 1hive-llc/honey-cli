import { mkdir, appendFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { fixedHotAllowed } from '@1hive/honey-sdk/profiles';
import { checkCliReceipt } from '../shared-policy.js';
import { dirname, join } from 'node:path';
import { createChainClientFromEnv, rpcUrlFromEnv, type ChainClient } from '../clients/chain.js';
import type { ToolDefinition } from '../tool-types.js';
import { generateConfirmationPhrase, hasFailedPolicy, isHexAddress } from '../policy.js';
import { decryptKeystore, readPassphraseFromFile, readPassphraseInteractively, resolveKeystore } from '../keystore.js';
import { evaluateKeystorePolicy, loadKeystorePolicy } from '../keystore-policy.js';
import { requestExternalSignature } from '../signer-client.js';
import { buildSignerRequest } from '../signer-protocol.js';
import { preflightSubmitPreview } from './tx-preflight.js';
import {
  addressPattern,
  fail,
  ok,
  type ChainId,
  type HexAddress,
  type HexData,
  type OneHiveToolResult,
  type TxPreview
} from '@1hive/honey-sdk/onehive/schemas';

const AUDIT_LOG_PATH = '.pi/sessions/onehive-audit.log';
const WALLETCONNECT_REQUEST_DIR = '.pi/sessions/walletconnect-requests';
const WALLETCONNECT_STORAGE_DB = '.pi/walletconnect/walletconnect.db';
const WALLETCONNECT_QR_DIR = '.pi/sessions/walletconnect-qr';

export type SignerMode = 'safe' | 'walletconnect' | 'ledger' | 'dev-private-key' | 'keystore' | 'external-signer' | 'signer-daemon';
export type TxSimulateInput = { tx: TxPreview; chainId?: ChainId };
export type TxSubmitInput = {
  tx: TxPreview;
  confirmationPhrase: string;
  signerMode?: SignerMode;
  safeAddress?: HexAddress;
  walletConnectSessionTopic?: string;
  keystoreAccount?: string;
  keystoreLabel?: string;
  externalSignerUrl?: string;
  externalSignerSocket?: string;
  walletConnectResendAmbiguous?: boolean;
};
export type WalletConnectPairInput = { waitForApproval?: boolean };
export type WalletConnectSessionOutput = { storageDatabase: string; storagePrefix: string; sessions: Array<{ topic: string; accounts: string[]; methods: string[]; peerName?: string; peerUrl?: string }> };
export type WalletConnectPairOutput = WalletConnectSessionOutput & { qrPath?: string; qrTerminal?: string; status: 'pairing_qr_created' | 'approved' };

export type TxApproveSubmitInput = Omit<TxSubmitInput, 'confirmationPhrase'> & {
  waitForReceipt?: boolean;
  receiptTimeoutMs?: number;
  receiptPollIntervalMs?: number;
};

export type TxReceiptStatus = { status: 'success' | 'reverted' | 'timeout'; blockNumber?: string; gasUsed?: string };

export type TxSubmitOutput = {
  status: 'proposed' | 'submitted';
  mode: SignerMode;
  txHash?: string;
  safeUrl?: string;
  walletConnectQrPath?: string;
  walletConnectQrTerminal?: string;
  walletConnectSessionTopic?: string;
  walletConnectRequestId?: string;
  auditLogPath?: string;
  handoff: Record<string, unknown>;
  receipt?: TxReceiptStatus;
};

type WalletConnectSession = {
  topic: string;
  namespaces: Record<string, { accounts: string[]; methods: string[]; chains?: string[]; events?: string[] }>;
  peer?: { metadata?: { name?: string; url?: string } };
};

type WalletConnectClient = {
  connect(params: { requiredNamespaces: Record<string, { chains: string[]; methods: string[]; events: string[] }> }): Promise<{ uri?: string; approval: () => Promise<WalletConnectSession> }>;
  request<T = unknown>(params: { topic: string; chainId: string; request: { method: string; params: unknown[] } }): Promise<T>;
  ping?(params: { topic: string }): Promise<void>;
  disconnect?(params: { topic: string; reason: typeof disconnectedReason }): Promise<void>;
  on?(event: 'session_delete', listener: (event: { topic: string }) => void): void;
  off?(event: 'session_delete', listener: (event: { topic: string }) => void): void;
  find?(params: { requiredNamespaces: Record<string, { chains: string[]; methods: string[]; events: string[] }> }): WalletConnectSession[];
  session?: { values?: WalletConnectSession[]; get?: (topic: string) => WalletConnectSession; delete?: (topic: string, reason: typeof disconnectedReason) => Promise<void> };
  core?: { relayer?: { transportClose?: () => Promise<void> } };
};

type TxDeps = { manifestPath?: string; client?: ChainClient; sharedCheck?: (tx: TxPreview) => Promise<import('@1hive/honey-sdk/check-transaction').CheckedTransaction>; receiptCheck?: typeof checkCliReceipt; auditLogPath?: string; now?: Date; devPrivateKey?: HexData; walletConnectClient?: WalletConnectClient; walletConnectRequestDir?: string; keystorePassphrase?: string; keystorePassphraseProvider?: (label: string) => Promise<string>; keystoreDir?: string; keystorePolicyPath?: string; externalSignerRequest?: typeof requestExternalSignature };

type WalletConnectRequestRecord = {
  id: string;
  status: 'prepared' | 'request_sent' | 'submitted' | 'rejected' | 'disconnected' | 'ambiguous' | 'failed';
  createdAt: string;
  updatedAt: string;
  tx: ReturnType<typeof redactedTx>;
  request?: Record<string, unknown>;
  topic?: string;
  txHash?: string;
  error?: string;
};

type WalletConnectClientCacheEntry = { key: string; client: Promise<WalletConnectClient> };
const WALLETCONNECT_CLIENT_CACHE_SYMBOL = Symbol.for('onehive.walletconnect.signClientCache');

type WalletConnectGlobalState = typeof globalThis & {
  [WALLETCONNECT_CLIENT_CACHE_SYMBOL]?: WalletConnectClientCacheEntry;
};

function getWalletConnectClientCache(): WalletConnectClientCacheEntry | undefined {
  return (globalThis as WalletConnectGlobalState)[WALLETCONNECT_CLIENT_CACHE_SYMBOL];
}

function setWalletConnectClientCache(entry: WalletConnectClientCacheEntry | undefined): void {
  const state = globalThis as WalletConnectGlobalState;
  if (entry) state[WALLETCONNECT_CLIENT_CACHE_SYMBOL] = entry;
  else delete state[WALLETCONNECT_CLIENT_CACHE_SYMBOL];
}

function redactedTx(tx: TxPreview): Record<string, unknown> {
  return {
    chainId: tx.chainId,
    from: tx.from,
    to: tx.to,
    value: tx.value,
    dataLength: tx.data.length,
    contractName: tx.decoded.contractName,
    method: tx.decoded.method,
    simulationStatus: tx.simulation.status,
    risk: tx.policy.risk
  };
}

function walletConnectRequestId(tx: TxPreview): string {
  return createHash('sha256').update(JSON.stringify({ chainId: tx.chainId, from: tx.from, to: tx.to, value: tx.value, data: tx.data, fundingIntent: tx.fundingIntent, gas: tx.simulation.gasEstimate })).digest('hex').slice(0, 24);
}

function walletConnectRequestPath(id: string, dir = WALLETCONNECT_REQUEST_DIR): string {
  return join(dir, `${id}.json`);
}

async function readWalletConnectRequest(id: string, dir?: string): Promise<WalletConnectRequestRecord | undefined> {
  try {
    return JSON.parse(await readFile(walletConnectRequestPath(id, dir), 'utf8')) as WalletConnectRequestRecord;
  } catch {
    return undefined;
  }
}

async function writeWalletConnectRequest(record: WalletConnectRequestRecord, dir?: string): Promise<string> {
  const path = walletConnectRequestPath(record.id, dir);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(record, null, 2), 'utf8');
  return path;
}

async function writeWalletConnectQr(uri: string, label: string): Promise<{ qrPath: string; qrTerminal: string }> {
  const qrcode = await import('qrcode') as unknown as { toFile(path: string, text: string, options?: Record<string, unknown>): Promise<void>; toString(text: string, options?: Record<string, unknown>): Promise<string> };
  const safeLabel = label.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'pairing';
  const qrPath = join(WALLETCONNECT_QR_DIR, `${safeLabel}.png`);
  await mkdir(dirname(qrPath), { recursive: true });
  await qrcode.toFile(qrPath, uri, { errorCorrectionLevel: 'M', margin: 2, width: 512 });
  const qrTerminal = await qrcode.toString(uri, { type: 'terminal', small: true, margin: 1 });
  return { qrPath, qrTerminal };
}

async function updateWalletConnectRequest(id: string, patch: Partial<WalletConnectRequestRecord>, dir?: string): Promise<string> {
  const existing = await readWalletConnectRequest(id, dir);
  const now = new Date().toISOString();
  const next = { ...(existing ?? { id, createdAt: now, updatedAt: now, tx: {} as ReturnType<typeof redactedTx>, status: 'prepared' as const }), ...patch, updatedAt: now } as WalletConnectRequestRecord;
  return writeWalletConnectRequest(next, dir);
}

async function appendAudit(event: Record<string, unknown>, auditLogPath = AUDIT_LOG_PATH): Promise<string> {
  await mkdir(dirname(auditLogPath), { recursive: true });
  await appendFile(auditLogPath, `${JSON.stringify(event)}\n`, 'utf8');
  return auditLogPath;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function rpcCall<T>(chainId: ChainId, method: string, params: unknown[]): Promise<T> {
  const client = createChainClientFromEnv(chainId);
  let response: Response;
  try {
    response = await fetch(client.rpcUrl ?? rpcUrlFromEnv(chainId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    });
  } catch {
    throw new Error(`RPC ${method} network request failed.`);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`RPC ${method} HTTP ${response.status}.`);
  let payload: unknown;
  try {
    payload = JSON.parse(text) as unknown;
  } catch {
    throw new Error(`RPC ${method} returned malformed JSON.`);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(`RPC ${method} returned an invalid JSON-RPC payload.`);
  const record = payload as { result?: T; error?: { message?: string } };
  if (record.error) throw new Error(`RPC ${method} failed.`);
  if (!('result' in record)) throw new Error(`RPC ${method} response is missing result.`);
  return record.result as T;
}

export async function waitForTxReceipt(input: { chainId: ChainId; txHash: string; timeoutMs?: number; pollIntervalMs?: number }): Promise<TxReceiptStatus> {
  const deadline = Date.now() + (input.timeoutMs ?? 180_000);
  const interval = input.pollIntervalMs ?? 4_000;
  while (Date.now() <= deadline) {
    const receipt = await rpcCall<{ status?: string; blockNumber?: string; gasUsed?: string } | null>(input.chainId, 'eth_getTransactionReceipt', [input.txHash]);
    if (receipt) {
      return {
        status: receipt.status === '0x1' ? 'success' : 'reverted',
        ...(receipt.blockNumber ? { blockNumber: BigInt(receipt.blockNumber).toString() } : {}),
        ...(receipt.gasUsed ? { gasUsed: BigInt(receipt.gasUsed).toString() } : {})
      };
    }
    await sleep(interval);
  }
  return { status: 'timeout' };
}

function safeUrl(safeAddress: HexAddress | undefined, tx: TxPreview): string | undefined {
  const safe = safeAddress ?? (isHexAddress(process.env.SAFE_ADDRESS ?? '') ? process.env.SAFE_ADDRESS as HexAddress : undefined);
  if (!safe) return undefined;
  const params = new URLSearchParams({
    safe: `gno:${safe}`,
    to: tx.to,
    value: tx.value,
    data: tx.data
  });
  return `https://app.safe.global/transactions/tx-builder?${params.toString()}`;
}

function caip2(chainId: ChainId): string {
  return `eip155:${chainId}`;
}

function decimalToHexQuantity(value: string | undefined): HexData {
  return `0x${BigInt(value ?? '0').toString(16)}` as HexData;
}

function walletConnectMetadata() {
  return {
    name: process.env.WALLETCONNECT_METADATA_NAME ?? 'Honey CLI',
    description: process.env.WALLETCONNECT_METADATA_DESCRIPTION ?? 'Safe 1Hive transaction preview handoff.',
    url: process.env.WALLETCONNECT_METADATA_URL ?? 'https://1hive.org',
    icons: (process.env.WALLETCONNECT_METADATA_ICONS ?? 'https://1hive.org/favicon.ico').split(',').map((icon) => icon.trim()).filter(Boolean)
  };
}

function walletConnectStorageInfo(): { storageDatabase: string; storagePrefix: string } {
  return {
    storageDatabase: process.env.WALLETCONNECT_STORAGE_DB ?? WALLETCONNECT_STORAGE_DB,
    storagePrefix: process.env.WALLETCONNECT_STORAGE_PREFIX ?? 'honey-cli'
  };
}

const walletConnectSetupMessage = 'WALLETCONNECT_PROJECT_ID is required for real WalletConnect handoff. Create one in Reown/WalletConnect Cloud and set it in .env.';

function walletConnectProjectId(): string | undefined {
  return process.env.WALLETCONNECT_PROJECT_ID?.trim() || undefined;
}

function isWalletConnectRejection(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if ('code' in error && (error.code === 4001 || error.code === 5000)) return true;
  return 'message' in error && typeof error.message === 'string' &&
    /^user rejected(?: the request)?[.!]?$/i.test(error.message.trim());
}

const disconnectedReason = { code: 6000, message: 'User disconnected.' };
const disconnectedMessage = 'The wallet closed the connection without sending anything. Pair again with honey walletconnect pair.';
const deadSessionMessage = 'The WalletConnect session is no longer live. Pair again with honey walletconnect pair.';
const unreachableMessage = 'The wallet did not answer. Open the wallet app, then try again. The pairing is kept.';
const walletConnectTimeoutMessage = 'WalletConnect session timed out.';
const pingTimeoutMs = 15000;

function isWalletConnectDisconnect(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return ('code' in error && typeof error.code === 'number' && error.code >= 6000 && error.code < 7000)
    || ('message' in error && typeof error.message === 'string' && /^user disconnected[.!]?$/i.test(error.message.trim()));
}

async function withWalletConnectTimeout<T>(operation: Promise<T>, ms = 3000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(walletConnectTimeoutMessage)), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function removeWalletConnectSession(wc: WalletConnectClient, topic: string, notifyPeer: boolean) {
  if (notifyPeer && wc.disconnect) {
    try {
      await withWalletConnectTimeout(wc.disconnect({ topic, reason: disconnectedReason }));
    } catch (error) {
      if (!wc.session?.delete) throw error;
    }
  }
  if (wc.session?.values?.some(session => session.topic === topic) ?? !notifyPeer) {
    if (!wc.session?.delete) throw new Error('WalletConnect session could not be removed.');
    await wc.session.delete(topic, disconnectedReason);
  }
}

async function requestWalletTransaction(wc: WalletConnectClient, params: Parameters<WalletConnectClient['request']>[0]) {
  let listener: ((event: { topic: string }) => void) | undefined;
  const deleted = new Promise<never>((_, reject) => {
    listener = event => { if (event.topic === params.topic) reject(disconnectedReason); };
    wc.on?.('session_delete', listener);
  });
  try {
    // Install the listener before publishing the request.
    return await Promise.race([deleted, Promise.resolve().then(() => wc.request<string>(params))]);
  } finally {
    if (listener) wc.off?.('session_delete', listener);
  }
}

export async function walletConnectDisconnect(input: { topic?: string } = {}, deps: { walletConnectClient?: WalletConnectClient } = {}) {
  try {
    const wc = deps.walletConnectClient ?? await createWalletConnectClient();
    const topics = walletConnectSessionSummaries(wc).map(session => session.topic)
      .filter(topic => input.topic === undefined || input.topic === topic);
    for (const topic of topics) await removeWalletConnectSession(wc, topic, true);
    const count = topics.length;
    return ok({ disconnected: topics, humanSummary: count === 0 ? 'No matching WalletConnect sessions.' : `Disconnected ${count} WalletConnect session${count === 1 ? '' : 's'}.` });
  } catch (error) {
    return fail('walletconnect_failed', error instanceof Error ? error.message : 'Failed to disconnect WalletConnect sessions.');
  }
}

async function createWalletConnectClient(): Promise<WalletConnectClient> {
  const projectId = walletConnectProjectId();
  if (!projectId) throw new Error(walletConnectSetupMessage);
  const { storageDatabase, storagePrefix } = walletConnectStorageInfo();
  const cacheKey = JSON.stringify({ projectId, storageDatabase, storagePrefix, name: process.env.WALLETCONNECT_CLIENT_NAME ?? 'honey-cli' });
  const cached = getWalletConnectClientCache();
  if (cached?.key === cacheKey) return cached.client;
  await mkdir(dirname(storageDatabase), { recursive: true });
  const client = import('@walletconnect/sign-client').then(({ SignClient }) => SignClient.init({
    projectId,
    metadata: walletConnectMetadata(),
    name: process.env.WALLETCONNECT_CLIENT_NAME ?? 'honey-cli',
    customStoragePrefix: storagePrefix,
    storageOptions: { database: storageDatabase }
  })) as Promise<WalletConnectClient>;
  setWalletConnectClientCache({ key: cacheKey, client });
  try {
    return await client;
  } catch (error) {
    if (getWalletConnectClientCache()?.client === client) setWalletConnectClientCache(undefined);
    throw error;
  }
}

async function closeWalletConnectClient(_wc: WalletConnectClient | undefined, _owned: boolean): Promise<void> {
  // WalletConnect Core warns and can behave unexpectedly if SignClient/Core is
  // initialized repeatedly in one process with the same storage prefix. Keep the
  // cached client alive for the process lifetime; one-shot CLI commands still
  // terminate via process.exit() in src/honey-cli.ts.
}

function walletConnectSessionSummaries(wc: WalletConnectClient): WalletConnectSessionOutput['sessions'] {
  return (wc.session?.values ?? []).map((session) => {
    const namespaces = Object.values(session.namespaces ?? {});
    return {
      topic: session.topic,
      accounts: namespaces.flatMap((namespace) => namespace.accounts ?? []),
      methods: [...new Set(namespaces.flatMap((namespace) => namespace.methods ?? []))],
      ...(session.peer?.metadata?.name ? { peerName: session.peer.metadata.name } : {}),
      ...(session.peer?.metadata?.url ? { peerUrl: session.peer.metadata.url } : {})
    };
  });
}

export async function walletConnectSessions(deps: { walletConnectClient?: WalletConnectClient } = {}): Promise<OneHiveToolResult<WalletConnectSessionOutput>> {
  const owned = !deps.walletConnectClient;
  let wc: WalletConnectClient | undefined;
  try {
    wc = deps.walletConnectClient ?? await createWalletConnectClient();
    const result = ok({ ...walletConnectStorageInfo(), sessions: walletConnectSessionSummaries(wc) });
    await closeWalletConnectClient(wc, owned);
    return result;
  } catch (error) {
    await closeWalletConnectClient(wc, owned);
    return fail('walletconnect_failed', error instanceof Error ? error.message : 'Failed to load WalletConnect sessions.', undefined, true);
  }
}

export async function walletConnectPair(input: WalletConnectPairInput = {}, deps: { walletConnectClient?: WalletConnectClient; onQr?: (qr: { qrPath: string; qrTerminal: string }) => void | Promise<void> } = {}): Promise<OneHiveToolResult<WalletConnectPairOutput>> {
  const owned = !deps.walletConnectClient;
  let wc: WalletConnectClient | undefined;
  try {
    wc = deps.walletConnectClient ?? await createWalletConnectClient();
    const connected = await wc.connect({ requiredNamespaces: { eip155: { chains: ['eip155:100'], methods: ['eth_sendTransaction'], events: ['accountsChanged', 'chainChanged'] } } });
    if (!connected.uri) {
      await closeWalletConnectClient(wc, owned);
      return fail('walletconnect_pairing_unavailable', 'WalletConnect did not return pairing data for a QR code. Disconnect old pairings or inspect existing sessions.', undefined, true);
    }
    const qr = await writeWalletConnectQr(connected.uri, `pair-${Date.now()}`);
    await deps.onQr?.(qr);
    if (!input.waitForApproval) {
      const result = ok({ ...walletConnectStorageInfo(), status: 'pairing_qr_created' as const, ...qr, sessions: walletConnectSessionSummaries(wc) }, ['Scan the WalletConnect QR code. Run again or use honey walletconnect sessions after approval.']);
      await closeWalletConnectClient(wc, owned);
      return result;
    }
    await connected.approval();
    const result = ok({ ...walletConnectStorageInfo(), status: 'approved' as const, ...qr, sessions: walletConnectSessionSummaries(wc) }, ['WalletConnect session approved and stored in the persistent WalletConnect database.']);
    await closeWalletConnectClient(wc, owned);
    return result;
  } catch (error) {
    await closeWalletConnectClient(wc, owned);
    return fail('walletconnect_failed', error instanceof Error ? error.message : 'Failed to pair WalletConnect session.', undefined, true);
  }
}

function requiredWalletConnectNamespaces(tx: TxPreview) {
  return { eip155: { chains: [caip2(tx.chainId)], methods: ['eth_sendTransaction'], events: ['chainChanged', 'accountsChanged'] } };
}

function sessionSupportsTx(session: WalletConnectSession, tx: TxPreview): boolean {
  const namespace = session.namespaces.eip155;
  if (!namespace) return false;
  const chain = caip2(tx.chainId);
  const from = tx.from?.toLowerCase();
  return Boolean(
    from
    && namespace.methods.includes('eth_sendTransaction')
    && (namespace.chains?.includes(chain) ?? namespace.accounts.some((account) => account.startsWith(`${chain}:`)))
    && namespace.accounts.some((account) => account.toLowerCase() === `${chain}:${from}`)
  );
}

function findWalletConnectSession(wc: WalletConnectClient, tx: TxPreview): WalletConnectSession | undefined {
  const requiredNamespaces = requiredWalletConnectNamespaces(tx);
  const sessions = wc.find?.({ requiredNamespaces }) ?? wc.session?.values ?? [];
  return sessions.find((session) => sessionSupportsTx(session, tx));
}

export async function simulateTxPreview(input: TxSimulateInput, deps: TxDeps = {}): Promise<OneHiveToolResult<TxPreview>> {
  try {
    if (input.chainId !== undefined && input.chainId !== input.tx.chainId) return fail('wrong_chain', 'Requested chain does not match the transaction.', undefined, false);
    const result = await preflightSubmitPreview({ tx: input.tx, ...(deps.client ? { client: deps.client } : {}), ...(deps.sharedCheck ? { check: deps.sharedCheck } : {}) });
    await appendAudit({ at: (deps.now ?? new Date()).toISOString(), tool: 'onehive_tx_simulate', status: result.tx.simulation.status, tx: redactedTx(result.tx), checks: result.checks }, deps.auditLogPath);
    if (hasFailedPolicy(result.checks)) return fail('policy_blocked', 'Shared transaction check failed.', result.tx, false);
    return ok(result.tx);
  } catch (error) {
    return fail('simulation_failed', error instanceof Error ? error.message : 'Failed to simulate transaction preview.', undefined, true);
  }
}

function handoffForTx(tx: TxPreview): Record<string, unknown> {
  return {
    chainId: tx.chainId,
    from: tx.from,
    to: tx.to,
    value: tx.value,
    data: tx.data,
    decoded: tx.decoded,
    warning: 'Unsigned handoff only. Review in your Safe or WalletConnect wallet before signing.'
  };
}

async function submitWithDevPrivateKeyFork(tx: TxPreview, deps: TxDeps, auditBase: Record<string, unknown>): Promise<OneHiveToolResult<TxSubmitOutput>> {
  if (tx.chainId !== 31337) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'fork_chain_required' }, deps.auditLogPath);
    return fail('fork_chain_required', 'dev-private-key execution is only enabled for local fork chain ID 31337.', { auditLogPath }, false);
  }
  const client = deps.client ?? createChainClientFromEnv(tx.chainId);
  const activeChainId = await client.getChainId();
  if (activeChainId !== 31337) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'wrong_fork_chain', activeChainId }, deps.auditLogPath);
    return fail('wrong_fork_chain', `Fork execution requires active chain 31337; RPC reported ${activeChainId}.`, { auditLogPath, activeChainId }, false);
  }
  const privateKey = deps.devPrivateKey ?? (process.env.FORK_PRIVATE_KEY as HexData | undefined) ?? (process.env.DEV_PRIVATE_KEY as HexData | undefined);
  if (!privateKey || !/^0x[a-fA-F0-9]{64}$/.test(privateKey)) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'missing_fork_private_key' }, deps.auditLogPath);
    return fail('missing_fork_private_key', 'FORK_PRIVATE_KEY or DEV_PRIVATE_KEY is required for dev-private-key fork execution.', { auditLogPath }, false);
  }
  if (!tx.from || privateKeyToAccount(privateKey).address.toLowerCase() !== tx.from.toLowerCase()) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'sender_mismatch' }, deps.auditLogPath);
    return fail('sender_mismatch', 'Fork signer does not match the simulated sender.', { auditLogPath }, false);
  }
  if (!client.sendTransaction) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'send_unavailable' }, deps.auditLogPath);
    return fail('send_unavailable', 'The active chain client does not support transaction sending.', { auditLogPath }, false);
  }
  const txHash = await client.sendTransaction(tx, privateKey);
  const auditLogPath = await appendAudit({ ...auditBase, status: 'submitted', txHash }, deps.auditLogPath);
  return ok({ status: 'submitted', mode: 'dev-private-key', txHash, auditLogPath, handoff: { chainId: tx.chainId, to: tx.to, value: tx.value, data: `[${tx.data.length} chars]` } }, ['Transaction was submitted only because dev-private-key was used on local fork chain 31337.']);
}

async function submitWithSafe(tx: TxPreview, input: TxSubmitInput, deps: TxDeps, auditBase: Record<string, unknown>): Promise<OneHiveToolResult<TxSubmitOutput>> {
  const output: TxSubmitOutput = { status: 'proposed', mode: 'safe', handoff: handoffForTx(tx) };
  const url = safeUrl(input.safeAddress, tx);
  if (url) output.safeUrl = url;
  output.auditLogPath = await appendAudit({ ...auditBase, status: 'proposed', handoff: { ...output.handoff, data: `[${tx.data.length} chars]` } }, deps.auditLogPath);
  return ok(output, ['Unsigned handoff only: no transaction was signed or submitted by this tool.']);
}

async function submitWithKeystore(tx: TxPreview, input: TxSubmitInput, deps: TxDeps, auditBase: Record<string, unknown>): Promise<OneHiveToolResult<TxSubmitOutput>> {
  if (!tx.from) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'missing_from' }, deps.auditLogPath);
    return fail('missing_from', 'Encrypted keystore signing requires tx.from to be set.', { auditLogPath }, false);
  }
  const identifier = input.keystoreAccount ?? input.keystoreLabel ?? tx.from;
  try {
    const metadata = await resolveKeystore(identifier, deps.keystoreDir);
    if (metadata.address.toLowerCase() !== tx.from.toLowerCase()) {
      const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'keystore_from_mismatch', keystoreAddress: metadata.address, keystoreLabel: metadata.label }, deps.auditLogPath);
      return fail('keystore_from_mismatch', `Encrypted keystore ${metadata.label} (${metadata.address}) does not match tx.from ${tx.from}.`, { auditLogPath }, false);
    }
    const policy = await loadKeystorePolicy(deps.keystorePolicyPath);
    const policyChecks = evaluateKeystorePolicy({ policy, tx, account: metadata.address });
    if (hasFailedPolicy(policyChecks)) {
      const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'keystore_policy_blocked', keystoreAddress: metadata.address, keystoreLabel: metadata.label, checks: policyChecks }, deps.auditLogPath);
      return fail('keystore_policy_blocked', 'Encrypted keystore signing blocked by keystore policy.', { checks: policyChecks, auditLogPath }, false);
    }
    const passphrase = deps.keystorePassphrase
      ?? await deps.keystorePassphraseProvider?.(metadata.label)
      ?? (process.env.HONEY_KEYSTORE_ALLOW_PASSPHRASE_FILE === '1' ? await readPassphraseFromFile() : await readPassphraseInteractively(metadata.label));
    const decrypted = await decryptKeystore(metadata.path, passphrase);
    if (decrypted.address.toLowerCase() !== tx.from.toLowerCase()) {
      const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'keystore_decrypt_mismatch', keystoreAddress: decrypted.address, keystoreLabel: decrypted.label }, deps.auditLogPath);
      return fail('keystore_decrypt_mismatch', 'Decrypted keystore account does not match tx.from.', { auditLogPath }, false);
    }
    const client = deps.client ?? createChainClientFromEnv(tx.chainId);
    if (!client.sendTransaction) {
      const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'send_unavailable' }, deps.auditLogPath);
      return fail('send_unavailable', 'The active chain client does not support transaction sending.', { auditLogPath }, false);
    }
    const txHash = await client.sendTransaction(tx, decrypted.privateKey);
    const auditLogPath = await appendAudit({ ...auditBase, status: 'submitted', mode: 'keystore', txHash, keystoreAddress: decrypted.address, keystoreLabel: decrypted.label, checks: policyChecks }, deps.auditLogPath);
    return ok({ status: 'submitted', mode: 'keystore', txHash, auditLogPath, handoff: { chainId: tx.chainId, from: tx.from, to: tx.to, value: tx.value, data: `[${tx.data.length} chars]`, keystore: { address: decrypted.address, label: decrypted.label } } }, ['Transaction was signed by a local encrypted keystore after confirmation, submit-time preflight, and keystore policy checks.']);
  } catch (error) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'keystore_failed', error: error instanceof Error ? error.message : 'Encrypted keystore signing failed.' }, deps.auditLogPath);
    return fail('keystore_failed', error instanceof Error ? error.message : 'Encrypted keystore signing failed.', { auditLogPath }, false);
  }
}

async function submitWithExternalSigner(tx: TxPreview, input: TxSubmitInput, deps: TxDeps, auditBase: Record<string, unknown>, verified: Awaited<ReturnType<typeof preflightSubmitPreview>>): Promise<OneHiveToolResult<TxSubmitOutput>> {
  const requestId = createHash('sha256').update(JSON.stringify({ chainId: tx.chainId, from: tx.from, to: tx.to, value: tx.value, data: tx.data, fundingIntent: tx.fundingIntent, mode: input.signerMode })).digest('hex').slice(0, 24);
  try {
    const request = buildSignerRequest({
      requestId,
      tx,
      confirmationPhrase: input.confirmationPhrase,
      preflight: { activeChainId: Number(verified.activeChainId), selector: verified.selector, checks: verified.checks },
      ...(tx.from ? { account: tx.from } : {}),
      ...(input.keystoreLabel ?? input.keystoreAccount ? { label: input.keystoreLabel ?? input.keystoreAccount } : {})
    });
    const response = await (deps.externalSignerRequest ?? requestExternalSignature)(request, { ...(input.externalSignerUrl ? { url: input.externalSignerUrl } : {}), ...(input.externalSignerSocket ? { socketPath: input.externalSignerSocket } : {}) });
    if (response.status === 'submitted') {
      const auditLogPath = await appendAudit({ ...auditBase, status: 'submitted', mode: 'external-signer', txHash: response.txHash, signerAuditId: response.signerAuditId, requestId }, deps.auditLogPath);
      return ok({ status: 'submitted', mode: input.signerMode ?? 'external-signer', txHash: response.txHash!, auditLogPath, handoff: { signer: 'external', requestId, signerAuditId: response.signerAuditId } }, ['Transaction was submitted by an external Honey signer after submit preflight and signer policy checks.']);
    }
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', mode: 'external-signer', reason: response.status, signerAuditId: response.signerAuditId, requestId }, deps.auditLogPath);
    return fail(response.status === 'ambiguous' ? 'external_signer_ambiguous' : 'external_signer_rejected', response.message ?? `External signer returned ${response.status}.`, { auditLogPath, requestId, signerAuditId: response.signerAuditId, ...(response.txHash ? { txHash: response.txHash } : {}) }, false);
  } catch (error) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', mode: 'external-signer', reason: 'external_signer_failed', error: error instanceof Error ? error.message : 'External signer failed.', requestId }, deps.auditLogPath);
    return fail('external_signer_ambiguous', 'External signer status is unknown. Check the signer and chain before retrying.', { auditLogPath, requestId }, false);
  }
}

async function submitWithWalletConnect(tx: TxPreview, input: TxSubmitInput, deps: TxDeps, now: Date, auditBase: Record<string, unknown>): Promise<OneHiveToolResult<TxSubmitOutput>> {
  const handoff = handoffForTx(tx);
  const output: TxSubmitOutput = { status: 'proposed', mode: 'walletconnect', handoff };
  const requestId = walletConnectRequestId(tx);
  output.walletConnectRequestId = requestId;
  const existingRequest = await readWalletConnectRequest(requestId, deps.walletConnectRequestDir);
  if ((existingRequest?.status === 'request_sent' || existingRequest?.status === 'ambiguous') && !input.walletConnectResendAmbiguous) {
    const path = await updateWalletConnectRequest(requestId, { status: 'ambiguous' }, deps.walletConnectRequestDir);
    return fail('walletconnect_request_ambiguous', 'A matching WalletConnect request was previously sent but no tx hash was recorded. Refusing to resend automatically; check the wallet or chain, then retry with walletConnectResendAmbiguous=true if you intentionally want to resend.', { walletConnectRequestId: requestId, recordPath: path }, false);
  }
  const ownsWalletConnectClient = !deps.walletConnectClient;
  let wc: WalletConnectClient | undefined;
  let awaitingWalletResponse = false;
  let pendingNonce: number | undefined;
  let nonceClient: ChainClient | undefined;
  let attemptedTopic: string | undefined;
  try {
    wc = deps.walletConnectClient ?? await createWalletConnectClient();
    let topicSession: WalletConnectSession | undefined;
    if (input.walletConnectSessionTopic) {
      try {
        topicSession = wc.session?.get?.(input.walletConnectSessionTopic)
          ?? wc.session?.values?.find(session => session.topic === input.walletConnectSessionTopic);
      } catch {
        // The WalletConnect store throws when a topic is missing.
      }
    }
    if (input.walletConnectSessionTopic && !topicSession) {
      return fail('walletconnect_disconnected', deadSessionMessage, undefined, false);
    }
    const session = topicSession && sessionSupportsTx(topicSession, tx) ? topicSession : findWalletConnectSession(wc, tx);
    if (session) {
      try {
        if (!wc.ping) throw new Error('WalletConnect ping is unavailable.');
        await withWalletConnectTimeout(wc.ping({ topic: session.topic }), pingTimeoutMs);
      } catch (error) {
        // A wallet app in the background may not answer; keep the pairing so it needn't be scanned again.
        if (error instanceof Error && error.message === walletConnectTimeoutMessage) {
          return fail('walletconnect_unreachable', unreachableMessage, undefined, false);
        }
        await removeWalletConnectSession(wc, session.topic, false);
        return fail('walletconnect_disconnected', deadSessionMessage, undefined, false);
      }
      attemptedTopic = session.topic;
      nonceClient = deps.client ?? createChainClientFromEnv(tx.chainId);
      pendingNonce = await nonceClient.getPendingNonce?.(tx.from!);
      if (pendingNonce === undefined || !Number.isSafeInteger(pendingNonce) || pendingNonce < 0) throw new Error('Could not read the account’s pending nonce before sending to the wallet.');
      const request = {
        from: tx.from,
        to: tx.to,
        value: decimalToHexQuantity(tx.value),
        data: tx.data,
        ...(tx.simulation.gasEstimate ? { gas: decimalToHexQuantity(tx.simulation.gasEstimate) } : {})
      };
      await writeWalletConnectRequest({ id: requestId, status: 'request_sent', createdAt: now.toISOString(), updatedAt: now.toISOString(), tx: redactedTx(tx), request, topic: session.topic }, deps.walletConnectRequestDir);
      awaitingWalletResponse = true;
      const txHash = await requestWalletTransaction(wc, { topic: session.topic, chainId: caip2(tx.chainId), request: { method: 'eth_sendTransaction', params: [request] } });
      awaitingWalletResponse = false;
      const recordPath = await updateWalletConnectRequest(requestId, { status: 'submitted', txHash, topic: session.topic }, deps.walletConnectRequestDir);
      const auditLogPath = await appendAudit({ ...auditBase, status: 'submitted', mode: 'walletconnect', txHash, walletConnectSessionTopic: session.topic, walletConnectRequestId: requestId, walletConnectRequestPath: recordPath, handoff: { ...handoff, data: `[${tx.data.length} chars]` } }, deps.auditLogPath);
      const result = ok({ ...output, status: 'submitted' as const, txHash, walletConnectSessionTopic: session.topic, walletConnectRequestId: requestId, auditLogPath }, ['Transaction request was sent to the connected WalletConnect wallet for user review/signing. The agent did not sign with a private key.']);
      await closeWalletConnectClient(wc, ownsWalletConnectClient);
      return result;
    }
    const connected = await wc.connect({ requiredNamespaces: requiredWalletConnectNamespaces(tx) });
    if (!connected.uri) {
      await closeWalletConnectClient(wc, ownsWalletConnectClient);
      return fail('walletconnect_pairing_unavailable', 'WalletConnect did not return pairing data for a QR code. Disconnect old pairings or provide an approved walletConnectSessionTopic.', undefined, true);
    }
    await writeWalletConnectRequest({ id: requestId, status: 'prepared', createdAt: now.toISOString(), updatedAt: now.toISOString(), tx: redactedTx(tx) }, deps.walletConnectRequestDir);
    const qr = await writeWalletConnectQr(connected.uri, `tx-${requestId}`);
    output.walletConnectQrPath = qr.qrPath;
    output.walletConnectQrTerminal = qr.qrTerminal;
    output.handoff = {
      ...handoff,
      walletConnect: {
        chainId: caip2(tx.chainId),
        requiredMethods: ['eth_sendTransaction'],
        qrPath: qr.qrPath,
        qrTerminal: qr.qrTerminal,
        storageDatabase: process.env.WALLETCONNECT_STORAGE_DB ?? WALLETCONNECT_STORAGE_DB,
        storagePrefix: process.env.WALLETCONNECT_STORAGE_PREFIX ?? 'honey-cli',
        instructions: 'Scan the WalletConnect QR code in your wallet, approve the session for the sender account, then rerun onehive_tx_submit with the same transaction and confirmation phrase to send the wallet request. Approved sessions are loaded from the persistent WalletConnect store.'
      }
    };
    await closeWalletConnectClient(wc, ownsWalletConnectClient);
  } catch (error) {
    if (awaitingWalletResponse && wc && attemptedTopic && (isWalletConnectDisconnect(error) || wc.session?.values?.every(session => session.topic !== attemptedTopic))) {
      let unchanged = false;
      try {
        await removeWalletConnectSession(wc, attemptedTopic, false);
        const after = await nonceClient?.getPendingNonce?.(tx.from!);
        unchanged = pendingNonce !== undefined && pendingNonce === after;
      } catch {
        // Missing session-removal or nonce evidence leaves the request ambiguous.
      }
      if (unchanged) {
        const recordPath = await updateWalletConnectRequest(requestId, { status: 'disconnected', error: disconnectedMessage }, deps.walletConnectRequestDir);
        const auditLogPath = await appendAudit({ ...auditBase, status: 'disconnected', reason: 'walletconnect_disconnected', walletConnectRequestId: requestId, walletConnectRequestPath: recordPath }, deps.auditLogPath);
        return fail('walletconnect_disconnected', disconnectedMessage, { auditLogPath, walletConnectRequestId: requestId, recordPath }, false);
      }
    } else if (awaitingWalletResponse && isWalletConnectRejection(error)) {
      const message = 'The wallet rejected the request. Nothing was sent.';
      const recordPath = await updateWalletConnectRequest(requestId, { status: 'rejected', error: message }, deps.walletConnectRequestDir);
      const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'walletconnect_rejected', walletConnectRequestId: requestId, walletConnectRequestPath: recordPath }, deps.auditLogPath);
      await closeWalletConnectClient(wc, ownsWalletConnectClient);
      return fail('walletconnect_rejected', message, { auditLogPath, walletConnectRequestId: requestId, recordPath }, false);
    }
    const existingAfterError = await readWalletConnectRequest(requestId, deps.walletConnectRequestDir);
    const postRequestFailure = existingAfterError?.status === 'request_sent' || existingAfterError?.status === 'ambiguous';
    const recordPath = await updateWalletConnectRequest(requestId, { status: postRequestFailure ? 'ambiguous' : 'failed', error: error instanceof Error ? error.message : 'Failed to create WalletConnect handoff.' }, deps.walletConnectRequestDir);
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: postRequestFailure ? 'walletconnect_ambiguous' : 'walletconnect_failed', walletConnectRequestId: requestId, walletConnectRequestPath: recordPath }, deps.auditLogPath);
    await closeWalletConnectClient(wc, ownsWalletConnectClient);
    return fail(postRequestFailure ? 'walletconnect_request_ambiguous' : 'walletconnect_failed', postRequestFailure ? 'WalletConnect request was sent but no tx hash was recorded. Treating status as ambiguous; check the wallet or chain before retrying.' : error instanceof Error ? error.message : 'Failed to create WalletConnect handoff.', { auditLogPath, walletConnectRequestId: requestId, recordPath }, true);
  }
  output.auditLogPath = await appendAudit({ ...auditBase, status: 'proposed', walletConnectRequestId: output.walletConnectRequestId, handoff: { ...output.handoff, data: `[${tx.data.length} chars]` } }, deps.auditLogPath);
  return ok(output, ['WalletConnect pairing QR created. No transaction request is sent until an approved session is available and you rerun the confirmed submit call.']);
}

export async function submitTxPreview(input: TxSubmitInput, deps: TxDeps = {}): Promise<OneHiveToolResult<TxSubmitOutput>> {
  const signerMode = input.signerMode ?? 'safe';
  if (signerMode === 'walletconnect' && !deps.walletConnectClient && !walletConnectProjectId()) {
    return fail('walletconnect_failed', walletConnectSetupMessage);
  }
  const now = deps.now ?? new Date();
  const auditBase = { at: now.toISOString(), tool: 'onehive_tx_submit', mode: signerMode, tx: redactedTx(input.tx) };
  const expectedConfirmationPhrase = generateConfirmationPhrase(input.tx);

  if (input.confirmationPhrase !== input.tx.policy.confirmationPhrase || input.confirmationPhrase !== expectedConfirmationPhrase) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'confirmation_mismatch' }, deps.auditLogPath);
    return fail('confirmation_mismatch', 'Confirmation phrase did not exactly match the transaction preview.', { auditLogPath }, false);
  }
  if (signerMode === 'dev-private-key' && input.tx.chainId === 100) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'dev_private_key_mainnet' }, deps.auditLogPath);
    return fail('signer_mode_blocked', 'dev-private-key signer mode is blocked on Gnosis mainnet.', { auditLogPath }, false);
  }
  if (signerMode === 'safe') {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'account_kind_not_supported' }, deps.auditLogPath);
    return fail('signer_mode_blocked', 'Safe accounts are not supported by the approved signer policy.', { auditLogPath }, false);
  }
  const automated = signerMode === 'external-signer' || signerMode === 'signer-daemon' || (signerMode === 'keystore' && (deps.keystorePassphrase !== undefined || process.env.HONEY_KEYSTORE_ALLOW_PASSPHRASE_FILE === '1'));
  if (automated && input.tx.chainId !== 31337) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'hot_profile_unavailable' }, deps.auditLogPath);
    return fail('signer_mode_blocked', 'Automated signing requires a verified local fork.', { auditLogPath }, false);
  }
  if (input.tx.chainId === 100 && signerMode !== 'walletconnect') {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'test_dao_human_wallet_required' }, deps.auditLogPath);
    return fail('signer_mode_blocked', 'Test DAO signing requires a human wallet through WalletConnect.', { auditLogPath }, false);
  }
  if (signerMode === 'ledger') {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'ledger_not_implemented' }, deps.auditLogPath);
    return fail('handoff_not_supported', 'Ledger handoff is not implemented yet; use safe or walletconnect.', { auditLogPath }, false);
  }

  const manifestPath = deps.manifestPath ?? process.env.HONEY_SIGNER_MANIFEST;
  const verified = await preflightSubmitPreview({ tx: input.tx, signerMode, ...(manifestPath ? { manifestPath } : {}), ...(deps.client ? { client: deps.client } : {}), ...(deps.sharedCheck ? { check: deps.sharedCheck } : {}) });
  if (hasFailedPolicy(verified.checks)) {
    const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'policy_blocked', activeChainId: verified.activeChainId, checks: verified.checks }, deps.auditLogPath);
    return fail('policy_blocked', 'Transaction submission blocked by recomputed policy checks. Request a fresh preview if the transaction has changed or simulation is stale.', { checks: verified.checks, auditLogPath }, false);
  }
  const tx = verified.tx;
  if (automated) {
    const intent = verified.checked?.intent;
    if (!intent || !fixedHotAllowed(intent) || (intent.kind === 'token.approve' && (!verified.checked?.fundingIntent || !fixedHotAllowed(verified.checked.fundingIntent)))) {
      const auditLogPath = await appendAudit({ ...auditBase, status: 'rejected', reason: 'hot_fixed_rule' }, deps.auditLogPath);
      return fail('signer_mode_blocked', 'This action is human-wallet only under the fixed signer rules.', { auditLogPath }, false);
    }
  }

  let submitted: OneHiveToolResult<TxSubmitOutput>;
  if (signerMode === 'dev-private-key') submitted = await submitWithDevPrivateKeyFork(tx, deps, auditBase);
  else if (signerMode === 'keystore') submitted = await submitWithKeystore(tx, input, deps, auditBase);
  else if (signerMode === 'external-signer' || signerMode === 'signer-daemon') submitted = await submitWithExternalSigner(tx, input, deps, auditBase, verified);
  else submitted = await submitWithWalletConnect(tx, input, deps, now, auditBase);
  if (submitted.ok && submitted.data?.status === 'submitted' && submitted.data.txHash) {
    try {
      if (!verified.checked || (!deps.receiptCheck && !manifestPath)) throw new Error('Checked intent or manifest is unavailable.');
      submitted.data.receipt = await (deps.receiptCheck ?? checkCliReceipt)(submitted.data.txHash as HexData, verified.checked, manifestPath ?? '');
    } catch (error) {
      return fail('receipt_unverified', 'Transaction was submitted, but its mined receipt could not be verified. Check the transaction before retrying.', { txHash: submitted.data.txHash, reason: error instanceof Error ? error.message : 'Receipt verification failed.' }, false);
    }
  }
  return submitted;

}

export const txSimulateTool: ToolDefinition<TxSimulateInput, TxPreview> = {
  name: 'onehive_tx_simulate',
  description: 'Run eth_call/gas estimation against an unsigned transaction preview.',
  inputSchema: { type: 'object', required: ['tx'], additionalProperties: false, properties: { tx: { type: 'object' }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => simulateTxPreview(input)
};

export const walletConnectSessionsTool: ToolDefinition<Record<string, never>, WalletConnectSessionOutput> = {
  name: 'onehive_walletconnect_sessions',
  description: 'List persistent WalletConnect sessions available for Honey transaction handoff.',
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  handler: () => walletConnectSessions()
};

export const walletConnectDisconnectTool = {
  name: 'onehive_walletconnect_disconnect',
  description: 'Disconnect WalletConnect sessions. Supply a topic to disconnect one session.',
  inputSchema: { type: 'object', additionalProperties: false, properties: { topic: { type: 'string' } } },
  handler: (input: { topic?: string }) => walletConnectDisconnect(input)
};

export const walletConnectPairTool: ToolDefinition<WalletConnectPairInput, WalletConnectPairOutput> = {
  name: 'onehive_walletconnect_pair',
  description: 'Create a persistent WalletConnect pairing QR code, optionally waiting for approval before returning.',
  inputSchema: { type: 'object', additionalProperties: false, properties: { waitForApproval: { type: 'boolean' } } },
  handler: (input) => walletConnectPair(input)
};

export const txSubmitTool: ToolDefinition<TxSubmitInput, TxSubmitOutput> = {
  name: 'onehive_tx_submit',
  description: 'Submit or hand off a transaction preview after exact confirmation phrase matching and policy checks.',
  inputSchema: {
    type: 'object',
    required: ['tx', 'confirmationPhrase'],
    additionalProperties: false,
    properties: {
      tx: { type: 'object' },
      confirmationPhrase: { type: 'string' },
      signerMode: { enum: ['safe', 'walletconnect', 'ledger', 'dev-private-key', 'keystore', 'external-signer', 'signer-daemon'] },
      safeAddress: { type: 'string', pattern: addressPattern },
      walletConnectSessionTopic: { type: 'string' },
      walletConnectResendAmbiguous: { type: 'boolean' },
      keystoreAccount: { type: 'string' },
      keystoreLabel: { type: 'string' },
      externalSignerUrl: { type: 'string' },
      externalSignerSocket: { type: 'string' }
    }
  },
  handler: (input) => submitTxPreview(input)
};
