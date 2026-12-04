import {
  resolveOneHiveContext as sdkResolveOneHiveContext,
  type ContextResolveInput,
  type ContextResolveOutput,
  WrongChainError
} from '@1hive/honey-sdk/onehive/tools/context';
import { addressPattern, fail, ok } from '@1hive/honey-sdk/onehive/schemas';
import type { ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { addressFromEnv } from '../addresses.js';

const contractSettings = [
  "ONEHIVE_DAO_KERNEL",
  "ONEHIVE_ACL",
  "ONEHIVE_CONVICTION_VOTING",
  "ONEHIVE_DISPUTABLE_VOTING",
  "ONEHIVE_AGREEMENT",
  "ONEHIVE_HOOKED_TOKEN_MANAGER",
  "ONEHIVE_AGENT_VAULT",
  "ONEHIVE_HONEY_STAKING",
  "ONEHIVE_PRICE_ORACLE",
  "ONEHIVE_FEES_UPDATER",
  "ONEHIVE_COLLATERAL_UPDATER",
  "HONEYSWAP_FACTORY",
  "HONEYSWAP_ROUTER",
  "CELESTE_XDAI_COURT",
  "CELESTE_XDAI_DISPUTE",
  "CELESTE_XDAI_REGISTRY",
  "CELESTE_XDAI_TREASURY",
  "CELESTE_XDAI_SUBSCRIPTIONS"
];
function configuredToken(token: 'HNY' | 'WXDAI', key: string) {
  const address = addressFromEnv(key);
  return address ? { [token]: address } : {};
}

export async function resolveOneHiveContext(input: NonNullable<Parameters<typeof sdkResolveOneHiveContext>[0]>, client = createChainClientFromEnv(input.chainId ?? 100)) {
  const result = await sdkResolveOneHiveContext(input, client, { contracts: Object.fromEntries(contractSettings.flatMap(name => { const address = addressFromEnv(name); return address ? [[name, address]] : []; })), tokens: { ...configuredToken('HNY', 'ONEHIVE_HNY'), ...configuredToken('WXDAI', 'WXDAI') } });
  const endpoint = client.rpcUrl;
  if (!endpoint) return result;
  const url = URL.parse(endpoint);
  // Preserve endpoint context without returning an RPC access token.
  if (!url || url.username || url.password || url.search || url.hash || url.pathname !== '/') return result;
  return { ...result, chain: { ...result.chain, rpcUrl: endpoint } };
}

export const contextResolveTool: ToolDefinition<ContextResolveInput, ContextResolveOutput> = {
  name: 'onehive_context_resolve',
  description: 'Resolve 1Hive chain, token, contract, and feature-flag context. Optionally verify bytecode.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      chainId: { enum: [100, 10200, 31337] },
      verifyCode: { type: 'boolean' },
      includeBalancesFor: { type: 'string', pattern: addressPattern }
    }
  },
  async handler(input) {
    try {
      const { warnings, ...data } = await resolveOneHiveContext(input);
      return ok(data, warnings);
    } catch (error) {
      if (error instanceof WrongChainError) {
        return fail('wrong_chain', error.message, {
          requestedChainId: error.requestedChainId,
          actualChainId: error.actualChainId
        }, false);
      }
      return fail('context_resolve_failed', 'Failed to resolve 1Hive context.', undefined, true);
    }
  }
};
