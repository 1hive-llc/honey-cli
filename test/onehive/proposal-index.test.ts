import { afterEach, expect, it, vi } from 'vitest';
import { readConfiguredProposalPage } from '../../src/onehive/proposal-index.js';

const hash = `0x${'5'.repeat(64)}`;
const agreement = `0x${'1'.repeat(40)}`;
const convictionVoting = `0x${'2'.repeat(40)}`;
const decisionVoting = `0x${'3'.repeat(40)}`;
const honey = `0x${'4'.repeat(40)}`;

vi.mock('../../src/onehive/shared-policy.js', () => ({
  loadDeploymentBinding: async () => ({
    client: {
      getBlockNumber: async () => 100n,
      getBlock: async () => ({ hash })
    },
    deployment: {
      checkpoint: { blockNumber: 90n },
      contracts: {
        Agreement: { address: agreement },
        ConvictionVoting: { address: convictionVoting },
        DecisionVoting: { address: decisionVoting },
        Honey: { address: honey }
      }
    }
  })
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('uses the SDK proposal index for a canonical manifest-bound page', async () => {
  vi.stubEnv('HONEY_SUBGRAPH_URL', 'http://127.0.0.1:1/index');
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    expect(JSON.parse(init.body).variables).toEqual({ skip: 8 });
    return Response.json({ data: {
      _meta: { block: { number: 99, hash }, hasIndexingErrors: false },
      deployment: { agreement, convictionVoting, decisionVoting, honey },
      proposals: [{ id: '12', title: 'Seed library', status: 'Active', link: '0x' }]
    } });
  }));
  expect(await readConfiguredProposalPage('manifest.json', 31337, 2)).toMatchObject({
    ok: true, data: { indexBlock: '99', rows: [{ id: '12', title: 'Seed library' }] }
  });
});

it('refuses a proposal page from another deployment', async () => {
  vi.stubEnv('HONEY_SUBGRAPH_URL', 'http://127.0.0.1:1/index');
  vi.stubGlobal('fetch', async () => Response.json({ data: {
    _meta: { block: { number: 99, hash }, hasIndexingErrors: false },
    deployment: { agreement, convictionVoting, decisionVoting, honey: agreement },
    proposals: []
  } }));
  expect(await readConfiguredProposalPage('manifest.json', 31337, 1)).toMatchObject({
    ok: false, error: { code: 'index_unavailable' }
  });
});
