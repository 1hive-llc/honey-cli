import {
  buildChallengeActionPreview as sdkBuildChallengeActionPreview,
  buildCloseActionPreview as sdkBuildCloseActionPreview,
  buildDisputeActionPreview as sdkBuildDisputeActionPreview,
  buildSettleActionPreview as sdkBuildSettleActionPreview,
  buildSignAgreementPreview as sdkBuildSignAgreementPreview,
  buildSubmitEvidencePreview as sdkBuildSubmitEvidencePreview,
  readAgreementState as sdkReadAgreementState,
  type AgreementStateOutput,
  type CelesteActionInput,
  type CelesteChallengeActionTxInput,
  type CelesteDisputeActionTxInput,
  type CelesteGetAgreementStateInput,
  type CelesteSignAgreementTxInput,
  type CelesteSubmitEvidenceTxInput
} from '@1hive/honey-sdk/onehive/tools/celeste';
import { type TxPreview, addressPattern, uintStringPattern } from '@1hive/honey-sdk/onehive/schemas';
import type { ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { addressFromEnvOrReference, ONEHIVE } from '../addresses.js';
import { withConfiguredSender } from '../addresses.js';

export function buildChallengeActionPreview(input: NonNullable<Parameters<typeof sdkBuildChallengeActionPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildChallengeActionPreview>[1]> = {}) {
  return sdkBuildChallengeActionPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), agreement: agreementAddress(), ...deps });
}

export function buildCloseActionPreview(input: NonNullable<Parameters<typeof sdkBuildCloseActionPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildCloseActionPreview>[1]> = {}) {
  return sdkBuildCloseActionPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), agreement: agreementAddress(), ...deps });
}

export function buildDisputeActionPreview(input: NonNullable<Parameters<typeof sdkBuildDisputeActionPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildDisputeActionPreview>[1]> = {}) {
  return sdkBuildDisputeActionPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), agreement: agreementAddress(), ...deps });
}

export function buildSettleActionPreview(input: NonNullable<Parameters<typeof sdkBuildSettleActionPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildSettleActionPreview>[1]> = {}) {
  return sdkBuildSettleActionPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), agreement: agreementAddress(), ...deps });
}

export function buildSignAgreementPreview(input: NonNullable<Parameters<typeof sdkBuildSignAgreementPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildSignAgreementPreview>[1]> = {}) {
  return sdkBuildSignAgreementPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), agreement: agreementAddress(), ...deps });
}

export function buildSubmitEvidencePreview(input: NonNullable<Parameters<typeof sdkBuildSubmitEvidencePreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildSubmitEvidencePreview>[1]> = {}) {
  return sdkBuildSubmitEvidencePreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), agreement: agreementAddress(), ...deps });
}

export function readAgreementState(input: NonNullable<Parameters<typeof sdkReadAgreementState>[0]>, deps: NonNullable<Parameters<typeof sdkReadAgreementState>[1]> = {}) {
  return sdkReadAgreementState(input, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), agreement: agreementAddress(), ...deps });
}

export function agreementAddress() {
  return addressFromEnvOrReference('ONEHIVE_AGREEMENT', 'onehive', 'agreement', ONEHIVE.AGREEMENT);
}

export const celesteGetAgreementStateTool: ToolDefinition<CelesteGetAgreementStateInput, AgreementStateOutput> = {
  name: 'onehive_celeste_getAgreementState',
  description: 'Read 1Hive Agreement/Celeste signer, action, challenge, and collateral state.',
  inputSchema: { type: 'object', additionalProperties: false, properties: { actionId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, signer: { type: 'string', pattern: addressPattern }, disputableApp: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => readAgreementState(input)
};

export const celesteSignAgreementTxTool: ToolDefinition<CelesteSignAgreementTxInput, TxPreview> = {
  name: 'onehive_celeste_signAgreementTx',
  description: 'Build an unsigned Agreement sign(settingId) transaction preview.',
  inputSchema: { type: 'object', required: ['settingId'], additionalProperties: false, properties: { settingId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => buildSignAgreementPreview(input)
};

export const celesteChallengeActionTxTool: ToolDefinition<CelesteChallengeActionTxInput, TxPreview> = {
  name: 'onehive_celeste_challengeActionTx',
  description: 'Build an unsigned Agreement challengeAction transaction preview with collateral-risk warnings.',
  inputSchema: { type: 'object', required: ['actionId', 'settlementOfferHny', 'finishedEvidence', 'context'], additionalProperties: false, properties: { actionId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, settlementOfferHny: { type: 'string', pattern: uintStringPattern }, finishedEvidence: { type: 'boolean' }, context: { type: 'string', minLength: 1 }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => buildChallengeActionPreview(input)
};

export const celesteSettleActionTxTool: ToolDefinition<CelesteActionInput, TxPreview> = {
  name: 'onehive_celeste_settleActionTx',
  description: 'Build an unsigned Agreement settleAction transaction preview when state allows.',
  inputSchema: { type: 'object', required: ['actionId'], additionalProperties: false, properties: { actionId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => buildSettleActionPreview(input)
};

export const celesteDisputeActionTxTool: ToolDefinition<CelesteDisputeActionTxInput, TxPreview> = {
  name: 'onehive_celeste_disputeActionTx',
  description: 'Build an unsigned Agreement disputeAction transaction preview when state allows.',
  inputSchema: { type: 'object', required: ['actionId', 'submitterFinishedEvidence'], additionalProperties: false, properties: { actionId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, submitterFinishedEvidence: { type: 'boolean' }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => buildDisputeActionPreview(input)
};

export const celesteSubmitEvidenceTxTool: ToolDefinition<CelesteSubmitEvidenceTxInput, TxPreview> = {
  name: 'onehive_celeste_submitEvidenceTx',
  description: 'Build an unsigned Agreement submitEvidence transaction preview.',
  inputSchema: { type: 'object', required: ['disputeId', 'evidence', 'finished'], additionalProperties: false, properties: { actionId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, disputeId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, evidence: { type: 'string', minLength: 1 }, finished: { type: 'boolean' }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => buildSubmitEvidencePreview(input)
};

export const celesteCloseActionTxTool: ToolDefinition<CelesteActionInput, TxPreview> = {
  name: 'onehive_celeste_closeActionTx',
  description: 'Build an unsigned Agreement closeAction transaction preview when state allows.',
  inputSchema: { type: 'object', required: ['actionId'], additionalProperties: false, properties: { actionId: { oneOf: [{ type: 'string' }, { type: 'number' }] }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } } },
  handler: (input) => buildCloseActionPreview(input)
};
