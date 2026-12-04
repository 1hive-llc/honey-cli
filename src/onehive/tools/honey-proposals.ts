import {
  forecastHoneyProposal as sdkForecastHoneyProposal,
  listHoneyProposals as sdkListHoneyProposals,
  type HoneyProposalForecastInput,
  type HoneyProposalForecastOutput,
  type HoneyProposalsListInput,
  type HoneyProposalsListOutput
} from '@1hive/honey-sdk/onehive/tools/honey-proposals';
import type { ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { gardensOptions } from '../clients/garden.js';
import { convictionVotingAddress } from './governance.js';

export function forecastHoneyProposal(input: NonNullable<Parameters<typeof sdkForecastHoneyProposal>[0]>, deps: NonNullable<Parameters<typeof sdkForecastHoneyProposal>[1]> = {}) {
  return sdkForecastHoneyProposal(input, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), conviction: convictionVotingAddress(), garden: gardensOptions(input.chainId ?? 100), ...deps });
}

export function listHoneyProposals(input: NonNullable<Parameters<typeof sdkListHoneyProposals>[0]>, deps: NonNullable<Parameters<typeof sdkListHoneyProposals>[1]> = {}) {
  return sdkListHoneyProposals(input, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? input.network ?? 100), conviction: convictionVotingAddress(), garden: gardensOptions(input.chainId ?? 100), ...deps });
}


export const honeyProposalForecastTool: ToolDefinition<HoneyProposalForecastInput, HoneyProposalForecastOutput> = {
  name: 'onehive_honey_proposal_forecast',
  description: 'Forecast whether a Honey Conviction Voting proposal will pass with current support.',
  inputSchema: {
    type: 'object',
    required: ['proposalId'],
    additionalProperties: false,
    properties: {
      proposalId: { anyOf: [{ type: 'string' }, { type: 'number' }] },
      chainId: { enum: [100, 10200, 31337] },
      network: { enum: [100, 10200, 31337] },
      dao: { type: 'string' },
      averageBlockTimeSeconds: { type: 'number', minimum: 1 }
    }
  },
  handler: forecastHoneyProposal
};

export const honeyProposalsListTool: ToolDefinition<HoneyProposalsListInput, HoneyProposalsListOutput> = {
  name: 'onehive_honey_proposals_list',
  description: 'List canonical Honey/1Hive proposals from the Gardens subgraph and cross-check each proposal against RPC getProposal state by default.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      chainId: { enum: [100, 10200, 31337] },
      network: { enum: [100, 10200, 31337] },
      dao: { type: 'string' },
      first: { type: 'number', minimum: 1, maximum: 50 },
      limit: { type: 'number', minimum: 1, maximum: 50 },
      skip: { type: 'number', minimum: 0 },
      statuses: { type: 'array', items: { type: 'string' } },
      types: { type: 'array', items: { type: 'string' } },
      orderBy: { enum: ['createdAt', 'updatedAt', 'staked'] },
      orderDirection: { enum: ['asc', 'desc'] },
      crossCheckRpc: { type: 'boolean' }
    }
  },
  handler: listHoneyProposals
};
