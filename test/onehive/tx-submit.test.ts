import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAbi, encodeFunctionData } from 'viem';
import { checkTransaction, type CheckReader } from '@1hive/honey-sdk/check-transaction';
import { LOCAL_FORK_SOURCE, type Deployment } from '@1hive/honey-sdk/deployments';
import { previewIntent } from '@1hive/honey-sdk/onehive/preview-intent';
import type { ChainClient } from '../../src/onehive/clients/chain.js';
import { buildTxPreview } from '../../src/onehive/clients/tx.js';
import { createEncryptedKeystore } from '../../src/onehive/keystore.js';
import { preflightSubmitPreview } from '../../src/onehive/tools/tx-preflight.js';
import { simulateTxPreview, submitTxPreview, walletConnectDisconnect, walletConnectDisconnectTool } from '../../src/onehive/tools/tx-submit.js';
import type { HexAddress, HexData, TxPreview } from '@1hive/honey-sdk/onehive/schemas';

import { runHoneyCli } from '../../src/honey-cli.js';
import * as oneHive from '../../src/onehive/index.js';
import { temporaryFixtureDirectory } from '../temp-fixtures.js';

const from = '0x1111111111111111111111111111111111111111' as HexAddress;
const safe = '0x2222222222222222222222222222222222222222' as HexAddress;
const target = '0x3333333333333333333333333333333333333333' as HexAddress;
const repAbi = parseAbi(['function voteOnBehalfOf(uint256,bool,address[])']);
const hash = `0x${'1'.repeat(64)}` as HexData;
const keystorePrivateKey = `0x${'0123456789abcdef'.repeat(4)}` as HexData;
const keystoreAddress = '0xFCAd0B19bB29D4674531d6f115237E16AfCE377c' as HexAddress;

function tx(overrides: Partial<TxPreview> = {}): TxPreview {
  const preview = buildTxPreview({
    chainId: 31337,
    from,
    to: target,
    data: encodeFunctionData({ abi: repAbi, functionName: 'voteOnBehalfOf', args: [1n, true, [from]] }),
    contractName: 'DisputableVoting',
    method: 'voteOnBehalfOf',
    args: { voteId: '1', supports: true, principal: from },
    humanSummary: 'Vote on behalf of a principal.',
    risk: 'high'
  });
  preview.simulation = { status: 'success', gasEstimate: '12345' };
  preview.policy.checks = [
    { name: 'allowlisted-target', status: 'pass', detail: 'Target is allowlisted.' },
    { name: 'target-bytecode', status: 'pass', detail: 'Target bytecode present.' },
    { name: 'selector-known', status: 'pass', detail: 'Selector known.' },
    { name: 'abi-lock', status: 'pass', detail: 'ABI lock matches reviewed metadata.' },
    { name: 'simulation', status: 'pass', detail: 'Simulation succeeded.' }
  ];
  return { ...preview, ...overrides };
}

type FakeOptions = { chainId?: number; bytecode?: HexData | undefined; callFails?: boolean; gasFails?: boolean; txHash?: HexData };
function fakeClient(options: FakeOptions = {}): ChainClient {
  return {
    chainId: 31337,
    rpcUrl: 'mock://gnosis',
    async getPendingNonce() { return 7; },
    async getChainId() { return options.chainId ?? 31337; },
    async getBytecode() { return options.bytecode === undefined ? '0x60016000' as HexData : options.bytecode; },
    async readContract<T = unknown>() { throw new Error('not used'); },
    async simulateContract() { return { status: 'success' as const, gasEstimate: 12345n }; },
    async call() { if (options.callFails) throw new Error('execution reverted: nope'); return '0x' as HexData; },
    async estimateGas() { if (options.gasFails) throw new Error('gas failed'); return 12345n; },
    async sendTransaction() { return options.txHash ?? '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as HexData; }
  };
}

function depsFor(client: ChainClient) {
  const deployment: Deployment = { label: 'local-fork', chainId: 31337, checkpoint: { blockNumber: LOCAL_FORK_SOURCE.blockNumber + 1n, blockHash: hash }, sourceCheckpoint: LOCAL_FORK_SOURCE, contracts: { DecisionVoting: { address: target, proxy: { kernel: safe, appId: hash, implementation: from } } }, collateralSpender: target, agreementArbitrators: [from] };
  const reader: CheckReader = {
    getChainId: () => client.getChainId(), async getBlockHash(block) { return block === LOCAL_FORK_SOURCE.blockNumber ? LOCAL_FORK_SOURCE.blockHash : hash; }, getCode: (address) => client.getBytecode(address),
    async getProxyKernel() { return safe; }, async getProxyAppId() { return hash; }, async getApp() { return from; }, async getUupsImplementation() { return from; },
    async latestBlock() { return { number: LOCAL_FORK_SOURCE.blockNumber + 2n, hash }; }, async agreementArbitrator() { return from; }, async agreementDispute() { return 1n; }, async keeperSortition() { return from; }, async checkIdentityBindings() {}, async casePeriod() { return 2; }, async checkBallotBinding() {}, async requiredApproval() { return { required: 1n, allowance: 0n }; },
    async simulate(value) { if (!client.call) throw new Error('eth_call is unavailable.'); const call = { ...value, value: value.value.toString() }; await client.call(call); const gas = await client.estimateGas(call); return { success: true, gas, effects: { before: 0n, after: 1n } }; }
  };
  return { client, sharedCheck: async (preview: TxPreview) => checkTransaction({ intent: previewIntent(preview, { collateral: target }), from: preview.from!, deployment, gasCap: 100_000n, reader }), receiptCheck: async () => ({ status: 'success' as const, blockNumber: '2', gasUsed: '12345' }) };
}

const unusedWalletConnectClient = {
  connect: async () => { throw new Error('unexpected pairing'); },
  request: async () => { throw new Error('unexpected wallet request'); }
};

async function auditPath() {
  const dir = await temporaryFixtureDirectory('onehive-audit-');
  return join(dir, 'audit.log');
}

describe('transaction simulation and handoff', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('simulates a transaction preview with eth_call and gas estimate', async () => {
    const result = await simulateTxPreview({ tx: tx({ simulation: { status: 'not-run' } }) }, { ...depsFor(fakeClient()), auditLogPath: await auditPath() });

    expect(result.ok).toBe(true);
    expect(result.data?.simulation).toMatchObject({ status: 'success', gasEstimate: '12345' });
    expect(result.data?.policy.checks.some((check) => check.name === 'shared-transaction-check' && check.status === 'pass')).toBe(true);
  });

  it('refuses simulation and submission when eth_call is unavailable', async () => {
    const client = fakeClient();
    delete client.call;
    const simulation = await simulateTxPreview({ tx: tx() }, { ...depsFor(client), auditLogPath: await auditPath() });
    expect(simulation.ok).toBe(false);
    expect(simulation.error?.details).toMatchObject({ simulation: { status: 'revert', revertReason: 'eth_call is unavailable.' } });
    const preview = tx();
    const submission = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, { ...depsFor(client), auditLogPath: await auditPath(), walletConnectClient: unusedWalletConnectClient });
    expect(submission.ok).toBe(false);
    expect(submission.error?.code).toBe('policy_blocked');
  });

  it('returns structured failure on simulation revert', async () => {
    const result = await simulateTxPreview({ tx: tx({ simulation: { status: 'not-run' } }) }, { ...depsFor(fakeClient({ callFails: true })), auditLogPath: await auditPath() });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('policy_blocked');
    expect(result.error?.details).toMatchObject({ simulation: { status: 'revert' } });
  });

  it('fails wrong chain simulation', async () => {
    const result = await simulateTxPreview({ tx: tx() }, { ...depsFor(fakeClient({ chainId: 10200 })), auditLogPath: await auditPath() });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('policy_blocked');
  });

  it('fails closed when target bytecode is missing', async () => {
    const result = await simulateTxPreview({ tx: tx({ simulation: { status: 'not-run' } }) }, { ...depsFor(fakeClient({ bytecode: '0x' })), auditLogPath: await auditPath() });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('policy_blocked');
    expect(result.error?.details).toMatchObject({ policy: { checks: expect.any(Array) } });
  });

  it('rejects confirmation mismatch and appends audit', async () => {
    const path = await auditPath();
    const result = await submitTxPreview({ tx: tx(), confirmationPhrase: 'wrong', signerMode: 'safe' }, { auditLogPath: path });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('confirmation_mismatch');
    expect(await readFile(path, 'utf8')).toContain('confirmation_mismatch');
  });

  it('blocks dev private key mode on mainnet', async () => {
    const path = await auditPath();
    const mainnet = tx({ chainId: 100 });
    const result = await submitTxPreview({ tx: mainnet, confirmationPhrase: mainnet.policy.confirmationPhrase!, signerMode: 'dev-private-key' }, { auditLogPath: path });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('signer_mode_blocked');
  });

  it('allows only a checked test-dao deployment through human wallet preflight on chain 100', async () => {
    const preview = tx({chainId:100, deployment:'test-dao'});
    const checked = await depsFor(fakeClient()).sharedCheck(tx());
    const check = async () => ({...checked, deployment:'test-dao' as const});
    const accepted = await preflightSubmitPreview({tx:preview, signerMode:'walletconnect', check});
    expect(accepted.checked?.deployment).toBe('test-dao');
    expect(accepted.checks[0]?.status).toBe('pass');
    const production = await preflightSubmitPreview({tx:preview, signerMode:'walletconnect', check:async()=>({...checked, deployment:'production' as const})});
    expect(production.checks[0]).toMatchObject({status:'fail',detail:'Shared check did not match the preview.'});
    const automated = await preflightSubmitPreview({tx:preview, signerMode:'external-signer', check});
    expect(automated.checks[0]).toMatchObject({status:'fail',detail:'Signing is restricted to local fork chain 31337.'});
  });

  it('refuses automated and external signers on test DAO before any shared check', async () => {
    const preview = tx({ chainId: 100, deployment: 'test-dao' });
    const sharedCheck = vi.fn();
    for (const signerMode of ['external-signer', 'signer-daemon', 'keystore'] as const) {
      const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode }, { auditLogPath: await auditPath(), sharedCheck, ...(signerMode === 'keystore' ? { keystorePassphrase: 'synthetic' } : {}) });
      expect(result.error?.message).toBe('Automated signing requires a verified local fork.');
    }
    expect(sharedCheck).not.toHaveBeenCalled();
  });

  it('recomputes simulation before handoff instead of trusting stale preview status', async () => {
    const path = await auditPath();
    const staleTx = tx({ simulation: { status: 'not-run' } });
    const result = await submitTxPreview({ tx: staleTx, confirmationPhrase: staleTx.policy.confirmationPhrase!, signerMode: 'walletconnect' }, { ...depsFor(fakeClient()), auditLogPath: path, walletConnectClient: { find: () => [], connect: async () => ({ uri: 'wc:abc@2?relay-protocol=irn&symKey=def', approval: async () => ({ topic: 'unused', namespaces: {} }) }), request: async () => { throw new Error('not used'); } } });

    expect(result.ok).toBe(true);
    expect(result.data?.status).toBe('proposed');
  });

  it('blocks when recomputed submit-time simulation reverts despite forged preview success', async () => {
    const path = await auditPath();
    const forged = tx({ simulation: { status: 'success', gasEstimate: '999999' } });
    const result = await submitTxPreview({ tx: forged, confirmationPhrase: forged.policy.confirmationPhrase!, signerMode: 'walletconnect' }, { ...depsFor(fakeClient({ callFails: true })), auditLogPath: path, walletConnectClient: unusedWalletConnectClient });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('policy_blocked');
    expect(result.error?.details).toMatchObject({ checks: expect.arrayContaining([expect.objectContaining({ name: 'shared-transaction-check', status: 'fail' })]) });
  });

  it('blocks forged preview policy checks when calldata selector is not ABI-locked', async () => {
    const path = await auditPath();
    const forged = tx({ data: '0xdeadbeef' as HexData });
    const result = await submitTxPreview({ tx: forged, confirmationPhrase: forged.policy.confirmationPhrase!, signerMode: 'walletconnect' }, { ...depsFor(fakeClient()), auditLogPath: path, walletConnectClient: unusedWalletConnectClient });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('policy_blocked');
    expect(result.error?.details).toMatchObject({ checks: expect.arrayContaining([expect.objectContaining({ name: 'shared-transaction-check', status: 'fail' })]) });
  });

  it('refuses Safe handoff under the approved v1 account policy', async () => {
    const preview = tx();
    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'safe', safeAddress: safe }, { ...depsFor(fakeClient()), auditLogPath: await auditPath() });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('signer_mode_blocked');
  });

  it('returns a real WalletConnect pairing QR when no approved session exists', async () => {
    const path = await auditPath();
    const preview = tx();
    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, {
      auditLogPath: path,
      ...depsFor(fakeClient()),
      walletConnectClient: {
        find: () => [],
        connect: async () => ({ uri: 'wc:abc@2?relay-protocol=irn&symKey=def', approval: async () => ({ topic: 'unused', namespaces: {} }) }),
        request: async () => { throw new Error('request should not be called without an approved session'); }
      }
    });

    expect(result.ok).toBe(true);
    expect(result.data?.status).toBe('proposed');
    expect(result.data?.walletConnectQrPath).toContain('.pi/sessions/walletconnect-qr/');
    expect(result.data?.walletConnectQrTerminal).toBeTruthy();
    expect(result.data?.handoff).toMatchObject({ walletConnect: { chainId: 'eip155:31337', requiredMethods: ['eth_sendTransaction'], qrPath: expect.any(String) } });
  });

  it('lists persistent WalletConnect sessions from the configured client', async () => {
    const { walletConnectSessions } = await import('../../src/onehive/tools/tx-submit.js');
    const result = await walletConnectSessions({
      walletConnectClient: {
        find: () => [],
        connect: async () => { throw new Error('not used'); },
        request: async () => { throw new Error('not used'); },
        session: { values: [{ topic: 'topic-1', namespaces: { eip155: { accounts: [`eip155:31337:${from}`], methods: ['eth_sendTransaction'], chains: ['eip155:31337'], events: [] } }, peer: { metadata: { name: 'Test Wallet' } } }] }
      }
    });

    expect(result.ok).toBe(true);
    expect(result.data?.sessions[0]).toMatchObject({ topic: 'topic-1', accounts: [`eip155:31337:${from}`], peerName: 'Test Wallet' });
  });

  it('hands a checked test-dao transaction only to the matching human wallet', async () => {
    const preview = tx({chainId:100, deployment:'test-dao'}), deps = depsFor(fakeClient());
    const checked = await deps.sharedCheck(tx());
    const requests: unknown[] = [];
    const result = await submitTxPreview({tx:preview, confirmationPhrase:preview.policy.confirmationPhrase!, signerMode:'walletconnect'}, {
      auditLogPath:await auditPath(), walletConnectRequestDir:await temporaryFixtureDirectory('honey-wc-test-dao-'),
      ...deps, sharedCheck:async()=>({...checked,deployment:'test-dao'}),
      walletConnectClient:{
        ping: async () => {},
        find:()=>[{topic:'synthetic',namespaces:{eip155:{accounts:[`eip155:100:${from}`],methods:['eth_sendTransaction'],chains:['eip155:100'],events:[]}}}],
        connect:async()=>{throw Error('unexpected pairing');},
        request:async <T = unknown>(request: {topic:string;chainId:string;request:{method:string;params:unknown[]}})=>{requests.push(request); return `0x${'b'.repeat(64)}` as T;}
      }
    });
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({chainId:'eip155:100',request:{method:'eth_sendTransaction',params:[{from,to:target}]}});
  });

  it('requests a WalletConnect wallet transaction when an approved session exists', async () => {
    const path = await auditPath();
    const preview = tx();
    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, {
      auditLogPath: path,
      ...depsFor(fakeClient()),
      walletConnectClient: {
        ping: async () => {},
        find: () => [{ topic: 'topic-1', namespaces: { eip155: { accounts: [`eip155:31337:${from}`], methods: ['eth_sendTransaction'], chains: ['eip155:31337'], events: [] } } }],
        connect: async () => { throw new Error('connect should not be called with an approved session'); },
        request: async <T = unknown>({ request }: { topic: string; chainId: string; request: { method: string; params: unknown[] } }) => {
          expect(request.method).toBe('eth_sendTransaction');
          expect(request.params[0]).toMatchObject({ from, to: target, value: '0x0' });
          return '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as T;
        }
      }
    });

    expect(result.ok).toBe(true);
    expect(result.data?.status).toBe('submitted');
    expect(result.data?.walletConnectSessionTopic).toBe('topic-1');
    expect(result.data?.txHash).toMatch(/^0xbb/);
    expect(result.data?.walletConnectRequestId).toMatch(/^[a-f0-9]{24}$/);
    const log = await readFile(path, 'utf8');
    expect(log).not.toContain(preview.policy.confirmationPhrase);
  });

  it.each([
    ['EIP-1193 4001', { code: 4001 }],
    ['WalletConnect 5000', { code: 5000 }],
    ['SDK User rejected', { message: 'User rejected.' }]
  ])('records wallet rejection from %s and prints the CLI error', async (_label, rejection) => {
    const path = await auditPath();
    const dir = await temporaryFixtureDirectory('onehive-wc-rejected-');
    const preview = tx();
    const request = vi.fn(async () => { throw rejection; });
    vi.spyOn(oneHive, 'submitTxPreview').mockImplementation(input => submitTxPreview(input, {
      ...depsFor(fakeClient()),
      auditLogPath: path,
      walletConnectRequestDir: dir,
      walletConnectClient: {
        ping: async () => {},
        find: () => [{ topic: 'topic-1', namespaces: { eip155: { accounts: [`eip155:31337:${from}`], methods: ['eth_sendTransaction'] } } }],
        connect: async () => { throw new Error('unexpected pairing'); },
        request
      }
    }));

    let stdout = '';
    const exit = await runHoneyCli(['submit', '--confirm', preview.policy.confirmationPhrase!, '--walletconnect', '--manifest', 'fixture.json'], {
      stdin: JSON.stringify(preview),
      stdout: { write(value: string) { stdout += value; return true; } }
    });

    expect(exit).toBe(1);
    expect(stdout).toBe('ERROR onehive_tx_submit\nwalletconnect_rejected: The wallet rejected the request. Nothing was sent.\n');
    expect(request).toHaveBeenCalledTimes(1);
    const records = await readdir(dir);
    expect(records).toHaveLength(1);
    const record = JSON.parse(await readFile(join(dir, records[0]!), 'utf8'));
    expect(record).toMatchObject({ status: 'rejected', error: 'The wallet rejected the request. Nothing was sent.' });
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
      status: 'rejected', reason: 'walletconnect_rejected', walletConnectRequestId: record.id
    });
  });

  it('requires a WalletConnect project ID before preflight or local writes', async () => {
    vi.stubEnv('WALLETCONNECT_PROJECT_ID', undefined);
    const dir = await temporaryFixtureDirectory('onehive-wc-no-config-');
    const preview = tx();
    const sharedCheck = vi.fn(depsFor(fakeClient()).sharedCheck);
    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, {
      sharedCheck, auditLogPath: join(dir, 'audit.log'), walletConnectRequestDir: join(dir, 'requests')
    });

    expect(result.error).toMatchObject({
      code: 'walletconnect_failed',
      message: 'WALLETCONNECT_PROJECT_ID is required for real WalletConnect handoff. Create one in Reown/WalletConnect Cloud and set it in .env.'
    });
    expect(sharedCheck).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual([]);
  });

  it('blocks automatic resend of ambiguous WalletConnect requests', async () => {
    const path = await auditPath();
    const dir = await temporaryFixtureDirectory('onehive-wc-requests-');
    const preview = tx();
    const first = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, {
      auditLogPath: path,
      walletConnectRequestDir: dir,
      ...depsFor(fakeClient()),
      walletConnectClient: {
        ping: async () => {},
        find: () => [{ topic: 'topic-1', namespaces: { eip155: { accounts: [`eip155:31337:${from}`], methods: ['eth_sendTransaction'], chains: ['eip155:31337'], events: [] } } }],
        connect: async () => { throw new Error('connect should not be called'); },
        request: async () => { throw new Error('WalletConnect request timed out'); }
      }
    });
    expect(first.ok).toBe(false);
    expect(first.error).toMatchObject({
      code: 'walletconnect_request_ambiguous',
      message: 'WalletConnect request was sent but no tx hash was recorded. Treating status as ambiguous; check the wallet or chain before retrying.'
    });
    const [recordFile] = await readdir(dir);
    expect(JSON.parse(await readFile(join(dir, recordFile!), 'utf8'))).toMatchObject({ status: 'ambiguous' });

    const second = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, {
      auditLogPath: path,
      walletConnectRequestDir: dir,
      ...depsFor(fakeClient()),
      walletConnectClient: {
        ping: async () => {},
        find: () => [{ topic: 'topic-1', namespaces: { eip155: { accounts: [`eip155:31337:${from}`], methods: ['eth_sendTransaction'], chains: ['eip155:31337'], events: [] } } }],
        connect: async () => { throw new Error('connect should not be called'); },
        request: async <T = unknown>() => '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' as T
      }
    });

    expect(second.ok).toBe(false);
    expect(second.error?.code).toBe('walletconnect_request_ambiguous');
  });

  it('reports malformed receipt RPC responses clearly', async () => {
    const { waitForTxReceipt } = await import('../../src/onehive/tools/tx-submit.js');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502, statusText: 'Bad Gateway' })));

    await expect(waitForTxReceipt({ chainId: 100, txHash: '0xabc', timeoutMs: 1, pollIntervalMs: 1 })).rejects.toThrow(/HTTP 502/);
  });

  it('does not expose a keyed RPC URL on receipt errors', async () => {
    const { waitForTxReceipt } = await import('../../src/onehive/tools/tx-submit.js');
    vi.stubEnv('GNOSIS_RPC_URL', 'https://example.invalid/synthetic-secret');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('synthetic-secret', {status:502})));
    await expect(waitForTxReceipt({chainId:100, txHash:'0xabc', timeoutMs:1})).rejects.toMatchObject({message:'RPC eth_getTransactionReceipt HTTP 502.'});
  });

  it('reports missing JSON-RPC result fields clearly', async () => {
    const { waitForTxReceipt } = await import('../../src/onehive/tools/tx-submit.js');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1 }), { status: 200 })));

    await expect(waitForTxReceipt({ chainId: 100, txHash: '0xabc', timeoutMs: 1, pollIntervalMs: 1 })).rejects.toThrow(/missing result/);
  });

  it('submits with dev-private-key only on local fork chain', async () => {
    const path = await auditPath();
    const preview = tx({ chainId: 31337, from: keystoreAddress });
    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'dev-private-key' }, {
      auditLogPath: path,
      ...depsFor(fakeClient({ chainId: 31337 })),
      devPrivateKey: keystorePrivateKey
    });

    expect(result.ok).toBe(true);
    expect(result.data?.status).toBe('submitted');
    expect(result.data?.txHash).toMatch(/^0xaaaa/);
    const log = await readFile(path, 'utf8');
    expect(log).toContain('submitted');
    expect(log).not.toContain('0123456789abcdef');
  });

  it('signs with encrypted keystore only after policy authorization', async () => {
    const path = await auditPath();
    const dir = await temporaryFixtureDirectory('onehive-keystore-submit-');
    await createEncryptedKeystore({ dir, label: 'bot', privateKey: keystorePrivateKey, passphrase: 'secret' });
    const policyPath = join(dir, 'policy.json');
    await writeFile(policyPath, JSON.stringify({ version: 1, accounts: [{ label: 'bot', address: keystoreAddress, allowedChainIds: [31337], allowedTargets: [target], allowedSelectors: [tx().data.slice(0, 10)], allowedMethods: ['voteOnBehalfOf'], maxValueWei: '0', maxRisk: 'high' }] }), 'utf8');
    const preview = tx({ from: keystoreAddress });

    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'keystore', keystoreAccount: 'bot' }, {
      auditLogPath: path,
      ...depsFor(fakeClient()),
      keystoreDir: dir,
      keystorePolicyPath: policyPath,
      keystorePassphrase: 'secret'
    });

    expect(result.ok).toBe(true);
    expect(result.data?.mode).toBe('keystore');
    expect(result.data?.txHash).toMatch(/^0xaaaa/);
    const log = await readFile(path, 'utf8');
    expect(log).toContain('keystore');
    expect(log).not.toContain('0123456789abcdef');
    expect(log).not.toContain('secret');
  });

  it('submits through an external signer without local keystore secrets', async () => {
    const path = await auditPath();
    const preview = tx();
    let called = false;
    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'signer-daemon' }, {
      auditLogPath: path,
      ...depsFor(fakeClient()),
      externalSignerRequest: async (request) => {
        called = true;
        expect(request.tx.to).toBe(target);
        expect(JSON.stringify(request)).not.toContain(preview.policy.confirmationPhrase);
        return { version: 1, requestId: request.requestId, status: 'submitted', txHash: '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd' };
      }
    });

    expect(called).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.data?.mode).toBe('signer-daemon');
    expect(result.data?.txHash).toMatch(/^0xdddd/);
  });

  it('surfaces external signer rejections', async () => {
    const path = await auditPath();
    const preview = tx();
    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'external-signer' }, {
      auditLogPath: path,
      ...depsFor(fakeClient()),
      externalSignerRequest: async (request) => ({ version: 1, requestId: request.requestId, status: 'rejected', message: 'policy denied' })
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('external_signer_rejected');
  });

  it('blocks encrypted keystore signing before decrypting when policy is missing', async () => {
    const path = await auditPath();
    const dir = await temporaryFixtureDirectory('onehive-keystore-submit-');
    await createEncryptedKeystore({ dir, label: 'bot', privateKey: keystorePrivateKey, passphrase: 'secret' });
    const preview = tx({ from: keystoreAddress });

    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'keystore', keystoreAccount: 'bot' }, {
      auditLogPath: path,
      ...depsFor(fakeClient()),
      keystoreDir: dir,
      keystorePolicyPath: join(dir, 'missing-policy.json'),
      keystorePassphrase: 'secret'
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('keystore_failed');
  });
});

const walletSession = (topic: string) => ({
  topic, namespaces: { eip155: { accounts: [`eip155:31337:${from}`], methods: ['eth_sendTransaction'] } }
});

function walletStore(...topics: string[]) {
  const sessions = topics.map(walletSession);
  const remove = vi.fn(async (topic: string) => {
    const index = sessions.findIndex(session => session.topic === topic);
    if (index !== -1) sessions.splice(index, 1);
  });
  const listeners = new Set<(event: { topic: string }) => void>();
  return {
    connect: unusedWalletConnectClient.connect,
    request: vi.fn(unusedWalletConnectClient.request),
    ping: vi.fn(async (_params: { topic: string }) => {}),
    disconnect: vi.fn(async ({ topic }: { topic: string }) => remove(topic)),
    session: { values: sessions, delete: remove },
    on: (_event: string, listener: (event: { topic: string }) => void) => { listeners.add(listener); },
    off: (_event: string, listener: (event: { topic: string }) => void) => { listeners.delete(listener); },
    listeners,
    emitDelete: (topic: string) => { for (const listener of listeners) listener({ topic }); }
  };
}

describe('WalletConnect session loss', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(['message', 'code', 'event', 'changed', 'unavailable'])('handles a disconnect by %s when the request is pending', async (kind) => {
    const wc = walletStore('topic-1', 'other');
    const getPendingNonce = vi.fn().mockResolvedValueOnce(7);
    if (kind === 'unavailable') getPendingNonce.mockRejectedValueOnce(new Error('Fixture nonce read failed.'));
    else getPendingNonce.mockResolvedValueOnce(kind === 'changed' ? 8 : 7);
    wc.request.mockImplementation(async () => {
      expect(getPendingNonce).toHaveBeenCalledTimes(1);
      if (kind === 'event') {
        wc.emitDelete('other');
        wc.emitDelete('topic-1');
        return new Promise<never>(() => {});
      }
      if (kind === 'code') throw { code: 6000 };
      throw new Error('User disconnected.');
    });
    const dir = await temporaryFixtureDirectory('wc-disconnected-');
    const preview = tx();
    const result = await submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, {
      ...depsFor({ ...fakeClient(), getPendingNonce }), auditLogPath: join(dir, 'audit.log'),
      walletConnectRequestDir: join(dir, 'requests'), walletConnectClient: wc
    });
    const ambiguous = kind === 'changed' || kind === 'unavailable';
    const message = ambiguous
      ? 'WalletConnect request was sent but no tx hash was recorded. Treating status as ambiguous; check the wallet or chain before retrying.'
      : 'The wallet closed the connection without sending anything. Pair again with honey walletconnect pair.';
    expect(result.error).toMatchObject({ code: ambiguous ? 'walletconnect_request_ambiguous' : 'walletconnect_disconnected', message });
    expect(getPendingNonce.mock.calls).toEqual([[from], [from]]);
    expect(wc.ping).toHaveBeenCalledWith({ topic: 'topic-1' });
    expect(wc.session.values.map(session => session.topic)).toEqual(['other']);
    expect(wc.listeners.size).toBe(0);
    const [file] = await readdir(join(dir, 'requests'));
    expect(JSON.parse(await readFile(join(dir, 'requests', file!), 'utf8'))).toMatchObject({
      status: ambiguous ? 'ambiguous' : 'disconnected', topic: 'topic-1',
      ...(ambiguous ? {} : { error: message })
    });
  });

  it('keeps the pairing when the wallet does not answer a ping', async () => {
    const wc = walletStore('topic-1');
    const dir = await temporaryFixtureDirectory('wc-dead-');
    const preview = tx();
    const getPendingNonce = vi.fn();
    wc.ping.mockImplementation(() => new Promise<void>(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const submit = submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, {
      ...depsFor({ ...fakeClient(), getPendingNonce }), auditLogPath: join(dir, 'audit.log'),
      walletConnectRequestDir: join(dir, 'requests'), walletConnectClient: wc
    });
    await vi.waitFor(() => expect(wc.ping).toHaveBeenCalledWith({ topic: 'topic-1' }));
    await vi.advanceTimersByTimeAsync(15000);
    expect((await submit).error).toMatchObject({
      code: 'walletconnect_unreachable', message: 'The wallet did not answer. Open the wallet app, then try again. The pairing is kept.'
    });
    expect(wc.request).not.toHaveBeenCalled();
    expect(getPendingNonce).not.toHaveBeenCalled();
    expect(wc.session.values.map(session => session.topic)).toEqual(['topic-1']);
    expect(await readdir(dir)).toEqual([]);
  });

  it('removes a session whose ping fails before sending', async () => {
    const wc = walletStore('topic-1');
    const dir = await temporaryFixtureDirectory('wc-dead-');
    const preview = tx();
    const getPendingNonce = vi.fn();
    wc.ping.mockRejectedValue(new Error('Fixture session topic is missing.'));
    const submit = submitTxPreview({ tx: preview, confirmationPhrase: preview.policy.confirmationPhrase!, signerMode: 'walletconnect' }, {
      ...depsFor({ ...fakeClient(), getPendingNonce }), auditLogPath: join(dir, 'audit.log'),
      walletConnectRequestDir: join(dir, 'requests'), walletConnectClient: wc
    });
    await vi.waitFor(() => expect(wc.ping).toHaveBeenCalledWith({ topic: 'topic-1' }));
    expect((await submit).error).toMatchObject({
      code: 'walletconnect_disconnected', message: 'The WalletConnect session is no longer live. Pair again with honey walletconnect pair.'
    });
    expect(wc.request).not.toHaveBeenCalled();
    expect(getPendingNonce).not.toHaveBeenCalled();
    expect(wc.session.values).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
  });

  it('disconnects one topic or all sessions through the CLI', async () => {
    const wc = walletStore('topic-1', 'topic-2');
    vi.spyOn(walletConnectDisconnectTool, 'handler').mockImplementation(input => walletConnectDisconnect(input, { walletConnectClient: wc }));
    const command = async (...args: string[]) => {
      let output = '';
      const code = await runHoneyCli(['walletconnect', 'disconnect', ...args], { stdout: { write(text: string) { output += text; return true; } } });
      return { code, output };
    };
    const disconnected = { code: 0, output: 'OK onehive_walletconnect_disconnect\nDisconnected 1 WalletConnect session.\n' };
    const invalid = await command('--topc', 'topic-2', '--json');
    expect(invalid.code).toBe(1);
    expect(JSON.parse(invalid.output).error).toMatchObject({ code: 'invalid_arguments', message: 'Use walletconnect disconnect [--topic TOPIC].' });
    expect(wc.disconnect).not.toHaveBeenCalled();
    expect(await command('--topic', 'topic-2')).toEqual(disconnected);
    expect(wc.session.values.map(session => session.topic)).toEqual(['topic-1']);
    wc.disconnect.mockRejectedValueOnce(new Error('Fixture peer is offline.'));
    expect(await command()).toEqual(disconnected);
    expect(wc.session.values).toEqual([]);
    expect(await command()).toEqual({ code: 0, output: 'OK onehive_walletconnect_disconnect\nNo matching WalletConnect sessions.\n' });
    expect(wc.disconnect.mock.calls).toEqual([
      [{ topic: 'topic-2', reason: { code: 6000, message: 'User disconnected.' } }],
      [{ topic: 'topic-1', reason: { code: 6000, message: 'User disconnected.' } }]
    ]);
  });
});
