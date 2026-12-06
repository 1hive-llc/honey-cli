import {
  buildDecisionCastVotePreview as sdkBuildDecisionCastVotePreview,
  buildDecisionExecutePreview as sdkBuildDecisionExecutePreview,
  buildDecisionNewVotePreview as sdkBuildDecisionNewVotePreview,
  listDecisionVotes as sdkListDecisionVotes,
  readDecisionVote as sdkReadDecisionVote,
  type DecisionExecuteTxInput,
  type DecisionGetVoteInput,
  type DecisionNewVoteInput,
  type DecisionVoteState,
  type DecisionVoteTxInput
} from '@1hive/honey-sdk/onehive/tools/decision';
import { type ChainId, type TxPreview, addressPattern } from '@1hive/honey-sdk/onehive/schemas';
import { governancePreview, type ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { addressFromEnvOrReference, ONEHIVE } from '../addresses.js';
import { withConfiguredSender } from '../addresses.js';

export function buildDecisionCastVotePreview(input: NonNullable<Parameters<typeof sdkBuildDecisionCastVotePreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildDecisionCastVotePreview>[1]> = {}) {
  return sdkBuildDecisionCastVotePreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), decision: decisionVotingAddress(), ...deps });
}

export function buildDecisionExecutePreview(input: NonNullable<Parameters<typeof sdkBuildDecisionExecutePreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildDecisionExecutePreview>[1]> = {}) {
  return sdkBuildDecisionExecutePreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), decision: decisionVotingAddress(), ...deps });
}

export function buildDecisionNewVotePreview(input: NonNullable<Parameters<typeof sdkBuildDecisionNewVotePreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildDecisionNewVotePreview>[1]> = {}) {
  return sdkBuildDecisionNewVotePreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), decision: decisionVotingAddress(), ...deps });
}

export function listDecisionVotes(input: NonNullable<Parameters<typeof sdkListDecisionVotes>[0]>, deps: NonNullable<Parameters<typeof sdkListDecisionVotes>[1]> = {}) {
  return sdkListDecisionVotes(input, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), decision: decisionVotingAddress(), ...deps });
}

export function readDecisionVote(input: NonNullable<Parameters<typeof sdkReadDecisionVote>[0]>, deps: NonNullable<Parameters<typeof sdkReadDecisionVote>[1]> = {}) {
  return sdkReadDecisionVote(input, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), decision: decisionVotingAddress(), ...deps });
}

export function decisionVotingAddress() {
  return addressFromEnvOrReference('ONEHIVE_DISPUTABLE_VOTING', 'onehive', 'disputableVoting', ONEHIVE.DISPUTABLE_VOTING);
}

export const decisionListTool: ToolDefinition<{ chainId?: ChainId; limit?: number; skip?: number }, { votes: DecisionVoteState[]; total: string; hasNext: boolean }> = {
  name: 'onehive_decision_list',
  description: 'Read a page of Decision votes. Example: {"limit": 10, "skip": 0}.',
  inputSchema: { type: 'object', additionalProperties: false, properties: { chainId: { enum: [100, 10200, 31337] }, limit: { type: 'integer', minimum: 1, maximum: 100 }, skip: { type: 'integer', minimum: 0 } } },
  handler: input => listDecisionVotes(input)
};

export const decisionGetVoteTool: ToolDefinition<DecisionGetVoteInput, DecisionVoteState> = {
  name: 'onehive_decision_getVote',
  description: 'Read a 1Hive Decision/Disputable Voting vote by ID.',
  inputSchema: { type: 'object', required: ['voteId'], additionalProperties: false, properties: { voteId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, voter: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => readDecisionVote(input)
};

export const decisionNewVoteTxTool: ToolDefinition<DecisionNewVoteInput, TxPreview> = {
  name: 'onehive_decision_newVoteTx',
  description: 'Build an unsigned Decision/Disputable Voting newVote transaction preview.',
  inputSchema: { type: 'object', required: ['context'], additionalProperties: false, properties: { context: { type: 'string', minLength: 1 }, executionScript: { type: 'string', pattern: '^0x[a-fA-F0-9]*$' }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  ...governancePreview((input, addresses) => buildDecisionNewVotePreview(input, addresses))
};

export const decisionVoteTxTool: ToolDefinition<DecisionVoteTxInput, TxPreview> = {
  name: 'onehive_decision_voteTx',
  description: 'Build an unsigned Decision/Disputable Voting vote transaction preview.',
  inputSchema: { type: 'object', required: ['voteId', 'supports'], additionalProperties: false, properties: { voteId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, supports: { type: 'boolean' }, principal: { type:'string', pattern:addressPattern }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  ...governancePreview((input, addresses) => buildDecisionCastVotePreview(input, addresses))
};

export const decisionExecuteTxTool: ToolDefinition<DecisionExecuteTxInput, TxPreview> = {
  name: 'onehive_decision_executeTx',
  description: 'Build an unsigned Decision/Disputable Voting executeVote transaction preview after state checks.',
  inputSchema: { type: 'object', required: ['voteId', 'executionScript'], additionalProperties: false, properties: { voteId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, executionScript: { type: 'string', pattern: '^0x[a-fA-F0-9]*$' }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  ...governancePreview((input, addresses) => buildDecisionExecutePreview(input, addresses))
};
