import { formatUnits, getAddress, isAddress, parseAbi, stringToHex, zeroAddress, type Address } from 'viem';
import { agreementAbi } from '@1hive/honey-sdk/abis/agreement';
import { erc20Abi } from '@1hive/honey-sdk/abis/erc20';
import { agreementCollateralPlan } from '@1hive/honey-sdk/agreement-collateral-plan';
import { checkReader } from '@1hive/honey-sdk/check-reader';
import { buildIntent, type Intent } from '@1hive/honey-sdk/intents';
import { fail, ok, type ChainId, type TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import { createChainClientFromEnv } from '../clients/chain.js';
import { buildTxPreview } from '../clients/tx.js';
import { loadDeploymentBinding, checkCliPreview } from '../shared-policy.js';
import type { GovernancePreviewAddresses } from '../tool-types.js';
import { withWalletCheck } from '../wallet-check.js';
import { agreementAddress } from './celeste.js';
import { decisionVotingAddress } from './decision.js';
import { convictionVotingAddress } from './governance.js';

const stakingAbi = parseAbi([
  'function getDisputableInfo(address) view returns (bool,uint256)',
  'function stakingFactory() view returns (address)',
  'function getInstance(address) view returns (address)',
  'function token() view returns (address)',
  'function unlockedBalanceOf(address) view returns (uint256)',
  'function getBalancesOf(address) view returns (uint256,uint256)',
  'function getLock(address,address) view returns (uint256,uint256)'
]);

export const collateralStepLabels = {
  'token.approve': 'Approve collateral for the staking pool',
  'agreement.approveAndStake': 'Approve and stake collateral',
  'agreement.stakeCollateral': 'Stake collateral',
  'agreement.allowCollateralManager': 'Allow the Agreement to lock collateral',
  'agreement.increaseCollateralAllowance': 'Increase the Agreement lock allowance'
};

type Step = Intent & { kind: keyof typeof collateralStepLabels; amount: string };
type Input = { chainId: ChainId; from: Address; app: 'conviction' | 'decision'; prepare: boolean; includeAgreement?: boolean };

function plannedSteps(plan: ReturnType<typeof agreementCollateralPlan>, combined: boolean): Step[] {
  const steps: Step[] = [];
  if (plan.clearApproval) steps.push({ kind: 'token.approve', funding: 'agreement.staking', amount: '0' });
  if (plan.approve && !combined) steps.push({ kind: 'token.approve', funding: 'agreement.staking', amount: String(plan.approve) });
  if (plan.stake) steps.push({ kind: combined ? 'agreement.approveAndStake' : 'agreement.stakeCollateral', amount: String(plan.stake) });
  if (plan.manager) steps.push({ kind: plan.managerAction === 'allowManager' ? 'agreement.allowCollateralManager' : 'agreement.increaseCollateralAllowance', amount: String(plan.manager) });
  return steps;
}

export async function readAgreementCollateral(input: Input, manifest?: { path: string; label: NonNullable<TxPreview['deployment']>; addresses: GovernancePreviewAddresses }) {
  try {
    const { chainId, app, prepare } = input;
    if (!isAddress(input.from) || input.from.toLowerCase() === zeroAddress) throw new Error('A valid --from account is required.');
    const from = getAddress(input.from);
    const agreement = manifest?.addresses.agreement ?? agreementAddress();
    const disputable = app === 'decision'
      ? manifest?.addresses.decision ?? decisionVotingAddress()
      : manifest?.addresses.conviction ?? convictionVotingAddress();
    const client = createChainClientFromEnv(chainId);
    if (await client.getChainId() !== chainId) throw new Error(`RPC endpoint does not match chain ${chainId}.`);
    const blockNumber = await client.getBlockNumber?.();
    if (blockNumber === undefined) throw new Error('Agreement collateral requires a chain block.');
    const read = <T>(address: Address, abi: readonly unknown[], functionName: string, args?: unknown[]) =>
      client.readContract<T>({ address, abi, functionName, ...(args ? { args } : {}), blockNumber });
    const [info, factory] = await Promise.all([
      read<[boolean, bigint]>(agreement, stakingAbi, 'getDisputableInfo', [disputable]),
      read<Address>(agreement, stakingAbi, 'stakingFactory')
    ]);
    if (!info[0]) throw new Error('The selected Disputes app is inactive in the Agreement.');
    const [token, , required] = await read<[Address, bigint, bigint, bigint]>(agreement, agreementAbi, 'getCollateralRequirement', [disputable, info[1]]);
    const staking = getAddress(await read<Address>(factory, stakingAbi, 'getInstance', [token]));
    if (staking === zeroAddress) throw new Error('The Agreement staking pool does not exist for this collateral token.');
    const [unlocked, [staked, totalLocked], [locked, managerAllowance], balance, tokenAllowance, decimals, symbol, poolToken] = await Promise.all([
      read<bigint>(staking, stakingAbi, 'unlockedBalanceOf', [from]),
      read<[bigint, bigint]>(staking, stakingAbi, 'getBalancesOf', [from]),
      read<[bigint, bigint]>(staking, stakingAbi, 'getLock', [from, agreement]),
      read<bigint>(token, erc20Abi, 'balanceOf', [from]),
      read<bigint>(token, erc20Abi, 'allowance', [from, staking]),
      read<number>(token, erc20Abi, 'decimals'),
      read<string>(token, erc20Abi, 'symbol'),
      read<Address>(staking, stakingAbi, 'token')
    ]);
    if (poolToken.toLowerCase() !== token.toLowerCase()) throw new Error('The Agreement staking pool token does not match the collateral requirement.');
    if (staked !== unlocked + totalLocked || locked > totalLocked) throw new Error('Inconsistent Agreement staking pool balances.');
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255 || !/^[A-Za-z0-9._-]{1,16}$/.test(symbol))
      throw new Error('Collateral token metadata is invalid.');
    const plan = agreementCollateralPlan({ required, unlocked, locked, managerAllowance, tokenAllowance });
    const units = (amount: bigint | string) => formatUnits(BigInt(amount), decimals);
    const quantity = (amount: bigint | string) => `${units(amount)} ${symbol}`;
    const missing = balance < plan.stake ? plan.stake - balance : 0n;
    let steps = missing ? [] : plannedSteps(plan, chainId === 100 && plan.approve > 0n);
    // The SDK requires a funded action to verify the collateral sequence. This
    // no-op-script Decision or signaling proposal is used only in simulation.
    const fundingIntent: Intent = app === 'decision'
      ? { kind: 'decision.newVote', executionScript: '0x00000001', context: stringToHex('Agreement collateral check') }
      : { kind: 'conviction.addSignalingProposal', title: 'Agreement collateral check', link: '0x' };
    let needsSigning = input.includeAgreement
      ? (await read<[bigint, boolean]>(agreement, agreementAbi, 'getSigner', [from]))[1]
      : false;
    if (prepare && manifest && steps.length) {
      const { client: publicClient, deployment } = await loadDeploymentBinding(manifest.path, chainId);
      if (deployment.contracts.AgreementStaking?.address.toLowerCase() !== staking.toLowerCase() ||
          deployment.contracts.Honey?.address.toLowerCase() !== token.toLowerCase())
        throw new Error('The Agreement staking pool or collateral token does not match the validated deployment.');
      const reader = checkReader(publicClient, deployment);
      if (!reader.proposalSequence) throw new Error('Agreement collateral sequence verification is unavailable.');
      const sequence = await reader.proposalSequence(fundingIntent, from, blockNumber);
      needsSigning = sequence.steps[0]?.intent.kind === 'agreement.sign';
      steps = sequence.steps.flatMap(({ intent }) => Object.hasOwn(collateralStepLabels, intent.kind) ? [intent as Step] : []);
    }
    const summary = [
      `Agreement collateral for ${app === 'decision' ? 'Decision Voting' : 'Conviction Voting'}`,
      `Required ${quantity(required)}. Staked ${quantity(staked)}. Unlocked ${quantity(unlocked)}. Locked by the Agreement ${quantity(locked)}.`,
      `Stake shortfall ${quantity(plan.stake)}. Agreement lock allowance shortfall ${quantity(plan.manager)}.`,
      ...(missing ? [`Wallet balance is short by ${quantity(missing)}. No previews prepared.`]
        : steps.length ? steps.map((step, index) => `${index + 1}. ${collateralStepLabels[step.kind]} (${quantity(step.amount)}).`)
          : ['No collateral steps needed.']),
      ...(needsSigning ? ['Sign the current Agreement before submitting these previews.'] : [])
    ].join('\n');
    const previews = prepare ? await Promise.all(steps.map(async (step, index) => {
      const built = buildIntent(step, { agreementStake: staking, collateral: agreement });
      const spender = built.contract === 'Honey' ? staking : step.kind === 'agreement.stakeCollateral' ? undefined : agreement;
      const tx = buildTxPreview({
        chainId, from, to: built.contract === 'Honey' ? token : staking, data: built.data,
        contractName: built.contract, method: built.method,
        args: step.kind === 'token.approve' ? { amount: step.amount, spender } : { amountWei: step.amount, manager: spender },
        humanSummary: `${collateralStepLabels[step.kind]} (${quantity(step.amount)}).`
      });
      tx.fundingIntent = fundingIntent;
      if (manifest) {
        tx.deployment = manifest.label;
        tx.policy.checks.push({ name: 'allowlisted-target', status: 'pass', detail: 'Target is allowlisted.' });
      }
      if (!manifest || index !== 0 || needsSigning) {
        tx.policy.checks.push({ name: 'shared-transaction-check', status: 'warn', detail: !manifest
          ? 'A validated manifest is required for signing.' : 'Submit preflight checks this step after its prerequisites are confirmed.' });
      } else {
        const checked = await checkCliPreview(tx, manifest.path);
        tx.simulation = { status: 'success', gasEstimate: checked.simulation.gas, blockNumber: checked.simulation.blockNumber, blockHash: checked.simulation.blockHash };
        tx.policy.checks.push({ name: 'shared-transaction-check', status: 'pass', detail: `Checked ${checked.method} on ${checked.deployment} at block ${checked.simulation.blockNumber}.` });
      }
      return withWalletCheck(tx, { decimals, symbol });
    })) : undefined;
    return ok({
      humanSummary: summary, app, chainId, account: from, agreement, token, symbol, stakingPool: staking,
      required: units(required), staked: units(staked), totalLocked: units(totalLocked), unlocked: units(unlocked), locked: units(locked), managerAllowance: units(managerAllowance),
      walletBalance: units(balance), tokenAllowance: units(tokenAllowance), stakeShortfall: units(plan.stake),
      managerShortfall: units(plan.manager), balanceShortfall: units(missing),
      ...(input.includeAgreement ? { needsSigning } : {}),
      steps: steps.map(step => ({ kind: step.kind, amount: units(step.amount) })), ...(previews ? { previews } : {})
    });
  } catch (error) {
    return fail('collateral_plan_failed', error instanceof Error ? error.message : 'Agreement collateral could not be read.');
  }
}
