import { readFile } from 'node:fs/promises';
import { createPublicClient, getAddress, http, decodeFunctionData, type Hex } from 'viem';
import { bindLocalForkDeployment } from '@1hive/honey-sdk/deployments';
import { forkReader, parseManifest, validateFork } from '@1hive/honey-sdk/manifest';
import { testDaoReader, verifyTestDaoManifest, parseTestDaoManifest } from '@1hive/honey-sdk/test-dao-manifest';
import { checkMinedPreview, checkPreview } from '@1hive/honey-sdk/onehive/shared-policy';
import { validateRpcUrl } from '@1hive/honey-sdk/onehive/clients/rpc-url';
import { checkTransaction, type CheckedTransaction } from '@1hive/honey-sdk/check-transaction';
import { checkReader } from '@1hive/honey-sdk/check-reader';
import { approveAndCallAbi } from './wallet-check.js';
import type { TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import { rpcUrlFromEnv } from './clients/rpc-url.js';

function publicClient(url: string) {
  return createPublicClient({ transport: http(url, { retryCount: 0, fetchOptions: { redirect: 'error' } }) });
}

async function readDeploymentManifest(path: string, requestedChainId?: number) {
  const input: unknown = JSON.parse(await readFile(path, 'utf8'));
  const chainId = requestedChainId ?? (input && typeof input === 'object' && 'chainId' in input ? input.chainId : undefined);
  if (chainId === 100) return parseTestDaoManifest(input);
  if (chainId !== 31337) throw new Error('Signing requires a reviewed deployment.');
  const manifest = parseManifest(input);
  if (manifest.kind !== 'local-fork') throw new Error('Signing requires a local-fork manifest.');
  return manifest;
}

export async function readPreviewDeployment(path: string, chainId?: number) {
  const manifest = await readDeploymentManifest(path, chainId);
  if (manifest.kind === 'test-dao') {
    const { ConvictionVoting, DecisionVoting, Agreement, Honey } = manifest.contracts;
    if (!ConvictionVoting || !DecisionVoting || !Agreement || !Honey) {
      throw new Error('The deployment manifest must include Conviction Voting, Decision Voting, Agreement and HNY addresses.');
    }
    return {
      label: manifest.kind,
      chainId: manifest.chainId,
      conviction: getAddress(ConvictionVoting.address),
      decision: getAddress(DecisionVoting.address),
      agreement: getAddress(Agreement.address),
      honey: getAddress(Honey.address)
    };
  }
  if (manifest.chainId !== 31337) throw new Error('A local-fork manifest must specify chain 31337.');
  const c = manifest.contracts;
  return {
    chainId: manifest.chainId,
    label: 'local-fork' as const,
    conviction: getAddress(c.ConvictionVoting),
    decision: getAddress(c.DecisionVoting),
    agreement: getAddress(c.Agreement),
    honey: getAddress(c.DemoHoney)
  };
}

export async function loadDeploymentBinding(path: string, chainId: number) {
  const manifest = await readDeploymentManifest(path, chainId);
  if (manifest.kind === 'test-dao') {
    if (!process.env.GNOSIS_RPC_URL) throw new Error('GNOSIS_RPC_URL is required for the configured deployment.');
    const url = validateRpcUrl(process.env.GNOSIS_RPC_URL);
    if (url.protocol !== 'https:') validateRpcUrl(url.href, true);
    const client = publicClient(url.href);
    return { client, deployment: await verifyTestDaoManifest(manifest, testDaoReader(client)) };
  }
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
  const binding = await loadDeploymentBinding(path, tx.chainId);
  if (tx.decoded.method !== 'approveAndCall') return checkPreview(tx, binding);
  // The pinned SDK checks this intent but its CLI decoder does not yet recognize approveAndCall.
  const { client, deployment } = binding;
  if (!tx.from || tx.chainId !== deployment.chainId) throw new Error('Preview sender or chain does not match the deployment.');
  const { args } = decodeFunctionData({ abi: approveAndCallAbi, data: tx.data });
  const checked = await checkTransaction({
    intent: { kind: 'agreement.approveAndStake', amount: String(args[1]) },
    fundingIntent: tx.fundingIntent, from: getAddress(tx.from), deployment, gasCap: 3_000_000n,
    reader: checkReader(client, deployment)
  });
  if (checked.to.toLowerCase() !== tx.to.toLowerCase() || checked.data.toLowerCase() !== tx.data.toLowerCase() || checked.value !== tx.value)
    throw new Error('Preview target, calldata or value does not match the intent.');
  return { ...checked, presentation: '' };
}

export async function checkCliReceipt(hash: `0x${string}`, checked: CheckedTransaction, path: string) {
  const bound = await loadDeploymentBinding(path, checked.deployment === 'test-dao' ? 100 : 31337);
  const receipt = await bound.client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  return checkMinedPreview(receipt, checked, bound);
}
