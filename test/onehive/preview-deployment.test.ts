import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import { runHoneyCli } from '../../src/honey-cli.js';
import { ONEHIVE, referenceAddress } from '../../src/onehive/addresses.js';
import * as chain from '../../src/onehive/clients/chain.js';
import * as shared from '../../src/onehive/shared-policy.js';
import { temporaryFixtureDirectory } from '../temp-fixtures.js';

const account = '0x1111111111111111111111111111111111111111';
const conviction = '0x2222222222222222222222222222222222222222';
const agreement = '0x3333333333333333333333333333333333333333';
const decision = '0x4444444444444444444444444444444444444444';
const honey = '0x5555555555555555555555555555555555555555';
const override = '0x6666666666666666666666666666666666666666';
const blockHash = `0x${'7'.repeat(64)}` as const;

const proposal = ['proposals', 'create', '--title', 'Fixture proposal', '--link', 'ipfs://fixture', '--amount', '0', '--beneficiary', account];
const sign = ['disputes', 'sign', '42'];

async function manifestPath() {
  const dir = await temporaryFixtureDirectory('preview-deployment-');
  const path = join(dir, 'manifest.json');
  await writeFile(path, JSON.stringify({
    schemaVersion: 1, kind: 'test-dao', chainId: 100,
    contracts: {
      ConvictionVoting: { address: conviction }, Agreement: { address: agreement },
      DecisionVoting: { address: decision }, Honey: { address: honey }
    },
    tokens: { HNY: honey }, sourceBlock: { blockNumber: 20, blockHash },
    collateralSpender: agreement, agreementAdapter: override, agreementArbitrators: [override],
    court: { keeperCourtId: 1, adapterFromBlock: 10 }
  }));
  return path;
}

function mockChain() {
  const read = vi.fn(async (request: chain.ContractReadRequest): Promise<unknown> => {
    if (request.functionName === 'symbol' && request.address === honey) return 'HNY';
    if (request.functionName === 'decimals' && request.address === honey) return 18;
    throw new Error('Unexpected fixture read.');
  });
  const client = {
    chainId: 100,
    rpcUrl: 'mock://gnosis',
    getChainId: vi.fn(async () => 100),
    getBytecode: vi.fn<chain.ChainClient['getBytecode']>(async () => '0x6001'),
    async readContract<T>(request: chain.ContractReadRequest) { return await read(request) as T; },
    simulateContract: vi.fn<chain.ChainClient['simulateContract']>(async () => ({ status: 'success', gasEstimate: 50_000n })),
    estimateGas: vi.fn(async () => 50_000n)
  } satisfies chain.ChainClient;
  vi.spyOn(chain, 'createChainClientFromEnv').mockReturnValue(client);
  return { ...client, read };
}

async function cli(args: string[], chainArgs = ['--chain', '100']) {
  let stdout = '', stderr = '';
  const code = await runHoneyCli([...args, '--from', account, ...chainArgs, '--json'], {
    stdout: { write(value: string) { stdout += value; return true; } },
    stderr: { write(value: string) { stderr += value; return true; } }
  });
  expect(stderr).toBe('');
  return { code, result: JSON.parse(stdout) };
}

beforeEach(() => {
  for (const name of ['HONEY_SIGNER_MANIFEST', 'ONEHIVE_CONVICTION_VOTING', 'ONEHIVE_AGREEMENT', 'ONEHIVE_DISPUTABLE_VOTING', 'ONEHIVE_HNY']) {
    vi.stubEnv(name, undefined);
  }
  vi.spyOn(shared, 'checkCliPreview').mockImplementation(async (tx: TxPreview) => ({
    deployment: 'test-dao', method: tx.decoded.method, contract: tx.decoded.contractName,
    from: tx.from!, to: tx.to, simulation: { gas: '50000', blockNumber: '20', blockHash }
  }) as Awaited<ReturnType<typeof shared.checkCliPreview>>);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  ['Conviction Voting', proposal, conviction],
  ['Agreement', sign, agreement],
  ['Decision Voting', ['decisions', 'create', '--context', 'Fixture vote'], decision],
  ['HNY', ['token', 'approve', '--token', honey, '--spender', agreement, '--amount', '1'], honey]
])('uses the manifest for a %s preview and preserves the local allowlist result', async (_label, args, target) => {
  const client = mockChain();
  const path = await manifestPath();
  const { code, result } = await cli([...args, '--manifest', path]);

  expect(code).toBe(0);
  expect(client.simulateContract).toHaveBeenCalledWith(expect.objectContaining({ address: target }));
  expect(result.data).toMatchObject({
    to: target,
    deployment: 'test-dao',
    policy: { checks: expect.arrayContaining([
      { name: 'allowlisted-target', status: 'pass', detail: 'Target is allowlisted.' },
      expect.objectContaining({ name: 'shared-transaction-check', status: 'pass' })
    ]) }
  });
});

it('uses an env override ahead of HONEY_SIGNER_MANIFEST, without bypassing the shared check', async () => {
  const client = mockChain();
  const path = await manifestPath();
  vi.stubEnv('HONEY_SIGNER_MANIFEST', path);
  vi.stubEnv('ONEHIVE_AGREEMENT', override);
  vi.mocked(shared.checkCliPreview).mockRejectedValueOnce(new Error('Target does not match the deployment.'));
  const { code, result } = await cli(sign);

  expect(code).toBe(0);
  expect(client.simulateContract).toHaveBeenCalledWith(expect.objectContaining({ address: override }));
  expect(result.data).toMatchObject({
    to: override, deployment: 'test-dao', policy: { checks: expect.arrayContaining([
      { name: 'allowlisted-target', status: 'pass', detail: 'Target is allowlisted.' },
      { name: 'shared-transaction-check', status: 'fail', detail: 'Target does not match the deployment.' }
    ]) }
  });
});

it('keeps the production target and label without deployment configuration', async () => {
  const client = mockChain();
  const { code, result } = await cli(proposal);

  expect(code).toBe(0);
  expect(client.simulateContract).toHaveBeenCalledWith(expect.objectContaining({ address: ONEHIVE.CONVICTION_VOTING }));
  expect(result.data).toMatchObject({ to: ONEHIVE.CONVICTION_VOTING, deployment: 'production' });
  expect(shared.checkCliPreview).not.toHaveBeenCalled();
});

it('simulates a state-dependent Agreement action at the manifest address', async () => {
  const client = mockChain();
  client.read.mockImplementation(async ({ address, functionName }: chain.ContractReadRequest) => {
    expect(address).toBe(agreement);
    if (functionName === 'getAction') return [conviction, 1n, 1n, 42n, account, false, '0x', 0n, false];
    return functionName === 'canClose';
  });
  const { code, result } = await cli(['disputes', 'close', '1', '--manifest', await manifestPath()]);

  expect(code).toBe(0);
  expect(client.getBytecode).toHaveBeenCalledWith(agreement);
  expect(client.simulateContract).toHaveBeenCalledWith(expect.objectContaining({ address: agreement }));
  expect(result.data).toMatchObject({ to: agreement, deployment: 'test-dao' });
});

it('prints Agreement acceptance guidance with the configured current setting', async () => {
  const client = mockChain();
  vi.stubEnv('HONEY_SIGNER_MANIFEST', await manifestPath());
  client.simulateContract.mockResolvedValue({ status: 'revert', revertReason: 'execution reverted: AGR_SIGNER_MUST_SIGN' });
  client.read.mockImplementation(async (request: chain.ContractReadRequest) => {
    expect(request).toMatchObject({ address: agreement, functionName: 'getCurrentSettingId' });
    return 42n;
  });
  const { code, result } = await cli(proposal);

  expect(code).toBe(1);
  expect(result.error).toMatchObject({
    code: 'simulation_reverted', message: `This account must accept the current Agreement before acting.\nhoney disputes sign 42 --from ${account} --chain 100`
  });
});

it('prints a setting lookup when the current Agreement setting is unavailable', async () => {
  const client = mockChain();
  client.simulateContract.mockResolvedValue({ status: 'revert', revertReason: 'AGR_SIGNER_MUST_SIGN' });
  const { code, result } = await cli(proposal);

  expect(code).toBe(1);
  expect(result.error).toMatchObject({
    code: 'simulation_reverted',
    message: `This account must accept the current Agreement before acting. Find the current setting with honey disputes status --chain 100 --agreement ${referenceAddress('onehive', 'agreement', ONEHIVE.AGREEMENT)}.\nhoney disputes sign <settingId> --from ${account} --chain 100`
  });
});

it('uses the manifest Agreement and HNY to resolve the staking pool', async () => {
  const client = mockChain();
  const factory = '0x7777777777777777777777777777777777777777';
  const pool = '0x8888888888888888888888888888888888888888';
  vi.spyOn(chain, 'createChainClientFromEnv').mockReturnValue({ ...client, getBlockNumber: async () => 23n });
  client.read.mockImplementation(async ({ address, functionName, args }) => {
    switch (functionName) {
      case 'stakingFactory':
        expect(address).toBe(agreement);
        return factory;
      case 'getInstance':
        expect(address).toBe(factory);
        expect(args).toEqual([honey]);
        return pool;
      case 'token': return honey;
      case 'getLock': return [0n, 0n];
      case 'unlockedBalanceOf': return 10n ** 18n;
      case 'getBalancesOf': return [10n ** 18n, 0n];
      case 'decimals':
        expect(address).toBe(honey);
        return 18;
      default: throw new Error('Unexpected fixture read.');
    }
  });
  const { code, result } = await cli(['activity', 'retrieve', '--amount', '1', '--manifest', await manifestPath()]);

  expect(code).toBe(0);
  expect(client.simulateContract).toHaveBeenCalledWith(expect.objectContaining({ address: pool }));
  expect(result.data).toMatchObject({ to: pool, deployment: 'test-dao' });
});

it('uses the local-fork manifest chain when no chain flag is given', async () => {
  const client = mockChain();
  client.getChainId.mockResolvedValue(31337);
  const path = join(await temporaryFixtureDirectory('preview-fork-'), 'manifest.json');
  await writeFile(path, JSON.stringify({
    schemaVersion: 1, kind: 'local-fork', chainId: 31337, rpcUrl: 'http://127.0.0.1:1',
    sourceFork: { chainId: 100, blockNumber: 10, blockHash },
    seedCheckpoint: { blockNumber: 20, blockHash, timestamp: 40 },
    contracts: { Kernel: account, ConvictionVoting: conviction, DecisionVoting: decision, Agreement: agreement,
      KlerosAgreementAdapter: override, KlerosCore: override, DisputeKit: override, DemoHoney: honey,
      OptimisticIdentityRegistry: override, IdentityRegistryEligibility: override },
    court: { keeperCourtId: 1, adapterFromBlock: 10 },
    seed: { convictionProposalIds: [], decisionVoteIds: [], identityApplicationIds: [],
      linkedCase: { proposalId: 0, agreementActionId: 0, challengeId: 0, coreDisputeId: 0 } },
    actors: { proposer: account, challenger: account, verifiedKeeper: account, pendingApplicant: account }
  }));
  vi.mocked(shared.checkCliPreview).mockRejectedValueOnce(new Error('Synthetic shared check unavailable.'));
  const { code, result } = await cli([...proposal, '--manifest', path], []);

  expect(code).toBe(0);
  expect(chain.createChainClientFromEnv).toHaveBeenCalledWith(31337);
  expect(result.data).toMatchObject({ chainId: 31337, deployment: 'local-fork', to: conviction });
});

it.each(['STAKING_NOT_ENOUGH_BALANCE', 'STAKING_NOT_ENOUGH_LOCK_ALLOWANCE', 'AGR_LOCK_ALLOWANCE_TOO_LOW'])(
  'guides a reverted proposal with %s to the exact collateral command', async (revertReason) => {
    const client = mockChain();
    client.simulateContract.mockResolvedValue({ status: 'revert', revertReason });
    const path = await manifestPath();
    const { code, result } = await cli([...proposal, '--manifest', path]);
    expect(code).toBe(1);
    expect(result.error).toMatchObject({
      code: 'simulation_reverted',
      message: `This account needs Agreement collateral before acting.\nhoney disputes collateral --from ${account} --app conviction --chain 100 --manifest '${path}'`,
      details: {
        deployment: 'test-dao',
        policy: { checks: expect.arrayContaining([{ name: 'allowlisted-target', status: 'pass', detail: 'Target is allowlisted.' }]) },
        walletCheck: { function: 'addSignalingProposal', chainId: 100 }
      }
    });
  }
);

it('labels a generic reverted preview with its deployment and allowlist result', async () => {
  mockChain().simulateContract.mockResolvedValue({ status: 'revert', revertReason: 'Fixture revert.' });
  const { result } = await cli([...proposal, '--manifest', await manifestPath()]);
  expect(result.error.details).toMatchObject({
    deployment: 'test-dao',
    simulation: { status: 'revert', revertReason: 'Fixture revert.' },
    policy: { checks: expect.arrayContaining([{ name: 'allowlisted-target', status: 'pass', detail: 'Target is allowlisted.' }]) }
  });
});

it('renders the exact approval wallet check and chat summary', async () => {
  mockChain();
  const args = ['token', 'approve', '--token', honey, '--spender', agreement, '--amount', '1.25', '--manifest', await manifestPath()];
  const { result } = await cli(args);
  const chatSummary = `Approve token spending. Please approve before I send the request to your wallet. Gnosis (chain 100), ERC20 address ending 5555, approve (0x095ea7b3), value 0 xDAI. Token amount 1.25 HNY. Spender ${agreement}. Your wallet should show the same address and code. Reject the request if they differ.`;
  expect(result.data.walletCheck).toEqual({
    network: 'Gnosis', chainId: 100, target: honey, contract: 'ERC20', function: 'approve',
    selector: '0x095ea7b3', value: '0', currency: 'xDAI', tokenAmount: '1.25', tokenSymbol: 'HNY', spender: agreement, chatSummary
  });
  let output = '';
  expect(await runHoneyCli([...args, '--from', account], { stdout: { write(text: string) { output += text; return true; } } })).toBe(0);
  const block = `Wallet cross-check\n  Gnosis (chain 100)\n  ERC20 ${honey}\n  approve 0x095ea7b3\n  Value 0 xDAI\n  Amount 1.25 HNY\n  Spender ${agreement}\n${chatSummary}\n`;
  expect(output.slice(output.indexOf('Wallet cross-check'))).toBe(block);
});

it('returns the exact governance approval message for chat', async () => {
  mockChain();
  const { result } = await cli([...proposal, '--manifest', await manifestPath()]);
  const chatSummary = 'Create a signaling proposal titled "Fixture proposal". Please approve before I send the request to your wallet. Gnosis (chain 100), ConvictionVoting address ending 2222, addSignalingProposal (0xcbdda5e1), value 0 xDAI. Your wallet should show the same address and code. Reject the request if they differ.';
  expect(result.data.walletCheck).toEqual({
    network: 'Gnosis', chainId: 100, target: conviction, contract: 'ConvictionVoting',
    function: 'addSignalingProposal', selector: '0xcbdda5e1', value: '0', currency: 'xDAI',
    chatSummary
  });
});
