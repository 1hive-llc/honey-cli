import { isReferenceHexAddress, referenceAddress } from '@1hive/honey-sdk/addresses';
import type { HexAddress } from '@1hive/honey-sdk/onehive/schemas';

export * from '@1hive/honey-sdk/addresses';

export function addressFromEnv(name: string): HexAddress | undefined;
export function addressFromEnv(name: string, fallback: HexAddress): HexAddress;
export function addressFromEnv(name: string, fallback?: HexAddress): HexAddress | undefined {
  const value = process.env[name];
  return isReferenceHexAddress(value) ? value : fallback;
}

export function addressFromEnvOrReference(name: string, section: Parameters<typeof referenceAddress>[0], key: string, fallback: HexAddress): HexAddress {
  return addressFromEnv(name) ?? referenceAddress(section, key, fallback);
}

export function withConfiguredSender<T extends { from?: HexAddress }>(input: T): T {
  const from = input.from ?? addressFromEnv('AGENT_WALLET_ADDRESS');
  return from ? { ...input, from } : input;
}
