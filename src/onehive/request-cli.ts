import { decodeRequest, encodeRequest, EXAMPLE_ACCOUNT, expiryShape, requestUrl, validateRequest, type HoneyRequest } from './request-links.js';
import { checkRequest, proposalSteps } from './request-chain.js';

const defaultAppUrl = 'https://preview.1hive.org';
const commonFlags = ['from', 'chain', 'expires', 'appUrl', 'json'];
const actionFlags = {
  'proposal.create': ['title', 'link', 'amount'],
  'conviction.support': ['proposal', 'amount'],
  'conviction.withdraw': ['proposal', 'amount'],
  'decision.vote': ['vote', 'supports']
};
export const requestHelp = `Usage: honey request link <action> --from ACCOUNT [params] [--chain ID] [--expires SECONDS|ISO] [--app-url URL] [--json]
       honey request check <link-or-payload> [--json]

Actions:
  proposal.create       --title TITLE --link URL --amount AMOUNT
  conviction.support    --proposal ID --amount AMOUNT
  conviction.withdraw   --proposal ID --amount AMOUNT
  decision.vote         --vote ID --supports yes|no

Example: honey request link decision.vote --from ${EXAMPLE_ACCOUNT} --vote 3 --supports yes`;

type Flags = Record<string, string | boolean | string[]>;

function checkFlags(flags: Flags, allowed: string[]): void {
  if (Object.keys(flags).some(name => !allowed.includes(name)) ||
      (flags.json !== undefined && flags.json !== true) ||
      Object.entries(flags).some(([name, value]) => name !== 'json' && typeof value !== 'string')) {
    throw new Error(`Invalid request flags. Use each flag once and provide its value, except for --json.\n${requestHelp}`);
  }
}

function seconds(input: string): number {
  if (/^\d+$/.test(input) && !/\s/.test(input)) return Number(input);
  const iso = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(input);
  if (iso && !/\s/.test(input)) {
    const date = new Date(`${iso[1]}T00:00:00Z`);
    const time = Date.parse(input);
    if (Number.isFinite(time) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso[1]) {
      return Math.floor(time / 1000);
    }
  }
  throw new Error(`Invalid expiry. ${expiryShape}`);
}

function linkRequest(action: string, flags: Flags): HoneyRequest {
  const { json: _json, ...values } = flags;
  const { from, chain, expires, title, link, amount, proposal, vote, supports } = values as Record<string, string | undefined>;
  const chainId = chain === undefined ? 100 : /^\d+$/.test(chain) && !/\s/.test(chain) ? Number(chain) : NaN;
  let params: unknown;
  switch (action) {
    case 'proposal.create': params = { title, link, amount, stable: false }; break;
    case 'conviction.support':
    case 'conviction.withdraw': params = { proposalId: proposal, amount }; break;
    case 'decision.vote':
      if (supports !== 'yes' && supports !== 'no') throw new Error('Invalid vote choice. Use --supports yes or --supports no, for example --supports yes.');
      params = { voteId: vote, supports: supports === 'yes' }; break;
  }
  return validateRequest({ v: 1, chainId, account: from, ...(expires === undefined ? {} : { expires: seconds(expires) }), action, params });
}

function description(request: HoneyRequest): string {
  const { action, params } = request;
  switch (action) {
    case 'proposal.create': {
      const title = params.title.trim().replace(/\s+/g, ' ');
      return /[1-9]/.test(params.amount)
        ? `Create a funding proposal '${title}' for ${params.amount} tokens`
        : `Create a signaling proposal '${title}'`;
    }
    case 'conviction.support': return `Support proposal ${params.proposalId} with ${params.amount} tokens`;
    case 'conviction.withdraw': return `Withdraw ${params.amount} ${/^1(?:\.0+)?$/.test(params.amount) ? 'token' : 'tokens'} from proposal ${params.proposalId}`;
    case 'decision.vote': return `Vote ${params.supports ? 'yes' : 'no'} on Decision vote ${params.voteId}`;
  }
}

export async function runRequestCli(positional: string[], flags: Flags): Promise<string> {
  const [command, subject, ...extra] = positional;
  if (flags.help === true) return requestHelp;
  if (!subject || extra.length || (command !== 'check' && command !== 'link')) {
    throw new Error(`Invalid request command.\n${requestHelp}`);
  }
  if (command === 'check') {
    checkFlags(flags, ['json']);
    const result = await checkRequest(decodeRequest(subject));
    return flags.json ? JSON.stringify(result) : `${result.done ? 'Done' : 'Not done'}. ${result.detail}${result.txHash ? `\nTransaction ${result.txHash}` : ''}`;
  }

  const allowed = Object.hasOwn(actionFlags, subject) ? actionFlags[subject as keyof typeof actionFlags] : undefined;
  if (!allowed) throw new Error(`Unsupported request action.\n${requestHelp}`);
  checkFlags(flags, [...commonFlags, ...allowed]);
  const request = linkRequest(subject, flags);
  const payload = encodeRequest(request);
  const app = requestUrl(flags.appUrl ?? process.env.HONEY_APP_URL ?? defaultAppUrl, true);
  const link = `${app.href.replace(/\/+$/, '')}/#/request/${payload}`;
  const network = request.chainId === 100 ? 'Gnosis' : request.chainId === 10200 ? 'Chiado' : request.chainId === 31337 ? 'Local Gnosis Fork' : `chain ${request.chainId}`;
  const summary = description(request);
  const chatSummary = `${summary} from account ending ${request.account.slice(-4)} on ${network}. Open the link, check the details, and approve each step in your wallet.`;
  const steps = request.action === 'proposal.create' ? await proposalSteps(request) : [summary];
  if (flags.json) return JSON.stringify({ link, payload, chatSummary, steps });
  const plan = request.action === 'proposal.create' ? steps.map((step, index) => `${index + 1}. ${step}`) : [];
  return [chatSummary, ...plan, link].join('\n');
}
