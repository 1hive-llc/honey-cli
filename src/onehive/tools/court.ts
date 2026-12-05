import {
  buildCourtAppealPreview as sdkBuildCourtAppealPreview,
  buildCourtClaimRewardsPreview as sdkBuildCourtClaimRewardsPreview,
  buildCourtCommitPreview as sdkBuildCourtCommitPreview,
  buildCourtHeartbeatPreview as sdkBuildCourtHeartbeatPreview,
  buildCourtRevealPreview as sdkBuildCourtRevealPreview,
  buildCourtStakePreview as sdkBuildCourtStakePreview,
  buildCourtTokenActivationPreview as sdkBuildCourtTokenActivationPreview,
  readCourtRewards as sdkReadCourtRewards,
  readCourtStatus as sdkReadCourtStatus,
  readCourtSubgraphStatus as sdkReadCourtSubgraphStatus,
  type CourtAppealTxInput,
  type CourtCommitTxInput,
  type CourtHeartbeatTxInput,
  type CourtRevealTxInput,
  type CourtRewardsInput,
  type CourtRewardsOutput,
  type CourtStakeTxInput,
  type CourtStatusInput,
  type CourtStatusOutput,
  type CourtSubgraphStatusInput,
  type CourtSubgraphStatusOutput,
  type CourtTokenActivationTxInput
} from '@1hive/honey-sdk/onehive/tools/court';
import { type TxPreview, addressPattern } from '@1hive/honey-sdk/onehive/schemas';
import { addressSchema, amountStringSchema, chainIdSchema, commonTxFields, hexBytesSchema } from '@1hive/honey-sdk/onehive/schema-fields';
import type { ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { addressFromEnvOrReference, CELESTE, TOKENS } from '../addresses.js';
import { withConfiguredSender } from '../addresses.js';
import { bytes32Schema, uintIdSchema } from '@1hive/honey-sdk/onehive/schema-fields';
import { disputeIndexOptions } from '../dispute-index.js';

const MAX_HEARTBEAT_TRANSITIONS = 200;

const courtVoteInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    voteId: uintIdSchema,
    disputeId: uintIdSchema,
    roundId: uintIdSchema,
    commitment: bytes32Schema,
    outcome: uintIdSchema,
    salt: bytes32Schema,
    juror: addressSchema,
    ...commonTxFields()
  }
};

const courtRewardsInputSchema = { type: 'object', required: ['disputeId'], additionalProperties: false, properties: { disputeId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, roundId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, juror: { type: 'string', pattern: addressPattern }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } };

export function buildCourtAppealPreview(input: NonNullable<Parameters<typeof sdkBuildCourtAppealPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildCourtAppealPreview>[1]> = {}) {
  return sdkBuildCourtAppealPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function buildCourtClaimRewardsPreview(input: NonNullable<Parameters<typeof sdkBuildCourtClaimRewardsPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildCourtClaimRewardsPreview>[1]> = {}) {
  return sdkBuildCourtClaimRewardsPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function buildCourtCommitPreview(input: NonNullable<Parameters<typeof sdkBuildCourtCommitPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildCourtCommitPreview>[1]> = {}) {
  return sdkBuildCourtCommitPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function buildCourtHeartbeatPreview(input: NonNullable<Parameters<typeof sdkBuildCourtHeartbeatPreview>[0]> = {}, deps: NonNullable<Parameters<typeof sdkBuildCourtHeartbeatPreview>[1]> = {}) {
  return sdkBuildCourtHeartbeatPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function buildCourtRevealPreview(input: NonNullable<Parameters<typeof sdkBuildCourtRevealPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildCourtRevealPreview>[1]> = {}) {
  return sdkBuildCourtRevealPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function buildCourtStakePreview(input: NonNullable<Parameters<typeof sdkBuildCourtStakePreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildCourtStakePreview>[1]> = {}) {
  return sdkBuildCourtStakePreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function buildCourtTokenActivationPreview(input: NonNullable<Parameters<typeof sdkBuildCourtTokenActivationPreview>[0]>, action: Parameters<typeof sdkBuildCourtTokenActivationPreview>[1], deps: NonNullable<Parameters<typeof sdkBuildCourtTokenActivationPreview>[2]> = {}) {
  return sdkBuildCourtTokenActivationPreview(withConfiguredSender(input), action, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function readCourtRewards(input: NonNullable<Parameters<typeof sdkReadCourtRewards>[0]>, deps: NonNullable<Parameters<typeof sdkReadCourtRewards>[1]> = {}) {
  return sdkReadCourtRewards(input, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function readCourtStatus(input: NonNullable<Parameters<typeof sdkReadCourtStatus>[0]> = {}, deps: NonNullable<Parameters<typeof sdkReadCourtStatus>[1]> = {}) {
  return sdkReadCourtStatus(input, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

export function readCourtSubgraphStatus(input: NonNullable<Parameters<typeof sdkReadCourtSubgraphStatus>[0]> = {}, deps: NonNullable<Parameters<typeof sdkReadCourtSubgraphStatus>[1]> = {}) {
  return sdkReadCourtSubgraphStatus({ ...disputeIndexOptions(), ...input }, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...courtOptions(), ...deps });
}

function courtOptions() {
  return { addresses: {
    court: addressFromEnvOrReference('CELESTE_COURT', 'celeste', 'court', CELESTE.COURT),
    registry: addressFromEnvOrReference('CELESTE_REGISTRY', 'celeste', 'registry', CELESTE.REGISTRY),
    honey: addressFromEnvOrReference('ONEHIVE_HNY', 'tokens', 'HNY', TOKENS.HNY)
  } };
}


export const courtStatusTool: ToolDefinition<CourtStatusInput, CourtStatusOutput> = {
  name: 'onehive_court_status',
  description: 'Read Honey/Disputes term status and heartbeat requirements from RPC.',
  inputSchema: { type: 'object', additionalProperties: false, properties: { chainId: { enum: [100, 10200, 31337] }, verifyCode: { type: 'boolean' } } },
  handler: readCourtStatus
};

export const courtHeartbeatTxTool: ToolDefinition<CourtHeartbeatTxInput, TxPreview> = {
  name: 'onehive_court_heartbeatTx',
  description: 'Build an unsigned Disputes heartbeat(uint64) transaction preview after checking needed term transitions.',
  inputSchema: { type: 'object', additionalProperties: false, properties: { maxTransitions: { type: 'number', minimum: 1, maximum: MAX_HEARTBEAT_TRANSITIONS }, ...commonTxFields() } },
  handler: buildCourtHeartbeatPreview
};

export const courtSubgraphStatusTool: ToolDefinition<CourtSubgraphStatusInput, CourtSubgraphStatusOutput> = {
  name: 'onehive_court_subgraphStatus',
  description: 'Check Honey Disputes and Agreement subgraph health and compare indexed dispute term to RPC where possible.',
  inputSchema: { type: 'object', additionalProperties: false, properties: { chainId: chainIdSchema, celesteSubgraphUrl: { type: 'string' }, agreementSubgraphUrl: { type: 'string' }, maxIndexedAgeSeconds: { type: 'number', minimum: 1 } } },
  handler: readCourtSubgraphStatus
};

export const courtStakeTxTool: ToolDefinition<CourtStakeTxInput, TxPreview> = {
  name: 'onehive_court_stakeTx',
  description: 'Build an unsigned Disputes registry stakeFor HNY transaction preview after allowance checks.',
  inputSchema: { type: 'object', required: ['amountHny'], additionalProperties: false, properties: { amountHny: amountStringSchema, juror: addressSchema, data: hexBytesSchema, ...commonTxFields() } },
  handler: buildCourtStakePreview
};

export const courtActivateTxTool: ToolDefinition<CourtTokenActivationTxInput, TxPreview> = {
  name: 'onehive_court_activateTx',
  description: 'Build an unsigned Disputes registry activate HNY transaction preview.',
  inputSchema: { type: 'object', required: ['amountHny'], additionalProperties: false, properties: { amountHny: amountStringSchema, ...commonTxFields() } },
  handler: (input) => buildCourtTokenActivationPreview(input, 'activate')
};

export const courtDeactivateTxTool: ToolDefinition<CourtTokenActivationTxInput, TxPreview> = {
  name: 'onehive_court_deactivateTx',
  description: 'Build an unsigned Disputes registry deactivate HNY transaction preview.',
  inputSchema: courtActivateTxTool.inputSchema,
  handler: (input) => buildCourtTokenActivationPreview(input, 'deactivate')
};

export const courtUnstakeTxTool: ToolDefinition<CourtTokenActivationTxInput, TxPreview> = {
  name: 'onehive_court_unstakeTx',
  description: 'Build an unsigned Disputes registry unstake HNY transaction preview.',
  inputSchema: courtActivateTxTool.inputSchema,
  handler: (input) => buildCourtTokenActivationPreview(input, 'unstake')
};

export const courtCommitTxTool: ToolDefinition<CourtCommitTxInput, TxPreview> = {
  name: 'onehive_court_commitTx',
  description: 'Build an unsigned Celeste voting commit transaction preview for a keeper vote.',
  inputSchema: courtVoteInputSchema,
  handler: buildCourtCommitPreview
};

export const courtRevealTxTool: ToolDefinition<CourtRevealTxInput, TxPreview> = {
  name: 'onehive_court_revealTx',
  description: 'Build an unsigned Celeste voting reveal transaction preview for a keeper vote.',
  inputSchema: courtVoteInputSchema,
  handler: buildCourtRevealPreview
};

export const courtAppealTxTool: ToolDefinition<CourtAppealTxInput, TxPreview> = {
  name: 'onehive_court_appealTx',
  description: 'Build an unsigned Celeste dispute appeal or confirm-appeal transaction preview after fee-token allowance checks.',
  inputSchema: { type: 'object', required: ['disputeId'], additionalProperties: false, properties: { disputeId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, roundId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, outcome: { oneOf: [{ type: 'string' }, { type: 'number' }] }, ruling: { oneOf: [{ type: 'string' }, { type: 'number' }] }, confirm: { type: 'boolean' }, mode: { enum: ['create', 'confirm'] }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: buildCourtAppealPreview
};

export const courtRewardsTool: ToolDefinition<CourtRewardsInput, CourtRewardsOutput> = {
  name: 'onehive_court_rewards',
  description: 'Read Honey Disputes Keeper reward eligibility for a dispute and optional round.',
  inputSchema: courtRewardsInputSchema,
  handler: readCourtRewards
};

export const courtClaimRewardsTxTool: ToolDefinition<CourtRewardsInput, TxPreview> = {
  name: 'onehive_court_claimRewardsTx',
  description: 'Build an unsigned Celeste settleReward transaction preview for a Keeper reward claim.',
  inputSchema: courtRewardsInputSchema,
  handler: buildCourtClaimRewardsPreview
};
