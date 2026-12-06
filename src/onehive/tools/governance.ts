import {
  buildAddProposalPreview as sdkBuildAddProposalPreview,
  buildProposalActionPreview as sdkBuildProposalActionPreview,
  buildProposalTokenPreview as sdkBuildProposalTokenPreview,
  readConvictionProposal as sdkReadConvictionProposal,
  type ConvictionProposalState,
  type GovernanceAddProposalTxInput,
  type GovernanceGetProposalInput,
  type GovernanceProposalActionInput,
  type GovernanceStakeTxInput,
  type GovernanceWithdrawTxInput
} from '@1hive/honey-sdk/onehive/tools/governance';
import { type TxPreview, addressPattern, fail, ok, uintStringPattern } from '@1hive/honey-sdk/onehive/schemas';
import { governancePreview, type ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { addressFromEnvOrReference, ONEHIVE } from '../addresses.js';
import { withConfiguredSender } from '../addresses.js';

export function buildAddProposalPreview(input: NonNullable<Parameters<typeof sdkBuildAddProposalPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildAddProposalPreview>[1]> = {}) {
  return sdkBuildAddProposalPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), conviction: convictionVotingAddress(), ...deps });
}

export function buildProposalActionPreview(input: NonNullable<Parameters<typeof sdkBuildProposalActionPreview>[0]>, action: Parameters<typeof sdkBuildProposalActionPreview>[1], deps: NonNullable<Parameters<typeof sdkBuildProposalActionPreview>[2]> = {}) {
  return sdkBuildProposalActionPreview(withConfiguredSender(input), action, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), conviction: convictionVotingAddress(), ...deps });
}

export function buildProposalTokenPreview(input: NonNullable<Parameters<typeof sdkBuildProposalTokenPreview>[0]>, action: Parameters<typeof sdkBuildProposalTokenPreview>[1], deps: NonNullable<Parameters<typeof sdkBuildProposalTokenPreview>[2]> = {}) {
  return sdkBuildProposalTokenPreview(withConfiguredSender(input), action, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), conviction: convictionVotingAddress(), ...deps });
}

export function readConvictionProposal(input: NonNullable<Parameters<typeof sdkReadConvictionProposal>[0]>, client?: Parameters<typeof sdkReadConvictionProposal>[1], conviction = convictionVotingAddress()) {
  return sdkReadConvictionProposal(input, client ?? createChainClientFromEnv(input.chainId ?? 100), conviction);
}

export function convictionVotingAddress() {
  return addressFromEnvOrReference('ONEHIVE_CONVICTION_VOTING', 'onehive', 'convictionVoting', ONEHIVE.CONVICTION_VOTING);
}

export const governanceGetProposalTool: ToolDefinition<GovernanceGetProposalInput, ConvictionProposalState> = {
  name: 'onehive_governance_getProposal',
  description: 'Read a 1Hive Conviction Voting proposal by ID.',
  inputSchema: { type: 'object', required: ['proposalId'], additionalProperties: false, properties: { proposalId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, chainId: { enum: [100, 10200, 31337] } } },
  async handler(input) {
    try {
      return ok(await readConvictionProposal(input));
    } catch (error) {
      return fail('proposal_read_failed', error instanceof Error ? error.message : 'Failed to read Conviction Voting proposal.', undefined, true);
    }
  }
};

export const governanceAddProposalTxTool: ToolDefinition<GovernanceAddProposalTxInput, TxPreview> = {
  name: 'onehive_governance_addProposalTx',
  description: 'Build an unsigned Conviction Voting addProposal transaction preview.',
  inputSchema: {
    type: 'object',
    required: ['title', 'link', 'requestedAmountHnyOrWxDai', 'stableRequestAmount', 'beneficiary'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1 },
      link: { type: 'string', minLength: 1 },
      requestedAmountHnyOrWxDai: { type: 'string', pattern: uintStringPattern },
      stableRequestAmount: { type: 'boolean' },
      beneficiary: { type: 'string', pattern: addressPattern },
      from: { type: 'string', pattern: addressPattern },
      chainId: { enum: [100, 10200, 31337] }
    }
  },
  ...governancePreview(async (input, addresses) => {
    try { return await buildAddProposalPreview(input, addresses); }
    catch (error) { return fail('add_proposal_preview_failed', error instanceof Error ? error.message : 'Failed to build addProposal preview.', undefined, true); }
  })
};

export const governanceStakeTxTool: ToolDefinition<GovernanceStakeTxInput, TxPreview> = {
  name: 'onehive_governance_stakeTx',
  description: 'Build an unsigned stakeToProposal or stakeAllToProposal transaction preview.',
  inputSchema: { type: 'object', required: ['proposalId'], additionalProperties: false, properties: { proposalId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, amountHny: { type: 'string', pattern: uintStringPattern }, all: { type: 'boolean' }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  ...governancePreview(async (input, addresses) => {
    try { return await buildProposalTokenPreview(input, 'stake', addresses); }
    catch (error) { return fail('stake_preview_failed', error instanceof Error ? error.message : 'Failed to build stake preview.', undefined, true); }
  })
};

export const governanceWithdrawTxTool: ToolDefinition<GovernanceWithdrawTxInput, TxPreview> = {
  name: 'onehive_governance_withdrawTx',
  description: 'Build an unsigned withdrawFromProposal or withdrawAllFromProposal transaction preview.',
  inputSchema: { type: 'object', required: ['proposalId'], additionalProperties: false, properties: { proposalId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, amountHny: { type: 'string', pattern: uintStringPattern }, all: { type: 'boolean' }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  ...governancePreview(async (input, addresses) => {
    try { return await buildProposalTokenPreview(input, 'withdraw', addresses); }
    catch (error) { return fail('withdraw_preview_failed', error instanceof Error ? error.message : 'Failed to build withdraw preview.', undefined, true); }
  })
};

export const governanceExecuteTxTool: ToolDefinition<GovernanceProposalActionInput, TxPreview> = {
  name: 'onehive_governance_executeTx',
  description: 'Build an unsigned executeProposal transaction preview after state checks.',
  inputSchema: { type: 'object', required: ['proposalId'], additionalProperties: false, properties: { proposalId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  ...governancePreview(async (input, addresses) => {
    try { return await buildProposalActionPreview(input, 'execute', addresses); }
    catch (error) { return fail('execute_preview_failed', error instanceof Error ? error.message : 'Failed to build execute preview.', undefined, true); }
  })
};

export const governanceCancelTxTool: ToolDefinition<GovernanceProposalActionInput, TxPreview> = {
  name: 'onehive_governance_cancelTx',
  description: 'Build an unsigned cancelProposal transaction preview where ABI and permissions allow it.',
  inputSchema: { type: 'object', required: ['proposalId'], additionalProperties: false, properties: { proposalId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  ...governancePreview(async (input, addresses) => {
    try { return await buildProposalActionPreview(input, 'cancel', addresses); }
    catch (error) { return fail('cancel_preview_failed', error instanceof Error ? error.message : 'Failed to build cancel preview.', undefined, true); }
  })
};

export { ProposalNotFound } from '@1hive/honey-sdk/onehive/tools/governance';
