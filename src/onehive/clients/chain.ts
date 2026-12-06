import { createPublicClient, createWalletClient, defineChain, type Transport } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { gnosis } from 'viem/chains';
import { createViemChainClient as createReadClient, type ChainClient as ReadClient } from '@1hive/honey-sdk/onehive/clients/chain';
import { rpcTransport } from '@1hive/honey-sdk/onehive/clients/rpc-url';
import type { ChainId, HexAddress, HexData, TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import { rpcUrlFromEnv } from './rpc-url.js';

export { rpcUrlFromEnv } from './rpc-url.js';
export { hasCode, type ContractReadRequest, type ContractSimulationRequest } from '@1hive/honey-sdk/onehive/clients/chain';

export type ChainClient = ReadClient & {
  getPendingNonce?(address: HexAddress): Promise<number>;
  sendTransaction?(tx: TxPreview, privateKey: HexData): Promise<HexData>;
};

const chiadoChain = defineChain({
  id: 10200,
  name: 'Chiado Testnet',
  nativeCurrency: { decimals: 18, name: 'xDAI', symbol: 'xDAI' },
  rpcUrls: { default: { http: ['https://rpc.chiadochain.net'] } }
});

const localForkChain = defineChain({
  id: 31337,
  name: 'Local Gnosis Fork',
  nativeCurrency: { decimals: 18, name: 'xDAI', symbol: 'xDAI' },
  rpcUrls: { default: { http: ['http://127.0.0.1:8545'] } }
});

function chainConfig(chainId: ChainId) {
  if (chainId === 100) return gnosis;
  if (chainId === 10200) return chiadoChain;
  return localForkChain;
}

function toViemValue(value?: string): bigint | undefined {
  if (value === undefined || value === '') return undefined;
  return BigInt(value);
}

function gasWithBuffer(gasEstimate?: string): bigint | undefined {
  if (!gasEstimate) return undefined;
  const gas = BigInt(gasEstimate);
  return gas > 0n ? gas * 150n / 100n + 10_000n : undefined;
}

export type CreateViemChainClientOptions = {
  chainId: ChainId;
  rpcUrl?: string;
  transport?: Transport;
};

export function createViemChainClient(options: CreateViemChainClientOptions): ChainClient {
  const rpcUrl = options.rpcUrl ?? rpcUrlFromEnv(options.chainId);
  const transport = options.transport ?? rpcTransport(options.chainId, rpcUrl);
  const publicClient = createPublicClient({ transport });
  return {
    ...createReadClient({ chainId: options.chainId, rpcUrl, transport }),
    getPendingNonce: address => publicClient.getTransactionCount({ address, blockTag: 'pending' }),
    async sendTransaction(tx, privateKey) {
      const account = privateKeyToAccount(privateKey);
      const wallet = createWalletClient({ account, chain: chainConfig(options.chainId), transport });
      return wallet.sendTransaction({
        account, to: tx.to, data: tx.data, value: toViemValue(tx.value) ?? 0n,
        gas: gasWithBuffer(tx.simulation.gasEstimate)
      });
    }
  };
}

export function createChainClientFromEnv(chainId: ChainId): ChainClient {
  return createViemChainClient({ chainId });
}
