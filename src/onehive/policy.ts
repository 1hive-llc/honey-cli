import { shortAddress } from '@1hive/honey-sdk/onehive/policy';
import type { TxPreview } from '@1hive/honey-sdk/onehive/schemas';

export * from '@1hive/honey-sdk/onehive/policy';

export function generateConfirmationPhrase(tx: Pick<TxPreview, 'decoded' | 'to' | 'value'>): string {
  return `SUBMIT ${tx.decoded.method} ON GNOSIS TO ${tx.decoded.contractName} ${shortAddress(tx.to)} VALUE ${tx.value}`;
}
