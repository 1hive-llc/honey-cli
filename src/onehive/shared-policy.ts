import { readFile } from 'node:fs/promises';
import { createPublicClient, getAddress, http, type Hex } from 'viem';
import { bindLocalForkDeployment } from '@1hive/honey-sdk/deployments';
import { forkReader, parseManifest, validateFork } from '@1hive/honey-sdk/manifest';
import { testDaoReader, verifyTestDaoManifest, parseTestDaoManifest } from '@1hive/honey-sdk/test-dao-manifest';
import { checkMinedPreview, checkPreview } from '@1hive/honey-sdk/onehive/shared-policy';
import { validateRpcUrl } from '@1hive/honey-sdk/onehive/clients/rpc-url';
import type { CheckedTransaction } from '@1hive/honey-sdk/check-transaction';
import type { TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import { rpcUrlFromEnv } from './clients/rpc-url.js';

function publicClient(url: string) {
  return createPublicClient({ transport: http(url, { retryCount: 0, fetchOptions: { redirect: 'error' } }) });
}

export async function loadDeploymentBinding(path: string, chainId: number) {
  const input: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (chainId === 100) {
    const manifest = parseTestDaoManifest(input);
    if (!process.env.GNOSIS_RPC_URL) throw new Error('GNOSIS_RPC_URL is required for the configured deployment.');
    const url = validateRpcUrl(process.env.GNOSIS_RPC_URL);
    if (url.protocol !== 'https:') validateRpcUrl(url.href, true);
    const client = publicClient(url.href);
    return { client, deployment: await verifyTestDaoManifest(manifest, testDaoReader(client)) };
  }
  if (chainId !== 31337) throw new Error('Signing requires a reviewed deployment.');
  const manifest = parseManifest(input);
  if (manifest.kind !== 'local-fork') throw new Error('Signing requires a local-fork manifest.');
  const url = validateRpcUrl(manifest.rpcUrl, true).href;
  if (validateRpcUrl(rpcUrlFromEnv(31337), true).href !== url) throw new Error('Signing RPC does not match the local-fork manifest.');
  const client = publicClient(url);
  await validateFork(manifest, () => forkReader(client));
  const c = manifest.contracts;
  const deployment = await bindLocalForkDeployment({
    contracts: {
      Kernel: getAddress(c.Kernel), DecisionVoting: getAddress(c.DecisionVoting),
      ConvictionVoting: getAddress(c.ConvictionVoting), Agreement: getAddress(c.Agreement),
      DemoHoney: getAddress(c.DemoHoney), DisputeKit: getAddress(c.DisputeKit),
      KlerosCore: getAddress(c.KlerosCore), KlerosAgreementAdapter: getAddress(c.KlerosAgreementAdapter),
      OptimisticIdentityRegistry: getAddress(c.OptimisticIdentityRegistry)
    },
    checkpoint: { blockNumber: BigInt(manifest.seedCheckpoint.blockNumber), blockHash: manifest.seedCheckpoint.blockHash as Hex },
    sourceCheckpoint: { blockNumber: BigInt(manifest.sourceFork.blockNumber), blockHash: manifest.sourceFork.blockHash as Hex }
  }, client);
  return { client, deployment };
}

export async function checkCliPreview(tx: TxPreview, path: string) {
  return checkPreview(tx, await loadDeploymentBinding(path, tx.chainId));
}

export async function checkCliReceipt(hash: `0x${string}`, checked: CheckedTransaction, path: string) {
  const bound = await loadDeploymentBinding(path, checked.deployment === 'test-dao' ? 100 : 31337);
  const receipt = await bound.client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  return checkMinedPreview(receipt, checked, bound);
}
