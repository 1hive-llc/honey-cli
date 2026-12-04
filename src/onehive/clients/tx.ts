import { buildTxPreview as buildPreview, type BuildTxPreviewInput } from '@1hive/honey-sdk/onehive/clients/tx';
import type { TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import { generateConfirmationPhrase } from '../policy.js';

export type { BuildTxPreviewInput };

export function withConfirmationPhrase<T extends TxPreview>(tx: T) {
  return { ...tx, policy: { ...tx.policy, confirmationPhrase: generateConfirmationPhrase(tx) } };
}

export function buildTxPreview(input: BuildTxPreviewInput) {
  return withConfirmationPhrase(buildPreview(input));
}
