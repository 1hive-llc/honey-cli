import { preflightSubmitPreview as checkSubmit } from '@1hive/honey-sdk/onehive/tools/tx-preflight';
import { checkCliPreview } from '../shared-policy.js';
import type { ChainClient } from '../clients/chain.js';

export * from '@1hive/honey-sdk/onehive/tools/tx-preflight';

type PreflightInput = Omit<Parameters<typeof checkSubmit>[0], 'check'> & {
  check?: Parameters<typeof checkSubmit>[0]['check'];
  client?: ChainClient;
  manifestPath?: string;
};

export function preflightSubmitPreview({ check, tx, signerMode, manifestPath }: PreflightInput) {
  return checkSubmit({
    tx, ...(signerMode === undefined ? {} : { signerMode }),
    check: check ?? (async candidate => {
      const path = manifestPath ?? process.env.HONEY_SIGNER_MANIFEST;
      if (!path) throw new Error('A validated manifest is required for signing.');
      return checkCliPreview(candidate, path);
    })
  });
}
