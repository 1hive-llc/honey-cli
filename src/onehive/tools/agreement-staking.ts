import { buildAgreementRetrievePreview, type AgreementRetrieveInput as Input } from '@1hive/honey-sdk/onehive/tools/agreement-staking';
import { addressPattern, fail, type TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import { addressFromEnvOrReference, TOKENS } from '../addresses.js';
import { createChainClientFromEnv } from '../clients/chain.js';
import { agreementAddress } from './celeste.js';
import { governancePreview, type ToolDefinition } from '../tool-types.js';

export const agreementRetrieveTool: ToolDefinition<Input,TxPreview> = {
  name:'onehive_agreement_retrieveTx',
  description:'Preview retrieval of an unlocked staking balance. Example: {"from":"0x1111111111111111111111111111111111111111","amountHny":"1","chainId":31337}.',
  inputSchema:{type:'object',required:['from','amountHny'],additionalProperties:false,properties:{from:{type:'string',pattern:addressPattern},amountHny:{type:'string'},chainId:{enum:[100,10200,31337]}}},
  ...governancePreview(async (input, addresses) => {
    const chainId = input.chainId ?? 100;
    try {
      const token = addresses?.honey ?? addressFromEnvOrReference(chainId === 31337 ? 'HONEY_WEB_HONEY_TOKEN' : 'ONEHIVE_HNY', 'tokens', 'HNY', TOKENS.HNY);
      return await buildAgreementRetrievePreview(input, createChainClientFromEnv(chainId), { agreement: addresses?.agreement ?? agreementAddress(), token });
    } catch (error) {
      return fail('retrieve_preview_failed', error instanceof Error ? error.message : 'Retrieval preview failed.', undefined, false);
    }
  })
};
