import {
  buildKlerosStakeTx as sdkBuildKlerosStakeTx,
  readKlerosAdapterStatus as sdkReadKlerosAdapterStatus,
  readKlerosStatus as sdkReadKlerosStatus
} from '@1hive/honey-sdk/onehive/tools/kleros';
import { fail, ok } from '@1hive/honey-sdk/onehive/schemas';
import { addressSchema, chainIdSchema } from '@1hive/honey-sdk/onehive/schema-fields';
import type { ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';

type KlerosStatusInput = Parameters<typeof sdkReadKlerosStatus>[0];
type KlerosStatusOutput = Awaited<ReturnType<typeof sdkReadKlerosStatus>>;
type AdapterStatusInput = Parameters<typeof sdkReadKlerosAdapterStatus>[0];
type StakeInput = Parameters<typeof sdkBuildKlerosStakeTx>[0];

export function buildKlerosStakeTx(input: NonNullable<Parameters<typeof sdkBuildKlerosStakeTx>[0]>, client?: Parameters<typeof sdkBuildKlerosStakeTx>[1]) {
  return sdkBuildKlerosStakeTx(input, client ?? createChainClientFromEnv(input.chainId));
}

export function readKlerosAdapterStatus(input: NonNullable<Parameters<typeof sdkReadKlerosAdapterStatus>[0]>, client?: Parameters<typeof sdkReadKlerosAdapterStatus>[1]) {
  return sdkReadKlerosAdapterStatus(input, client ?? createChainClientFromEnv(input.chainId));
}

export function readKlerosStatus(input: NonNullable<Parameters<typeof sdkReadKlerosStatus>[0]>, client?: Parameters<typeof sdkReadKlerosStatus>[1]) {
  return sdkReadKlerosStatus(input, client ?? createChainClientFromEnv(input.chainId));
}

export const klerosStatusTool: ToolDefinition<KlerosStatusInput, KlerosStatusOutput> = {
  name: 'onehive_kleros_status',
  description: 'Inspect explicit Honey/Kleros candidate bindings without signing or changing deployment policy.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['chainId', 'core', 'expectedToken'],
    properties: { chainId: chainIdSchema, core: addressSchema, expectedToken: addressSchema }
  },
  async handler(input) {
    try {
      return ok(await readKlerosStatus(input), [
        'Read-only inspection of caller-supplied addresses, not an approved deployment or ABI/implementation verification. Proxy code hashes do not identify implementation code. Reads are not an atomic snapshot.',
        'Stake totals are raw token units. A configured strategy does not prove the selected Honey identity/weight rules; no signing or submission is enabled. ERC20 arbitration-fee acceptance does not establish Honey-funded appeal support.'
      ]);
    } catch {
      // RPC errors can contain credential-bearing endpoint URLs; do not forward them.
      return fail('kleros_status_failed', 'Kleros inspection failed. Check explicit chain, addresses, token/core linkage, candidate ABI and deployed code.', undefined, false);
    }
  }
};

export const klerosAdapterStatusTool: ToolDefinition<AdapterStatusInput, Awaited<ReturnType<typeof readKlerosAdapterStatus>>> = {
  name: 'onehive_kleros_adapterStatus',
  description: 'Read explicit Agreement/Honey/Kleros bridge bindings, current fees and optional final ruling.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['chainId', 'core', 'expectedToken', 'adapter', 'agreement'],
    properties: { chainId: chainIdSchema, core: addressSchema, expectedToken: addressSchema,
      adapter: addressSchema, agreement: addressSchema, disputeId: { type: 'string', pattern: '^\\d+$' } } },
  async handler(input) {
    try {
      return ok(await readKlerosAdapterStatus(input), [
        'Read-only caller-supplied bindings, not implementation attestation or switch authorization. Fee quotes may change. Reads are not atomic.',
        'A final adapter ruling does not prove Agreement.resolve or proposal execution occurred. Rulings: 2 void, 3 challenger, 4 submitter.'
      ]);
    } catch {
      return fail('kleros_adapter_status_failed', 'Adapter inspection failed. Check chain, explicit bindings, deployed code and dispute ID.', undefined, false);
    }
  }
};

export const klerosStakeTool: ToolDefinition<StakeInput, Awaited<ReturnType<typeof buildKlerosStakeTx>>> = {
  name: 'onehive_kleros_stakeTx',
  description: 'Build and simulate an unsigned Honey Keeper target-stake preview. Candidate submission remains blocked pending a deployment ABI lock.',
  inputSchema: { type: 'object', additionalProperties: false,
    required: ['chainId', 'core', 'expectedToken', 'from', 'courtId', 'amount'],
    properties: { chainId: chainIdSchema, core: addressSchema, expectedToken: addressSchema, from: addressSchema,
      courtId: { type: 'string', pattern: '^\\d{1,29}$' }, amount: { type: 'string', pattern: '^\\d+(\\.\\d{1,18})?$' } } },
  async handler(input) {
    try {
      return ok(await buildKlerosStakeTx(input), [
        'Unsigned preview only. Candidate addresses are not ABI-locked or approved for submission, even if simulation succeeds.',
        'Increasing stake requires Honey balance and allowance to Core. This command does not approve tokens. Successful simulation may queue a change rather than immediately changing stake.'
      ]);
    } catch {
      return fail('kleros_stake_preview_failed', 'Stake preview failed. Check explicit chain, addresses, Honey linkage, dispute system ID and amount (at most 18 decimals).', undefined, false);
    }
  }
};

export { adapterAbi } from '@1hive/honey-sdk/onehive/tools/kleros';
