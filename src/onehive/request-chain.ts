import { createPublicClient, formatUnits, getAbiItem, parseUnits, type Address, type Hash } from 'viem';
import { convictionVotingAbi } from '@1hive/honey-sdk/abis/convictionVoting';
import { disputableVotingAbi } from '@1hive/honey-sdk/abis/disputableVoting';
import { erc20Abi } from '@1hive/honey-sdk/abis/erc20';
import { rpcTransport } from '@1hive/honey-sdk/onehive/clients/rpc-url';
import { addressFromEnv } from './addresses.js';
import { rpcUrlFromEnv } from './clients/rpc-url.js';
import { readPreviewDeployment } from './shared-policy.js';
import { collateralStepLabels, readAgreementCollateral } from './tools/agreement-collateral.js';
import type { HoneyRequest } from './request-links.js';

type CheckResult = { done: boolean; detail: string; txHash?: Hash };
const proposalAdded = getAbiItem({ abi: convictionVotingAbi, name: 'ProposalAdded' });
const stakeWithdrawn = getAbiItem({ abi: convictionVotingAbi, name: 'StakeWithdrawn' });

function supportedChain(chainId: number) {
  if (chainId !== 100 && chainId !== 10200 && chainId !== 31337) {
    throw new Error(`Chain reads are unavailable for chain ${chainId}. Use a configured deployment on chain 100, 10200, or 31337.`);
  }
  return chainId;
}

async function selectedManifest(chainId: number) {
  const path = process.env.HONEY_SIGNER_MANIFEST;
  if (!path) return undefined;
  try {
    const addresses = await readPreviewDeployment(path, chainId);
    return { path, label: addresses.label, addresses };
  } catch {
    throw new Error(`Could not read a deployment manifest for chain ${chainId}. Set HONEY_SIGNER_MANIFEST to the manifest for the Honey app's DAO.`);
  }
}

function missingDeployment(...addressVariables: string[]): never {
  throw new Error(`Configure the Honey app's DAO with HONEY_SIGNER_MANIFEST or ${addressVariables.join(' and ')} before reading chain state.`);
}

// Shown when the CLI cannot read the account's Agreement state. The link still
// works: the app reads the same state and lists the steps before any signature.
export const unreadProposalSteps = ['The Honey app lists the approval steps for this account', 'Create the proposal'];

export async function proposalSteps(request: HoneyRequest): Promise<string[]> {
  const chainId = request.chainId;
  if (chainId !== 100 && chainId !== 10200 && chainId !== 31337) return unreadProposalSteps;
  const manifest = await selectedManifest(chainId).catch(() => undefined);
  if (!manifest && (!addressFromEnv('ONEHIVE_CONVICTION_VOTING') || !addressFromEnv('ONEHIVE_AGREEMENT'))) {
    return unreadProposalSteps;
  }
  const result = await readAgreementCollateral({
    app: 'conviction', chainId, from: request.account, prepare: false, includeAgreement: true
  }, manifest).catch(() => undefined);
  if (!result?.ok || !result.data) return unreadProposalSteps;
  const { balanceShortfall, needsSigning, steps, symbol } = result.data;
  if (balanceShortfall !== '0') {
    throw new Error(`The signer needs ${balanceShortfall} more ${symbol} for Agreement collateral. Fund the signer account and retry.`);
  }
  return [
    ...(needsSigning ? ['Sign the current Agreement'] : []),
    ...steps.map(({ kind, amount }) => `${collateralStepLabels[kind]} (${amount} ${symbol})`),
    'Create the proposal'
  ];
}

// Some RPC providers limit log-query ranges or result counts. Try the complete
// range first, then split those refusals, searching the newest half first.
async function findEvent<T>(from: bigint, to: bigint, query: (from: bigint, to: bigint) => Promise<T | undefined>): Promise<T | undefined> {
  if (from > to) return undefined;
  try {
    return await query(from, to);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (from === to || !/block range|range.*(?:limit|too (?:large|wide))|too many (?:logs|results)|response (?:size|too large)|query returned more than/i.test(message)) throw error;
    const middle = (from + to) / 2n;
    return await findEvent(middle + 1n, to, query) ?? await findEvent(from, middle, query);
  }
}

function sameAddress(address: Address, other: Address) {
  return address.toLowerCase() === other.toLowerCase();
}

export async function checkRequest(request: HoneyRequest): Promise<CheckResult> {
  const chainId = supportedChain(request.chainId);
  const manifest = await selectedManifest(chainId);
  const { account, action, params } = request;
  const address = action === 'decision.vote'
    ? manifest?.addresses.decision ?? addressFromEnv('ONEHIVE_DISPUTABLE_VOTING') ?? missingDeployment('ONEHIVE_DISPUTABLE_VOTING')
    : manifest?.addresses.conviction ?? addressFromEnv('ONEHIVE_CONVICTION_VOTING') ?? missingDeployment('ONEHIVE_CONVICTION_VOTING');
  const client = createPublicClient({ transport: rpcTransport(chainId, rpcUrlFromEnv(chainId)) });
  if (await client.getChainId().catch(() => undefined) !== chainId) {
    throw new Error(`Could not verify RPC chain ${chainId}. Configure the RPC endpoint for the Honey app's chain.`);
  }

  try {
    if (action === 'decision.vote') {
      const [state, caster] = await client.readContract({
        address, abi: disputableVotingAbi, functionName: 'getCastVote', args: [BigInt(params.voteId), account]
      });
      const choice = params.supports ? 'yes' : 'no';
      const done = state === (params.supports ? 1 : 2) && sameAddress(caster, account);
      return { done, detail: done ? `The account voted ${choice} on Decision vote ${params.voteId}.` : `The account has no matching ${choice} vote on Decision vote ${params.voteId}.` };
    }

    const blockNumber = await client.getBlockNumber();
    if (action === 'proposal.create') {
      const first = await client.readContract({ address, abi: convictionVotingAbi, functionName: 'getInitializationBlock', blockNumber });
      const match = await findEvent(first, blockNumber, async (fromBlock, toBlock) => {
        const logs = await client.getLogs({ address, event: proposalAdded, args: { entity: account }, fromBlock, toBlock, strict: true });
        return logs.reverse().find(log => sameAddress(log.args.entity, account) && log.args.title === params.title);
      });
      return match
        ? { done: true, detail: `The account created proposal ${match.args.id} titled "${params.title}".`, txHash: match.transactionHash }
        : { done: false, detail: 'No proposal from this account matches the requested title.' };
    }

    const proposalId = BigInt(params.proposalId);
    const stakeToken = await client.readContract({ address, abi: convictionVotingAbi, functionName: 'stakeToken', blockNumber });
    const decimals = await client.readContract({ address: stakeToken, abi: erc20Abi, functionName: 'decimals', blockNumber });
    // parseUnits rounds values beyond the token's precision. Compare the exact
    // decimal instead, using an integer scale shared by stake and request.
    const scale = Math.max(decimals, params.amount.split('.')[1]?.length ?? 0);
    const multiplier = 10n ** BigInt(scale - decimals);
    const amount = parseUnits(params.amount, scale);
    if (action === 'conviction.support') {
      const stake = await client.readContract({ address, abi: convictionVotingAbi, functionName: 'getProposalVoterStake', args: [proposalId, account], blockNumber });
      return {
        done: stake * multiplier >= amount,
        detail: `The account supports proposal ${params.proposalId} with ${formatUnits(stake, decimals)} tokens. The request asks for at least ${params.amount} tokens.`
      };
    }

    const first = await client.readContract({ address, abi: convictionVotingAbi, functionName: 'getInitializationBlock', blockNumber });
    const match = await findEvent(first, blockNumber, async (fromBlock, toBlock) => {
      const logs = await client.getLogs({ address, event: stakeWithdrawn, args: { id: proposalId }, fromBlock, toBlock, strict: true });
      return logs.reverse().find(log => log.args.id === proposalId && sameAddress(log.args.entity, account) && log.args.amount * multiplier >= amount);
    });
    if (!match) return { done: false, detail: `No matching withdrawal from proposal ${params.proposalId} meets the requested amount of ${params.amount}.` };
    const withdrawn = formatUnits(match.args.amount, decimals);
    return {
      done: true, detail: `The account withdrew ${withdrawn} ${withdrawn === '1' ? 'token' : 'tokens'} from proposal ${params.proposalId}.`,
      txHash: match.transactionHash
    };
  } catch {
    throw new Error('Could not check the request on-chain. Verify the app deployment and RPC access to current state and event history.');
  }
}
