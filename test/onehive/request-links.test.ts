import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as viem from 'viem';
import { runHoneyCli } from '../../src/honey-cli.js';
import * as chain from '../../src/onehive/clients/chain.js';
import { decodeRequest, encodeRequest } from '../../src/onehive/request-links.js';

vi.mock('viem', async importOriginal => ({
  ...await importOriginal<typeof viem>(),
  createPublicClient: vi.fn()
}));

const vectors = [...readFileSync(new URL('./request-link-vectors.md', import.meta.url), 'utf8')
  .matchAll(/\*\*(.+?)\*\*\n  - JSON: `(.+?)`\n  - payload: `(.+?)`/g)]
  .map(([, name, json, payload]) => ({ name: name!, json: json!, payload: payload! }));
const [proposal, support, withdraw, vote, expired, unknown] = vectors as [
  typeof vectors[number], typeof vectors[number], typeof vectors[number], typeof vectors[number],
  typeof vectors[number], typeof vectors[number]
];
const now = 1_800_000_000;
const account = '0x1111111111111111111111111111111111111111';
const contract = '0x2222222222222222222222222222222222222222';
const agreement = '0x3333333333333333333333333333333333333333';
const token = '0x4444444444444444444444444444444444444444';
const pool = '0x5555555555555555555555555555555555555555';
const hash = `0x${'1'.repeat(64)}`;
const example = `honey request link decision.vote --from ${account} --vote 3 --supports yes`;
const invalid = `Invalid request link. Use a Honey app URL ending in /#/request/PAYLOAD or the payload alone. Create one with: ${example}`;
const tooLong = `Request link is too long. Use a payload of at most 2048 characters. Create a short request with: ${example}`;
const expiredText = `Request link has expired. Set a future expiry, for example: ${example} --expires 4102444800`;

async function cli(...args: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await runHoneyCli(['request', ...args], {
    stdout: { write(data: string) { stdout += data; return true; } },
    stderr: { write(data: string) { stderr += data; return true; } }
  });
  return { code, stdout, stderr };
}

function client(overrides: Partial<Record<'getChainId' | 'getBlockNumber' | 'getLogs' | 'readContract', unknown>>) {
  vi.mocked(viem.createPublicClient).mockReturnValue({
    getChainId: vi.fn(async () => 100),
    getBlockNumber: vi.fn(async () => 20n),
    ...overrides
  } as unknown as viem.PublicClient);
}

beforeEach(() => {
  vi.stubEnv('HONEY_APP_URL', undefined);
  vi.stubEnv('HONEY_SIGNER_MANIFEST', undefined);
  vi.stubEnv('ONEHIVE_AGREEMENT', agreement);
  vi.stubEnv('ONEHIVE_CONVICTION_VOTING', contract);
  vi.stubEnv('ONEHIVE_DISPUTABLE_VOTING', contract);
  vi.stubEnv('GNOSIS_RPC_URL', 'https://fixture.invalid');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network access is forbidden in tests.'); }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(viem.createPublicClient).mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('request codec', () => {
  it.each(vectors)('encodes the supplied bytes for $name', ({ json, payload }) => {
    expect(Buffer.from(json, 'utf8').toString('base64url')).toBe(payload);
  });

  it.each([proposal, support, withdraw, vote])('encodes and decodes $name', ({ json, payload }) => {
    const request = JSON.parse(json);
    expect(encodeRequest(request, now)).toBe(payload);
    expect(decodeRequest(payload, now)).toEqual(request);
    expect(decodeRequest(`https://example.org/#/request/${payload}`, now)).toEqual(request);
  });

  it('refuses expiry, unknown keys, and oversized input and output', () => {
    expect(() => decodeRequest(expired.payload, now)).toThrow(new Error(expiredText));
    expect(() => encodeRequest(JSON.parse(expired.json), now)).toThrow(new Error(expiredText));
    expect(() => decodeRequest(unknown.payload, now)).toThrow(new Error(invalid));
    expect(() => encodeRequest(JSON.parse(unknown.json), now)).toThrow(new Error(invalid));
    expect(() => decodeRequest('a'.repeat(2049), now)).toThrow(new Error(tooLong));
    const request = JSON.parse(proposal.json);
    request.params.link = `https://example.org/${'a'.repeat(2048)}`;
    expect(() => encodeRequest(request, now)).toThrow(new Error(tooLong));
  });

  it.each([
    `${vote.payload}=`,
    Buffer.from([0xff]).toString('base64url'),
    Buffer.from(vote.json.replace('"voteId":"3"', '"voteId":"4","voteId":"3"')).toString('base64url'),
    Buffer.from(vote.json.replace('"voteId":"3"', '"voteId":"3","calldata":"0x00"')).toString('base64url')
  ])('refuses a malformed or ambiguous payload', payload => {
    expect(() => decodeRequest(payload, now)).toThrow(new Error(invalid));
  });

  it('preserves UTF-8 title and accepts the exact encoded length limit', () => {
    const request = JSON.parse(proposal.json);
    request.params.title = 'Bienen 🐝';
    const padding = 1536 - Buffer.byteLength(JSON.stringify(request), 'utf8');
    request.params.link += 'a'.repeat(padding);
    const payload = encodeRequest(request, now);
    expect(payload).toHaveLength(2048);
    expect(decodeRequest(payload, now)).toEqual(request);
  });
});

it.each([
  [support, ['conviction.support', '--proposal', '7', '--amount', '2.5', '--expires', '2100-01-01T00:00:00Z'],
    'Support proposal 7 with 2.5 tokens'],
  [withdraw, ['conviction.withdraw', '--proposal', '7', '--amount', '1'], 'Withdraw 1 token from proposal 7'],
  [vote, ['decision.vote', '--vote', '3', '--supports', 'yes'], 'Vote yes on Decision vote 3']
] as const)('prints the exact summary and payload for $0.name', async ({ payload }, args, action) => {
  const result = await cli('link', ...args, '--from', account, '--json');
  expect(result).toEqual({
    code: 0, stderr: '', stdout: JSON.stringify({
      link: `https://preview.1hive.org/#/request/${payload}`, payload,
      chatSummary: `${action} from account ending 1111 on Gnosis. Open the link, check the details, and approve each step in your wallet.`,
      steps: [action]
    }) + '\n'
  });
});

it('uses the URL flag, then the environment, and places the link after the summary', async () => {
  vi.stubEnv('HONEY_APP_URL', 'https://example.org/app///');
  const args = ['link', 'decision.vote', '--from', account, '--vote', '3', '--supports', 'yes'];
  const summary = 'Vote yes on Decision vote 3 from account ending 1111 on Gnosis. Open the link, check the details, and approve each step in your wallet.';
  expect((await cli(...args)).stdout).toBe(`${summary}\nhttps://example.org/app/#/request/${vote.payload}\n`);
  expect((await cli(...args, '--app-url', 'https://example.net')).stdout).toBe(`${summary}\nhttps://example.net/#/request/${vote.payload}\n`);
});

it.each([
  [['link', 'decision.vote', '--from', account, '--vote', '3', '--supports', 'true'],
    'Invalid vote choice. Use --supports yes or --supports no, for example --supports yes.'],
  [['link', 'decision.vote', '--from', account, '--vote', '03', '--supports', 'no'],
    'Invalid vote ID. Use a decimal integer string within the uint256 range, for example 3.'],
  [['link', 'conviction.support', '--from', account, '--proposal', '7', '--amount', '0.00'],
    'Invalid amount. Use a positive decimal string with at most 18 decimal places and within the token amount limit, for example 2.5.'],
  [['link', 'conviction.support', '--from', account, '--proposal', '7', '--amount', '0.0000000000000000001'],
    'Invalid amount. Use a positive decimal string with at most 18 decimal places and within the token amount limit, for example 2.5.'],
  [['link', 'decision.vote', '--from', viem.zeroAddress, '--vote', '3', '--supports', 'no'],
    `Invalid account. Use a nonzero lowercase or checksummed address, for example ${account}.`],
  [['link', 'decision.vote', '--from', account, '--vote', '3', '--supports', 'no', '--chain', '0'],
    'Invalid chain ID. Use a positive integer, for example 100.'],
  [['link', 'decision.vote', '--from', account, '--vote', '3', '--supports', 'no', '--expires', '2100-02-29'],
    'Invalid expiry. Use Unix seconds or an ISO date or timestamp, for example 4102444800 or 2100-01-01T00:00:00Z.'],
  [['link', 'decision.vote', '--from', account, '--vote', '3', '--supports', 'no', '--app-url', 'https://example.org/#existing'],
    'Invalid app URL. Use an HTTP(S) base URL without credentials, query, or fragment, for example https://preview.1hive.org.'],
  [['link', 'proposal.create', '--from', account, '--title', '  ', '--link', 'https://example.org', '--amount', '0'],
    'Invalid proposal title. Use 1–160 characters with some visible text, for example "Fixture signaling proposal".'],
  [['check', expired.payload], expiredText],
  [['check', unknown.payload], invalid],
  [['check', 'x'.repeat(2049)], tooLong]
] as const)('reports the exact refusal for invalid input %#', async (args, message) => {
  expect(await cli(...args)).toEqual({ code: 1, stdout: '', stderr: message + '\n' });
  expect(viem.createPublicClient).not.toHaveBeenCalled();
});

it('reads Agreement signature and collateral at one block and lists the ordered approvals', async () => {
  const responses: Record<string, unknown> = {
    getDisputableInfo: [true, 1n], stakingFactory: contract, getCollateralRequirement: [token, 0n, 5_000_000n, 0n],
    getInstance: pool, unlockedBalanceOf: 0n, getBalancesOf: [0n, 0n], getLock: [0n, 0n],
    balanceOf: 10_000_000n, allowance: 0n, decimals: 6, symbol: 'FIX', token, getSigner: [0n, true]
  };
  const readContract = vi.fn(async ({ functionName, blockNumber }: chain.ContractReadRequest) => {
    expect(blockNumber).toBe(20n);
    expect(Object.hasOwn(responses, functionName)).toBe(true);
    return responses[functionName];
  });
  vi.spyOn(chain, 'createChainClientFromEnv').mockReturnValue({
    getChainId: async () => 100, getBlockNumber: async () => 20n, readContract
  } as unknown as chain.ChainClient);
  const args = ['link', 'proposal.create', '--from', account, '--title', 'Fixture signaling proposal', '--link', 'https://example.org/forum/1', '--amount', '0'];
  const chatSummary = "Create a signaling proposal 'Fixture signaling proposal' from account ending 1111 on Gnosis. Open the link, check the details, and approve each step in your wallet.";
  const link = `https://preview.1hive.org/#/request/${proposal.payload}`;
  const steps = ['Sign the current Agreement', 'Approve and stake collateral (5 FIX)', 'Allow the Agreement to lock collateral (5 FIX)', 'Create the proposal'];
  expect(await cli(...args, '--json')).toEqual({
    code: 0, stderr: '', stdout: JSON.stringify({ link, payload: proposal.payload, chatSummary, steps }) + '\n'
  });
  expect(readContract).toHaveBeenCalledWith(expect.objectContaining({ address: agreement, functionName: 'getSigner', args: [account] }));
  responses.balanceOf = 2_000_000n;
  expect(await cli(...args)).toEqual({
    code: 1, stdout: '', stderr: 'The signer needs 3 more FIX for Agreement collateral. Fund the signer account and retry.\n'
  });
});

it('still prepares a proposal link when chain state cannot be read', async () => {
  vi.spyOn(chain, 'createChainClientFromEnv').mockReturnValue({
    getChainId: async () => 100, getBlockNumber: async () => { throw new Error('offline'); }, readContract: async () => { throw new Error('offline'); }
  } as unknown as chain.ChainClient);
  const result = await cli('link', 'proposal.create', '--from', account, '--title', 'Fixture signaling proposal', '--link', 'https://example.org/forum/1', '--amount', '0', '--json');
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).steps).toEqual(['The Honey app lists the approval steps for this account', 'Create the proposal']);
});

it('checks proposal events by title and signer and reports the matching transaction', async () => {
  const readContract = vi.fn(async () => 10n);
  const getLogs = vi.fn(async () => [
    { args: { entity: contract, title: 'Fixture signaling proposal', id: 10n } },
    { args: { entity: account, title: 'Other title', id: 9n } },
    { args: { entity: account, title: 'Fixture signaling proposal', id: 8n }, transactionHash: hash }
  ]);
  client({ readContract, getLogs });
  const result = await cli('check', `https://example.org/#/request/${proposal.payload}`, '--json');
  expect(result).toEqual({
    code: 0, stderr: '', stdout: JSON.stringify({
      done: true, detail: 'The account created proposal 8 titled "Fixture signaling proposal".', txHash: hash
    }) + '\n'
  });
  expect(getLogs).toHaveBeenCalledWith(expect.objectContaining({ address: contract, args: { entity: account }, fromBlock: 10n, toBlock: 20n }));
});

it.each([[2_499_999n, false, '2.499999'], [2_500_000n, true, '2.5'], [3_000_000n, true, '3']] as const)(
  'checks the current stake %s against the requested amount', async (stake, done, units) => {
    const readContract = vi.fn(async ({ functionName }: { functionName: string }) => {
      if (functionName === 'stakeToken') return token;
      if (functionName === 'decimals') return 6;
      return stake;
    });
    client({ readContract });
    const detail = `The account supports proposal 7 with ${units} tokens. The request asks for at least 2.5 tokens.`;
    expect(await cli('check', support.payload, '--json')).toEqual({
      code: 0, stderr: '', stdout: JSON.stringify({ done, detail }) + '\n'
    });
    expect(readContract).toHaveBeenCalledWith(expect.objectContaining({ address: contract, functionName: 'getProposalVoterStake', args: [7n, account], blockNumber: 20n }));
  }
);

it('does not round a request amount to token precision', async () => {
  const payload = encodeRequest({ ...JSON.parse(support.json), params: { proposalId: '7', amount: '2.5000001' } });
  const values = { stakeToken: token, decimals: 6, getProposalVoterStake: 2_500_000n };
  client({ readContract: vi.fn(async ({ functionName }: { functionName: keyof typeof values }) => values[functionName]) });
  expect(JSON.parse((await cli('check', payload, '--json')).stdout)).toMatchObject({ done: false });
});

it('checks a matching withdrawal event and splits RPC-limited block ranges', async () => {
  const values = { stakeToken: token, decimals: 6, getInitializationBlock: 10n };
  const readContract = vi.fn(async ({ functionName }: { functionName: keyof typeof values }) => values[functionName]);
  const getLogs = vi.fn(async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
    if (toBlock - fromBlock >= 10n) throw new Error('Block range too large');
    return [
      { args: { entity: contract, id: 7n, amount: 1_000_000n } },
      { args: { entity: account, id: 7n, amount: 999_999n } },
      { args: { entity: account, id: 7n, amount: 1_000_000n }, transactionHash: hash }
    ];
  });
  client({ readContract, getLogs });
  expect(await cli('check', withdraw.payload)).toEqual({
    code: 0, stderr: '', stdout: `Done. The account withdrew 1 token from proposal 7.\nTransaction ${hash}\n`
  });
  expect(getLogs).toHaveBeenCalledTimes(2);
  expect(getLogs).toHaveBeenLastCalledWith(expect.objectContaining({ args: { id: 7n }, fromBlock: 16n, toBlock: 20n }));
});

it.each([[1, account, true], [2, account, false], [0, viem.zeroAddress, false], [1, contract, false]] as const)(
  'checks Decision choice %s and caster %s', async (state, caster, done) => {
    const readContract = vi.fn(async () => [state, caster]);
    client({ readContract });
    const result = await cli('check', vote.payload, '--json');
    expect(JSON.parse(result.stdout)).toEqual({
      done, detail: done ? 'The account voted yes on Decision vote 3.' : 'The account has no matching yes vote on Decision vote 3.'
    });
    expect(readContract).toHaveBeenCalledWith(expect.objectContaining({ address: contract, functionName: 'getCastVote', args: [3n, account] }));
  }
);

it('refuses a missing deployment and a mismatched RPC chain', async () => {
  vi.stubEnv('ONEHIVE_DISPUTABLE_VOTING', undefined);
  expect(await cli('check', vote.payload)).toEqual({
    code: 1, stdout: '', stderr: "Configure the Honey app's DAO with HONEY_SIGNER_MANIFEST or ONEHIVE_DISPUTABLE_VOTING before reading chain state.\n"
  });
  vi.stubEnv('ONEHIVE_DISPUTABLE_VOTING', contract);
  client({ getChainId: async () => 10200 });
  expect(await cli('check', vote.payload)).toEqual({
    code: 1, stdout: '', stderr: "Could not verify RPC chain 100. Configure the RPC endpoint for the Honey app's chain.\n"
  });
});
