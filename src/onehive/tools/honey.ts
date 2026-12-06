import { type HexAddress, fail } from '@1hive/honey-sdk/onehive/schemas';
import {
  buildHoneyApprovalPreview as sdkBuildHoneyApprovalPreview,
  buildHoneyQuote as sdkBuildHoneyQuote,
  buildHoneySwapPreview as sdkBuildHoneySwapPreview,
  type HoneyApproveTxInput,
  type HoneyQuoteInput,
  type HoneyQuoteOutput,
  type HoneySwapTxInput
} from '@1hive/honey-sdk/onehive/tools/honey';
import { type TxPreview, addressPattern, uintStringPattern } from '@1hive/honey-sdk/onehive/schemas';
import { governancePreview, type ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { HONEYSWAP } from '../addresses.js';
import { withConfiguredSender } from '../addresses.js';
import { decodeHoneyQuoteId } from '@1hive/honey-sdk/onehive/tools/honey';

export function unlimitedApprovalPhrase(token: HexAddress, spender: HexAddress): string {
  return `APPROVE UNLIMITED ${token} FOR ${spender}`;
}

type ApprovalInput = Omit<HoneyApproveTxInput, 'unlimitedApprovalConfirmed'> & { unlimitedApprovalConfirmation?: string };

export async function buildHoneyApprovalPreview(input: ApprovalInput, deps: NonNullable<Parameters<typeof sdkBuildHoneyApprovalPreview>[1]> = {}) {
  const spender = input.spender ?? HONEYSWAP.ROUTER;
  const phrase = unlimitedApprovalPhrase(input.token, spender);
  const confirmed = input.unlimitedApprovalConfirmation === phrase;
  if (input.unlimited && !confirmed) return fail<TxPreview>('unlimited_approval_rejected', `Unlimited approval requires exact confirmation phrase: ${phrase}`, { confirmationPhrase: phrase }, false);
  const sdkInput = { ...input, unlimitedApprovalConfirmed: confirmed };
  return sdkBuildHoneyApprovalPreview(withConfiguredSender(sdkInput), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...deps });
}

export function buildHoneyQuote(input: NonNullable<Parameters<typeof sdkBuildHoneyQuote>[0]>, deps: NonNullable<Parameters<typeof sdkBuildHoneyQuote>[1]> = {}) {
  return sdkBuildHoneyQuote(input, { client: deps.client ?? createChainClientFromEnv(input.chainId ?? 100), ...deps });
}


export function buildHoneySwapPreview(input: NonNullable<Parameters<typeof sdkBuildHoneySwapPreview>[0]>, deps: NonNullable<Parameters<typeof sdkBuildHoneySwapPreview>[1]> = {}) {
  return sdkBuildHoneySwapPreview(withConfiguredSender(input), { client: deps.client ?? createChainClientFromEnv(input.chainId ?? (input.quoteId ? decodeHoneyQuoteId(input.quoteId).chainId : 100)), ...deps });
}

export const honeyQuoteTool: ToolDefinition<HoneyQuoteInput, HoneyQuoteOutput> = {
  name: 'onehive_honey_quote',
  description: 'Quote buying or selling HNY on Honeyswap Router02.',
  inputSchema: {
    type: 'object', required: ['side', 'exact', 'amount'], additionalProperties: false,
    properties: { side: { enum: ['buy', 'sell'] }, exact: { enum: ['input', 'output'] }, amount: { type: 'string', pattern: uintStringPattern }, inputToken: { type: 'string', pattern: addressPattern }, outputToken: { type: 'string', pattern: addressPattern }, path: { type: 'array', items: { type: 'string', pattern: addressPattern }, minItems: 2 }, slippageBps: { type: 'number', minimum: 1, maximum: 5000 }, recipient: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } }
  },
  handler: (input) => buildHoneyQuote(input)
};

export const honeyApproveTxTool: ToolDefinition<ApprovalInput, TxPreview> = {
  name: 'onehive_honey_approveTx',
  description: 'Build an unsigned ERC-20 approval transaction preview for Honeyswap.',
  inputSchema: {
    type: 'object', required: ['token', 'amount'], additionalProperties: false,
    properties: { token: { type: 'string', pattern: addressPattern }, spender: { type: 'string', pattern: addressPattern }, amount: { type: 'string', pattern: uintStringPattern }, unlimited: { type: 'boolean' }, unlimitedApprovalConfirmation: { type: 'string' }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } }
  },
  ...governancePreview((input) => buildHoneyApprovalPreview(input))
};

export const honeySwapTxTool: ToolDefinition<HoneySwapTxInput, TxPreview> = {
  name: 'onehive_honey_swapTx',
  description: 'Build an unsigned Honeyswap Router02 swap transaction preview for HNY buy/sell.',
  inputSchema: {
    type: 'object', required: ['side', 'exact', 'amount', 'slippageBps', 'recipient', 'quoteId'], additionalProperties: false,
    properties: { side: { enum: ['buy', 'sell'] }, exact: { enum: ['input', 'output'] }, amount: { type: 'string', pattern: uintStringPattern }, inputToken: { type: 'string', pattern: addressPattern }, outputToken: { type: 'string', pattern: addressPattern }, path: { type: 'array', items: { type: 'string', pattern: addressPattern }, minItems: 2 }, slippageBps: { type: 'number', minimum: 1, maximum: 5000 }, recipient: { type: 'string', pattern: addressPattern }, deadlineMinutes: { type: 'number', minimum: 1, maximum: 120 }, quoteId: { type: 'string' }, from: { type: 'string', pattern: addressPattern }, chainId: { enum: [100, 10200, 31337] } }
  },
  handler: (input) => buildHoneySwapPreview(input)
};

export { decodeHoneyQuoteId } from '@1hive/honey-sdk/onehive/tools/honey';
