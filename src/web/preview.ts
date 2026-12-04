import { QueryFailure } from '@1hive/honey-sdk/web/profile';
import { queryChallenge as challenge, type ChallengeQuote, type ChallengePreview } from '@1hive/honey-sdk/web/challenge';
import { previewDecisionVote as decision, type DecisionVotePreviewInput } from '@1hive/honey-sdk/web/decision-preview';
import { queryEscalation as escalation, type EscalationQuote, type EscalationPreview } from '@1hive/honey-sdk/web/escalation';
import { queryPartyEvidence as evidence, type PartyEvidenceQuote, type PartyEvidencePreview } from '@1hive/honey-sdk/web/party-evidence';
import { queryStake as stake, type StakeDeps, type StakePreview, type StakeRead } from '@1hive/honey-sdk/web/stake';
import { queryStakeAllowance as allowance, type StakeAllowancePreview } from '@1hive/honey-sdk/web/stake-allowance';

export class StalePreview extends Error {
  constructor(readonly code: 'challenge-stale' | 'escalation-stale' | 'evidence-stale' | 'stake-stale') { super(code); }
}

type Profile = Parameters<typeof stake>[0];

// Require the block the browser reviewed before any contract read or simulation.
function reviewedBlock(rpc: StakeDeps, input: object, code: 'challenge-stale' | 'escalation-stale' | 'evidence-stale' | 'stake-stale'): StakeDeps {
  if (!('blockHash' in input)) return rpc;
  return {
    ...rpc,
    async block() {
      const block = await rpc.block();
      if (block.hash && (typeof input.blockHash !== 'string' || block.hash.toLowerCase() !== input.blockHash.toLowerCase())) throw new StalePreview(code);
      return block;
    }
  };
}

export async function queryChallenge(profile: Profile, input: ChallengeQuote | ChallengePreview, rpc: StakeDeps) {
  const result = await challenge(profile, input, reviewedBlock(rpc, input, 'challenge-stale'));
  const { token, block, ...quote } = result;
  if ('settlementOfferRaw' in quote) {
    const { tx, ...display } = quote;
    return display;
  }
  return quote;
}

export async function queryEscalation(profile: Profile, input: EscalationQuote | EscalationPreview, rpc: StakeDeps) {
  const result = await escalation(profile, input, reviewedBlock(rpc, input, 'escalation-stale'));
  const { block, approvalReady, ...quote } = result;
  if ('tx' in quote) {
    const { tx, ...display } = quote;
    return display;
  }
  return quote;
}

export async function queryPartyEvidence(profile: Profile, input: PartyEvidenceQuote | PartyEvidencePreview, rpc: StakeDeps) {
  const result = await evidence(profile, input, reviewedBlock(rpc, input, 'evidence-stale'));
  if ('tx' in result) {
    const { tx, disputeId, ...display } = result;
    return display;
  }
  return result;
}

export async function previewDecisionVote(profile: Profile, input: DecisionVotePreviewInput, client: Parameters<typeof decision>[2]) {
  try {
    const { tx, ...display } = await decision(profile, input, client);
    return display;
  } catch (error) {
    if (error instanceof QueryFailure && error.code === 'decision-cannot-vote') throw new QueryFailure('decision-not-ready');
    throw error;
  }
}

export async function queryStake(profile: Profile, input: StakeRead | StakePreview, rpc: StakeDeps) {
  const result = await stake(profile, input, reviewedBlock(rpc, input, 'stake-stale'));
  if ('tx' in result) {
    const { tx, ...display } = result;
    return display;
  }
  return result;
}

export async function queryStakeAllowance(profile: Profile, input: StakeAllowancePreview, rpc: StakeDeps) {
  const { tx, ...display } = await allowance(profile, input, reviewedBlock(rpc, input, 'stake-stale'));
  return display;
}
