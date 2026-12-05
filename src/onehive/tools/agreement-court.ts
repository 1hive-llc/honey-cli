import {
  readAgreementCourtStatus as sdkReadAgreementCourtStatus,
  type AgreementCourtInput as Input
} from '@1hive/honey-sdk/onehive/tools/agreement-court';
import type { ToolDefinition } from '../tool-types.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { convictionVotingAddress } from './governance.js';
import { decisionVotingAddress } from './decision.js';
import { addressSchema, chainIdSchema } from '@1hive/honey-sdk/onehive/schema-fields';
import { agreementAddress } from './celeste.js';
import type { ChainClient } from '@1hive/honey-sdk/onehive/clients/chain';

const idSchema = { type: 'string', pattern: '^\\d{1,78}$' };
const properties = { chainId: chainIdSchema, agreement: addressSchema, adapter: addressSchema, proposalId: idSchema, voteId: idSchema };

export function readAgreementCourtStatus(input: NonNullable<Parameters<typeof sdkReadAgreementCourtStatus>[0]>, client?: ChainClient, apps = { conviction: convictionVotingAddress(), decision: decisionVotingAddress() }) {
  return sdkReadAgreementCourtStatus({ ...input, agreement: input.agreement ?? agreementAddress() }, client ?? createChainClientFromEnv(input.chainId ?? 100), apps);
}

export const agreementCourtStatusTool = {
  name: 'onehive_agreement_courtStatus',
  description: 'Read current Agreement settings and an optional Conviction proposal or Decision vote’s saved settings and latest challenge.',
  inputSchema: { type: 'object', additionalProperties: false, properties },
  handler: readAgreementCourtStatus
} satisfies ToolDefinition<Input, unknown>;
