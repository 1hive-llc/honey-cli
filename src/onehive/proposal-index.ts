import { indexedProposalPage } from '@1hive/honey-sdk/web/subgraph';
import { validateRpcUrl } from '@1hive/honey-sdk/onehive/clients/rpc-url';
import { fail, ok } from '@1hive/honey-sdk/onehive/schemas';
import { loadDeploymentBinding } from './shared-policy.js';

export async function readConfiguredProposalPage(path: string, chainId: number, page: number) {
  const indexUrl = process.env.HONEY_SUBGRAPH_URL;
  if (!indexUrl) return fail('index_unconfigured', 'Set HONEY_SUBGRAPH_URL to the index for the selected deployment.');
  try {
    const url = validateRpcUrl(indexUrl);
    if (url.protocol !== 'https:') validateRpcUrl(indexUrl, true);
    const { client, deployment } = await loadDeploymentBinding(path, chainId);
    const { Agreement, ConvictionVoting, DecisionVoting, Honey } = deployment.contracts;
    if (!Agreement || !ConvictionVoting || !DecisionVoting || !Honey) throw new Error('Incomplete deployment.');
    const expected = { agreement: Agreement.address, convictionVoting: ConvictionVoting.address, decisionVoting: DecisionVoting.address, honey: Honey.address };
    const head = await client.getBlockNumber();
    const result = await indexedProposalPage(url.href, head, expected, page, fetch, deployment.checkpoint?.blockNumber, async (block, hash) => {
      const canonical = await client.getBlock({ blockNumber: BigInt(block) });
      return canonical.hash?.toLowerCase() === hash.toLowerCase();
    });
    if (result) return ok(result);
  } catch {
    return fail('index_unavailable', 'Could not verify the deployment or its proposal index.');
  }
  return fail('index_unavailable', 'The proposal index did not return a current canonical page for this deployment.');
}
