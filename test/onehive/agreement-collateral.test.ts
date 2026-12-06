import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as viem from 'viem';
import { runHoneyCli } from '../../src/honey-cli.js';
import * as chain from '../../src/onehive/clients/chain.js';
import { preflightSubmitPreview } from '../../src/onehive/tools/tx-preflight.js';
import type { WalletPreview } from '../../src/onehive/wallet-check.js';
import { temporaryFixtureDirectory } from '../temp-fixtures.js';

vi.mock('viem', async importOriginal => ({
  ...await importOriginal<typeof viem>(),
  createPublicClient: vi.fn()
}));

const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as const;
const [account, conviction, decision, agreement, token, factory, pool, kernel, implementation, arbitrator] =
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(address) as [viem.Address, viem.Address, viem.Address, viem.Address, viem.Address, viem.Address, viem.Address, viem.Address, viem.Address, viem.Address];
const hash = `0x${'1'.repeat(64)}` as const;
const amount = (n: number) => BigInt(n) * 1_000_000n;

async function fixture(state: { unlocked: number; locked: number; manager: number; balance: number; allowance?: number; supportsCallback?: boolean }) {
  const dir = await temporaryFixtureDirectory('collateral-');
  const manifest = join(dir, 'manifest.json');
  const proxy = { kernel, appId: hash, implementation };
  await writeFile(manifest, JSON.stringify({
    schemaVersion: 1, kind: 'test-dao', chainId: 100,
    sourceBlock: { blockNumber: 20, blockHash: hash },
    contracts: {
      ConvictionVoting: { address: conviction, proxy }, DecisionVoting: { address: decision, proxy },
      Agreement: { address: agreement, proxy }, Honey: { address: token },
      KeeperCore: { address: address(11), uupsImplementation: implementation },
      DisputeKit: { address: address(12), uupsImplementation: implementation },
      IdentityRegistry: { address: address(13) }, IdentityStakeRegistry: { address: address(14) },
      IdentityArbitrator: { address: address(15) }
    },
    tokens: { HNY: token }, agreementStakingFactory: factory, collateralSpender: agreement,
    agreementAdapter: arbitrator, agreementArbitrators: [arbitrator], court: { keeperCourtId: 1, adapterFromBlock: 10 }
  }));
  const readContract = vi.fn(async ({ address, functionName, args, blockNumber }: chain.ContractReadRequest) => {
    expect([20n, 21n]).toContain(blockNumber);
    switch (functionName) {
      case 'getDisputableInfo':
        expect(address).toBe(agreement);
        expect(args?.[0] === conviction || args?.[0] === decision).toBe(true);
        return [true, 2n];
      case 'getCollateralRequirement': expect(args?.[1]).toBe(2n); return [token, 0n, amount(5), 0n];
      case 'stakingFactory': expect(address).toBe(agreement); return factory;
      case 'getInstance': expect(address).toBe(factory); expect(args).toEqual([token]); return pool;
      case 'token': expect(address).toBe(pool); return token;
      case 'unlockedBalanceOf': expect(address).toBe(pool); return amount(state.unlocked);
      case 'getBalancesOf': expect(args).toEqual([account]); return [amount(state.unlocked + state.locked), amount(state.locked)];
      case 'getLock': expect(args).toEqual([account, agreement]); return [amount(state.locked), amount(state.manager)];
      case 'balanceOf': expect(address).toBe(token); return amount(state.balance);
      case 'allowance': expect(address).toBe(token); return amount(args?.[1] === pool ? state.allowance ?? 0 : 0);
      case 'decimals': return 6;
      case 'symbol': return 'FIX';
      case 'kernel': return kernel;
      case 'getApp': return implementation;
      case 'appId': return hash;
      case 'getCurrentSettingId': return 2n;
      case 'getSetting': return [arbitrator];
      case 'getSigner': return [2n, false];
      default: throw new Error(`Unexpected fixture read ${functionName}.`);
    }
  });
  const getChainId = async () => 100;
  const getCode = async () => '0x6001' as const;
  const request = vi.fn(async ({ method, params }: { method: string; params: [{ blockStateCalls: { calls: { data: string }[] }[] }] }) => {
    expect(method).toBe('eth_simulateV1');
    const calls = params[0].blockStateCalls[0]!.calls;
    return [{ calls: calls.map(call => ({
      status: call.data.startsWith('0xcae9ca51') && state.supportsCallback === false ? '0x0' : '0x1',
      returnData: `0x${'0'.repeat(63)}1`, gasUsed: '0xc350'
    })) }];
  });
  vi.mocked(viem.createPublicClient).mockReturnValue({
    getChainId, getCode, readContract, request,
    getBlock: async ({ blockNumber }: { blockNumber?: bigint } = {}) => ({ number: blockNumber ?? 21n, hash }),
    getStorageAt: async () => `0x${implementation.slice(2).padStart(64, '0')}`
  } as unknown as viem.PublicClient);
  vi.spyOn(chain, 'createChainClientFromEnv').mockReturnValue({
    chainId: 100, getChainId, getBytecode: getCode, getBlockNumber: async () => 21n,
    readContract: readContract as chain.ChainClient['readContract'],
    simulateContract: async () => { throw new Error('Use the SDK sequence simulation.'); },
    estimateGas: async () => { throw new Error('Use the SDK sequence simulation.'); }
  });
  vi.stubEnv('GNOSIS_RPC_URL', 'https://fixture.invalid');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network access is forbidden in tests.'); }));
  const args = ['disputes', 'collateral', '--from', account, '--manifest', manifest];
  const run = async (...extra: string[]) => {
    let stdout = '', stderr = '';
    const code = await runHoneyCli([...args, ...extra], {
      stdout: { write(text: string) { stdout += text; return true; } },
      stderr: { write(text: string) { stderr += text; return true; } }
    });
    expect(stderr).toBe('');
    return { code, stdout };
  };
  return { run, manifest, readContract, request };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  { label: 'nothing staked', unlocked: 0, locked: 0, manager: 0, balance: 10, methods: ['approveAndCall', 'allowManager'], summary: '1. Approve and stake collateral (5 FIX).\n2. Allow the Agreement to lock collateral (5 FIX).' },
  { label: 'staked, no manager allowance', unlocked: 5, locked: 0, manager: 0, balance: 0, methods: ['allowManager'], summary: '1. Allow the Agreement to lock collateral (5 FIX).' },
  { label: 'locked funds', unlocked: 5, locked: 4, manager: 6, balance: 0, methods: ['increaseLockAllowance'], summary: '1. Increase the Agreement lock allowance (3 FIX).' },
  { label: 'enough already', unlocked: 5, locked: 4, manager: 9, balance: 0, methods: [], summary: 'No collateral steps needed.' },
  { label: 'insufficient balance', unlocked: 1, locked: 0, manager: 0, balance: 2, methods: [], summary: 'Wallet balance is short by 2 FIX. No previews prepared.' },
  { label: 'existing sufficient token allowance', unlocked: 3, locked: 0, manager: 5, balance: 2, allowance: 2, methods: ['stake'], summary: '1. Stake collateral (2 FIX).' },
  { label: 'existing partial token allowance', unlocked: 0, locked: 0, manager: 5, balance: 5, allowance: 1, methods: ['approve', 'approveAndCall'], summary: '1. Approve collateral for the staking pool (0 FIX).\n2. Approve and stake collateral (5 FIX).' },
  { label: 'token without a working staking callback', unlocked: 3, locked: 0, manager: 5, balance: 2, supportsCallback: false, methods: ['approve', 'stake'], summary: '1. Approve collateral for the staking pool (2 FIX).\n2. Stake collateral (2 FIX).' }
])('prepares exactly the ordered collateral steps when $label', async ({ methods, summary, ...state }) => {
  const { run, manifest, request } = await fixture(state);
  const report = await run('--prepare', '--json');
  const result = JSON.parse(report.stdout);
  expect(report.code, result.error?.message).toBe(0);
  expect(result.data.humanSummary.split('\n').slice(3).join('\n')).toBe(summary);
  expect(result.data.stakingPool).toBe(pool);
  const previews = result.data.previews as WalletPreview[];
  expect(previews.map(tx => tx.decoded.method)).toEqual(methods);
  expect(previews.every(tx => tx.deployment === 'test-dao')).toBe(true);
  if (!previews.length) expect(request).not.toHaveBeenCalled();
  for (const tx of previews) {
    const preflight = await preflightSubmitPreview({ tx, manifestPath: manifest, signerMode: 'walletconnect' });
    expect(preflight.checks).toEqual([{ name: 'shared-transaction-check', status: 'pass', detail: `Checked ${tx.decoded.method} on test-dao at block 21.` }]);
    if (tx.decoded.method === 'approveAndCall') {
      expect(tx.walletCheck).toMatchObject({
        network: 'Gnosis', chainId: 100, target: token, contract: 'Honey', function: 'approveAndCall',
        selector: '0xcae9ca51', value: '0', currency: 'xDAI', tokenAmount: '5', tokenSymbol: 'FIX', spender: pool
      });
      state.unlocked += Number(tx.walletCheck.tokenAmount);
    } else if (tx.decoded.method === 'approve') {
      state.allowance = Number(tx.walletCheck.tokenAmount);
    } else if (tx.decoded.method === 'stake') {
      state.unlocked += Number(tx.walletCheck.tokenAmount);
      state.allowance = 0;
    }
  }
});

it('prints a compact human plan and reads the requested Decision app', async () => {
  const { run, readContract } = await fixture({ unlocked: 0, locked: 0, manager: 0, balance: 10 });
  expect(await run('--app', 'decision')).toEqual({
    code: 0,
    stdout: 'OK onehive_agreement_collateral\nAgreement collateral for Decision Voting\nRequired 5 FIX. Staked 0 FIX. Unlocked 0 FIX. Locked by the Agreement 0 FIX.\nStake shortfall 5 FIX. Agreement lock allowance shortfall 5 FIX.\n1. Approve and stake collateral (5 FIX).\n2. Allow the Agreement to lock collateral (5 FIX).\n'
  });
  expect(readContract).toHaveBeenCalledWith(expect.objectContaining({ functionName: 'getDisputableInfo', args: [decision] }));
});
