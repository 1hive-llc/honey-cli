import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stdin as processStdin, stdout as processStdout, stderr as processStderr } from 'node:process';
import type { TxPreview } from '@1hive/honey-sdk/onehive/schemas';
import {
  ONEHIVE,
  addressFromEnv,
  readCurrentAgreementSetting,
  readAgreementCollateral,
  isAllowlistedWriteTarget,
  buildKeystorePolicyPreset,
  withConfirmationPhrase,
  submitTxPreview,
  createEncryptedKeystore,
  defaultKeystorePolicyPath,
  fail,
  getOneHiveTool,
  listKeystores,
  loadKeystorePolicy,
  ok,
  oneHiveTools,
  readPassphraseFromFile,
  walletConnectPair,
  type KeystorePolicyPreset,
  type OneHiveToolResult
} from './onehive/index.js';

import { withWalletCheck, walletCheckLines, type WalletPreview } from './onehive/wallet-check.js';
import { memberCopy } from './member-copy.js';
import { courtHelp, isCourtRoute } from './kleros-court/routes.js';

export type CliIO = {
  stdin?: string;
  stdout?: Pick<NodeJS.WriteStream, 'write'>;
  stderr?: Pick<NodeJS.WriteStream, 'write'>;
};

type ParsedFlags = { positional: string[]; flags: Record<string, string | boolean | string[]> };

type Dispatch = { toolName: string; input: Record<string, unknown> };

class CliUsageError extends Error {}

const CHAIN_FLAG_DEFAULT = 100;

function parseArgs(args: string[]): ParsedFlags {
  const positional: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) continue;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const [rawName, inlineValue] = arg.slice(2).split(/=(.*)/s).filter((part) => part !== undefined);
    if (!rawName) continue;
    const name = rawName.replace(/-([a-z])/g, (_match, char: string) => char.toUpperCase());
    const value = inlineValue !== undefined ? inlineValue : args[i + 1] && !args[i + 1]!.startsWith('--') ? args[++i] : true;
    if (flags[name] !== undefined) {
      const existing = flags[name];
      flags[name] = Array.isArray(existing) ? [...existing, String(value)] : [String(existing), String(value)];
    } else {
      flags[name] = value ?? true;
    }
  }
  return { positional, flags };
}

function flagString(flags: ParsedFlags['flags'], name: string): string | undefined {
  const value = flags[name];
  if (Array.isArray(value)) return value.at(-1);
  return typeof value === 'string' ? value : undefined;
}

function flagNumber(flags: ParsedFlags['flags'], name: string): number | undefined {
  const value = flagString(flags, name);
  return value === undefined ? undefined : Number(value);
}

function flagBool(flags: ParsedFlags['flags'], name: string): boolean {
  return flags[name] === true || flags[name] === 'true';
}

function flagList(flags: ParsedFlags['flags'], name: string): string[] | undefined {
  const value = flags[name];
  if (Array.isArray(value)) return value.flatMap((entry) => entry.split(',').map((item) => item.trim()).filter(Boolean));
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter(Boolean);
  return undefined;
}

function rejectKeeperPasswordFlag(flags: ParsedFlags['flags']): void {
  if (flags.password !== undefined) {
    throw new Error('The --password keeper-secret path has been removed because CLI arguments leak through shell history and process lists. Use an explicit 32-byte --salt value instead.');
  }
}

function rejectKeystoreSecretFlags(flags: ParsedFlags['flags']): void {
  if (flags.passphrase !== undefined || flags.privateKey !== undefined || flags.keystorePassphrase !== undefined) {
    throw new Error('Keystore passphrases/private keys must not be supplied in CLI arguments. Use stdin for private-key import and HONEY_KEYSTORE_PASSPHRASE_FILE or --passphrase-file for the passphrase.');
  }
}

function withCommon(input: Record<string, unknown>, flags: ParsedFlags['flags']): Record<string, unknown> {
  const chain = flagNumber(flags, 'chain') ?? flagNumber(flags, 'chainId');
  const from = flagString(flags, 'from');
  return {
    ...input,
    ...(chain ? { chainId: chain } : {}),
    ...(from ? { from } : {})
  };
}

function requireArg(value: string | undefined, label: string): string {
  if (!value) throw new Error(`${label} is required.`);
  return value;
}

function jsonInputFromCli(jsonArg: string | undefined, io: CliIO): Record<string, unknown> {
  const raw = jsonArg ?? io.stdin;
  if (!raw || !raw.trim()) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Tool input JSON must be an object.');
  return parsed as Record<string, unknown>;
}

function jsonInputFromFileOrStdin(path: string | undefined, io: CliIO): unknown {
  const raw = path ? readFileSync(path, 'utf8') : io.stdin;
  if (!raw || !raw.trim()) throw new Error('JSON input file or stdin is required.');
  return JSON.parse(raw) as unknown;
}

function extractTxPreview(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Transaction preview JSON must be an object.');
  const record = value as Record<string, unknown>;
  if (record.ok === true && record.data && typeof record.data === 'object' && !Array.isArray(record.data)) return record.data as Record<string, unknown>;
  if (record.tx && typeof record.tx === 'object' && !Array.isArray(record.tx)) return record.tx as Record<string, unknown>;
  return record;
}

function signerModeFromFlags(flags: ParsedFlags['flags']): string | undefined {
  if (flagBool(flags, 'walletconnect') || flagBool(flags, 'walletConnect')) return 'walletconnect';
  if (flagBool(flags, 'safe')) return 'safe';
  if (flagBool(flags, 'ledger')) return 'ledger';
  if (flagBool(flags, 'devPrivateKey')) return 'dev-private-key';
  if (flagBool(flags, 'keystore')) return 'keystore';
  if (flagBool(flags, 'externalSigner')) return 'external-signer';
  if (flagBool(flags, 'signerDaemon')) return 'signer-daemon';
  return flagString(flags, 'signerMode');
}

type AreaDispatchContext = { action: string | undefined; subject: string | undefined; flags: ParsedFlags['flags']; io: CliIO };
type AreaDispatcher = (context: AreaDispatchContext) => Dispatch | undefined;

const SIGNER_PID_FILE = '.pi/sessions/honey-signer.pid';

function signerPidPath(flags: ParsedFlags['flags']): string {
  return flagString(flags, 'pidFile') ?? process.env.HONEY_SIGNER_PID_FILE ?? SIGNER_PID_FILE;
}

function pidIsRunning(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function runSignerManager(action: string | undefined, flags: ParsedFlags['flags']): Promise<OneHiveToolResult<unknown>> {
  const pidFile = signerPidPath(flags);
  if (action === 'status' || action === undefined) {
    if (!existsSync(pidFile)) return ok({ running: false, pidFile });
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    return ok({ running: Number.isInteger(pid) && pidIsRunning(pid), pid, pidFile, socket: flagString(flags, 'socket') ?? process.env.HONEY_SIGNER_SOCKET });
  }
  if (action === 'stop') {
    if (!existsSync(pidFile)) return ok({ stopped: false, reason: 'pid_file_missing', pidFile });
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    if (Number.isInteger(pid) && pidIsRunning(pid)) process.kill(pid, 'SIGTERM');
    try { unlinkSync(pidFile); } catch { /* ignore */ }
    return ok({ stopped: true, pid, pidFile });
  }
  if (action === 'start') {
    const existingPid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8').trim()) : undefined;
    if (existingPid && pidIsRunning(existingPid)) return ok({ running: true, pid: existingPid, pidFile }, ['honey-signer is already running.']);
    const keystore = flagString(flags, 'keystore') ?? flagString(flags, 'keystoreAccount') ?? flagString(flags, 'account');
    if (!keystore) throw new Error('signer start requires --keystore LABEL_OR_ADDRESS.');
    const socket = flagString(flags, 'socket') ?? process.env.HONEY_SIGNER_SOCKET ?? '.pi/honey-signer.sock';
    mkdirSync(dirname(pidFile), { recursive: true });
    mkdirSync(dirname(socket), { recursive: true });
    const args = [fileURLToPath(new URL('../bin/honey-signer.mjs', import.meta.url)), 'start', '--keystore', keystore, '--socket', socket];
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', env: { ...process.env, HONEY_SIGNER_SOCKET: socket } });
    child.unref();
    writeFileSync(pidFile, `${child.pid}\n`, { encoding: 'utf8', mode: 0o600 });
    return ok({ started: true, pid: child.pid, pidFile, socket }, ['Started honey-signer in the background. It can only unlock non-interactively when HONEY_KEYSTORE_ALLOW_PASSPHRASE_FILE=1 or another non-agent secret channel is configured.']);
  }
  return fail('unknown_signer_command', `Unknown honey signer command: ${action ?? ''}`, undefined, false);
}


const areaDispatchers: Record<string, AreaDispatcher> = {
  tool: ({ action, subject, io }) => ({ toolName: requireArg(action, 'tool name'), input: jsonInputFromCli(subject, io) }),
  submit: ({ action, flags, io }) => {
    rejectKeystoreSecretFlags(flags);
    const inputJson = jsonInputFromFileOrStdin(action, io);
    const tx = extractTxPreview(inputJson);
    return {
      toolName: 'onehive_tx_submit',
      input: {
        tx,
        confirmationPhrase: flagString(flags, 'confirmationPhrase') ?? flagString(flags, 'confirm') ?? flagString(flags, 'phrase'),
        signerMode: signerModeFromFlags(flags) ?? 'safe',
        safeAddress: flagString(flags, 'safeAddress'),
        walletConnectSessionTopic: flagString(flags, 'walletConnectSessionTopic') ?? flagString(flags, 'walletconnectSessionTopic'),
        walletConnectResendAmbiguous: flagBool(flags, 'walletConnectResendAmbiguous') || flagBool(flags, 'walletconnectResendAmbiguous') || flagBool(flags, 'resendAmbiguous'),
        keystoreAccount: flagString(flags, 'keystoreAccount') ?? flagString(flags, 'keystore') ?? flagString(flags, 'keystoreLabel'),
        externalSignerUrl: flagString(flags, 'externalSignerUrl') ?? flagString(flags, 'signerUrl'),
        externalSignerSocket: flagString(flags, 'externalSignerSocket') ?? flagString(flags, 'signerSocket')
      }
    };
  },
  walletconnect: ({ action, subject, flags }) => {
    if (action === 'sessions' || action === 'list' || action === 'status') return { toolName: 'onehive_walletconnect_sessions', input: {} };
    if (action === 'disconnect') {
      const topic = flagString(flags, 'topic');
      const validFlags = ['topic', 'json', 'preview'];
      if (subject !== undefined || Object.keys(flags).some(name => !validFlags.includes(name)) ||
          (flags.topic !== undefined && (typeof flags.topic !== 'string' || !topic?.trim()))) {
        throw new CliUsageError('Use walletconnect disconnect [--topic TOPIC].');
      }
      return { toolName: 'onehive_walletconnect_disconnect', input: { topic } };
    }
    if (action === 'pair') return { toolName: 'onehive_walletconnect_pair', input: { waitForApproval: flagBool(flags, 'wait') || flagBool(flags, 'waitForApproval') } };
    return undefined;
  }
};
areaDispatchers.walletConnect = areaDispatchers.walletconnect!;
areaDispatchers.wc = areaDispatchers.walletconnect!;

export function buildDispatch(args: string[], io: CliIO = {}): Dispatch {
  const { positional, flags } = parseArgs(args);
  const [group, action, subject] = positional;
  const area = group === 'keepers' ? 'court' : group === 'dispute-system' ? 'kleros' : group;

  if (!area || area === 'help' || flagBool(flags, 'help')) throw new Error(helpText());

  const areaDispatch = areaDispatchers[area]?.({ action, subject, flags, io });
  if (areaDispatch) return areaDispatch;

  if (area === 'token') {
    if (action === 'balance' || action === 'balances') {
      return { toolName: 'onehive_context_resolve', input: { chainId: flagNumber(flags, 'chain') ?? flagNumber(flags, 'chainId') ?? CHAIN_FLAG_DEFAULT, includeBalancesFor: subject ?? flagString(flags, 'address'), verifyCode: flagBool(flags, 'verifyCode') } };
    }
    if (action === 'info' || action === 'status') {
      return { toolName: 'onehive_context_resolve', input: { chainId: flagNumber(flags, 'chain') ?? flagNumber(flags, 'chainId') ?? CHAIN_FLAG_DEFAULT, verifyCode: flagBool(flags, 'verifyCode') } };
    }
    if (action === 'quote') {
      const side = flagBool(flags, 'buy') ? 'buy' : flagBool(flags, 'sell') ? 'sell' : flagString(flags, 'side');
      const inputAmount = flagString(flags, 'input');
      const outputAmount = flagString(flags, 'output');
      return { toolName: 'onehive_honey_quote', input: withCommon({ side, exact: flagString(flags, 'exact') ?? (inputAmount ? 'input' : 'output'), amount: inputAmount ?? outputAmount ?? flagString(flags, 'amount'), slippageBps: flagNumber(flags, 'slippageBps') }, flags) };
    }
    if (action === 'approve') {
      return { toolName: 'onehive_honey_approveTx', input: withCommon({ token: flagString(flags, 'token'), amount: flagString(flags, 'amount'), spender: flagString(flags, 'spender'), unlimited: flagBool(flags, 'unlimited'), unlimitedApprovalConfirmation: flagString(flags, 'unlimitedApprovalConfirmation') }, flags) };
    }
    if (action === 'swap' || action === 'buy' || action === 'sell') {
      const side = action === 'buy' || action === 'sell' ? action : flagString(flags, 'side');
      const inputAmount = flagString(flags, 'input');
      const outputAmount = flagString(flags, 'output');
      return { toolName: 'onehive_honey_swapTx', input: withCommon({ side, exact: flagString(flags, 'exact') ?? (inputAmount ? 'input' : 'output'), amount: inputAmount ?? outputAmount ?? flagString(flags, 'amount'), slippageBps: flagNumber(flags, 'slippageBps'), recipient: flagString(flags, 'recipient'), quoteId: flagString(flags, 'quoteId'), deadlineMinutes: flagNumber(flags, 'deadlineMinutes') }, flags) };
    }
  }

  if (area === 'kleros' && action === 'stake') {
    return { toolName: 'onehive_kleros_stakeTx', input: { chainId: flagNumber(flags, 'chain') ?? flagNumber(flags, 'chainId'),
      core: flagString(flags, 'core'), expectedToken: flagString(flags, 'expectedToken'), from: flagString(flags, 'from'),
      courtId: flagString(flags, 'disputeSystem') ?? flagString(flags, 'court'), amount: flagString(flags, 'amount') } };
  }

  if (area === 'kleros' && action === 'adapter-status') {
    return { toolName: 'onehive_kleros_adapterStatus', input: { chainId: flagNumber(flags, 'chain') ?? flagNumber(flags, 'chainId'),
      core: flagString(flags, 'core'), expectedToken: flagString(flags, 'expectedToken'), adapter: flagString(flags, 'adapter'),
      agreement: flagString(flags, 'agreement'), disputeId: flagString(flags, 'dispute') } };
  }

  if (area === 'kleros' && action === 'status') {
    return { toolName: 'onehive_kleros_status', input: { chainId: flagNumber(flags, 'chain') ?? flagNumber(flags, 'chainId'), core: flagString(flags, 'core'), expectedToken: flagString(flags, 'expectedToken') } };
  }

  if (area === 'proposals') {
    if (action === 'list') {
      const network = flagNumber(flags, 'chain') ?? flagNumber(flags, 'network') ?? CHAIN_FLAG_DEFAULT;
      return {
        toolName: 'onehive_honey_proposals_list',
        input: {
          dao: flagString(flags, 'dao') ?? ONEHIVE.DAO_KERNEL,
          chainId: network,
          first: flagNumber(flags, 'limit') ?? flagNumber(flags, 'first'),
          skip: flagNumber(flags, 'skip'),
          statuses: flagList(flags, 'status') ?? flagList(flags, 'statuses'),
          types: flagList(flags, 'type') ?? flagList(flags, 'types'),
          orderBy: flagString(flags, 'orderBy'),
          orderDirection: flagString(flags, 'orderDirection'),
          crossCheckRpc: flagBool(flags, 'noRpc') ? false : flagString(flags, 'crossCheckRpc') === 'false' ? false : undefined
        }
      };
    }
    if (action === 'show') return { toolName: 'onehive_governance_getProposal', input: withCommon({ proposalId: subject }, flags) };
    if (action === 'forecast') return { toolName: 'onehive_honey_proposal_forecast', input: withCommon({ proposalId: subject, averageBlockTimeSeconds: flagNumber(flags, 'averageBlockTimeSeconds') ?? flagNumber(flags, 'blockTime') }, flags) };
    if (action === 'stake') return { toolName: 'onehive_governance_stakeTx', input: withCommon({ proposalId: subject, amountHny: flagString(flags, 'amount'), all: flagBool(flags, 'all') }, flags) };
    if (action === 'withdraw') return { toolName: 'onehive_governance_withdrawTx', input: withCommon({ proposalId: subject, amountHny: flagString(flags, 'amount'), all: flagBool(flags, 'all') }, flags) };
    if (action === 'execute') return { toolName: 'onehive_governance_executeTx', input: withCommon({ proposalId: subject }, flags) };
    if (action === 'create') return { toolName: 'onehive_governance_addProposalTx', input: withCommon({ title: flagString(flags, 'title'), link: flagString(flags, 'link'), requestedAmountHnyOrWxDai: flagString(flags, 'amount'), stableRequestAmount: flagBool(flags, 'stable'), beneficiary: flagString(flags, 'beneficiary') }, flags) };
  }

  if (area === 'decisions') {
    if (action === 'list') return { toolName: 'onehive_decision_list', input: { chainId: flagNumber(flags, 'chain') ?? flagNumber(flags, 'chainId'), limit: flagNumber(flags, 'limit'), skip: flagNumber(flags, 'skip') } };
    if (action === 'show' || action === 'get') return { toolName: 'onehive_decision_getVote', input: withCommon({ voteId: subject, voter: flagString(flags, 'voter') }, flags) };
    if (action === 'create') return { toolName: 'onehive_decision_newVoteTx', input: withCommon({ context: flagString(flags, 'context'), executionScript: flagString(flags, 'executionScript') }, flags) };
    if (action === 'vote') {
      if (flagBool(flags, 'yes') === flagBool(flags, 'no')) throw new CliUsageError('Choose exactly one of --yes or --no. Example: honey decisions vote 1 --yes --from ADDRESS.');
      return { toolName: 'onehive_decision_voteTx', input: withCommon({ voteId: subject, supports: flagBool(flags, 'yes'), principal: flagString(flags, 'principal') }, flags) };
    }
    if (action === 'execute') return { toolName: 'onehive_decision_executeTx', input: withCommon({ voteId: subject, executionScript: flagString(flags, 'executionScript') }, flags) };
  }

  if (area === 'activity' && action === 'retrieve') return {toolName:'onehive_agreement_retrieveTx',input:withCommon({amountHny:flagString(flags,'amount')},flags)};

  if (area === 'disputes') {
    if (action === 'collateral') {
      const options = ['from', 'app', 'chain', 'chainId', 'manifest', 'prepare', 'json', 'preview'];
      const from = flagString(flags, 'from');
      const app = flagString(flags, 'app') ?? 'conviction';
      const chain = flagNumber(flags, 'chain') ?? flagNumber(flags, 'chainId');
      if (!from || subject !== undefined || Object.keys(flags).some(name => !options.includes(name)) ||
          (flags.app !== undefined && !flagString(flags, 'app')) || !['conviction', 'decision'].includes(app) ||
          ((flags.chain !== undefined || flags.chainId !== undefined) && ![100, 10200, 31337].includes(chain ?? 0)) ||
          (flags.chain !== undefined && flags.chainId !== undefined) ||
          (flags.manifest !== undefined && !flagString(flags, 'manifest')) ||
          (flags.prepare !== undefined && !flagBool(flags, 'prepare'))) {
        throw new CliUsageError('Use disputes collateral --from ACCOUNT [--app conviction|decision] [--chain ID] [--manifest PATH] [--prepare].');
      }
      return { toolName: 'onehive_agreement_collateral', input: { from, app, chainId: chain, prepare: flagBool(flags, 'prepare') } };
    }
    if (action === 'status') {
      const options = ['proposal', 'vote', 'adapter', 'agreement', 'chain', 'chainId', 'json', 'preview'];
      if (subject !== undefined || Object.keys(flags).some(name => !options.includes(name)) ||
        (flags.chain !== undefined && flags.chainId !== undefined)) {
        throw new CliUsageError('Use disputes status [--proposal ID | --vote ID] [--chain ID] [--agreement ADDRESS] [--adapter ADDRESS].');
      }
      return { toolName: 'onehive_agreement_courtStatus', input: {
        chainId: Number(flags.chain ?? flags.chainId ?? CHAIN_FLAG_DEFAULT), agreement: flags.agreement,
        proposalId: flags.proposal, voteId: flags.vote, adapter: flags.adapter
      } };
    }
    if (action === 'sign') return { toolName: 'onehive_celeste_signAgreementTx', input: withCommon({ settingId: flagString(flags, 'setting') ?? subject }, flags) };
    if (action === 'show') return { toolName: 'onehive_celeste_getAgreementState', input: withCommon({ actionId: flagString(flags, 'action') ?? subject, signer: flagString(flags, 'signer'), disputableApp: flagString(flags, 'disputableApp') }, flags) };
    if (action === 'challenge') return { toolName: 'onehive_celeste_challengeActionTx', input: withCommon({ actionId: flagString(flags, 'action') ?? subject, settlementOfferHny: flagString(flags, 'settlementOffer') ?? '0', finishedEvidence: flagBool(flags, 'finishedEvidence'), context: flagString(flags, 'evidence') ?? flagString(flags, 'context') }, flags) };
    if (action === 'settle') return { toolName: 'onehive_celeste_settleActionTx', input: withCommon({ actionId: flagString(flags, 'action') ?? subject }, flags) };
    if (action === 'dispute') return { toolName: 'onehive_celeste_disputeActionTx', input: withCommon({ actionId: flagString(flags, 'action') ?? subject, submitterFinishedEvidence: flagBool(flags, 'submitterFinishedEvidence') }, flags) };
    if (action === 'evidence') return { toolName: 'onehive_celeste_submitEvidenceTx', input: withCommon({ actionId: flagString(flags, 'action'), disputeId: flagString(flags, 'dispute') ?? subject, evidence: flagString(flags, 'evidence'), finished: flagBool(flags, 'finished') }, flags) };
    if (action === 'close') return { toolName: 'onehive_celeste_closeActionTx', input: withCommon({ actionId: flagString(flags, 'action') ?? subject }, flags) };
  }

  if (area === 'court') {
    if (action === 'status') return { toolName: 'onehive_court_status', input: withCommon({ verifyCode: flagBool(flags, 'verifyCode') }, flags) };
    if (action === 'heartbeat') return { toolName: 'onehive_court_heartbeatTx', input: withCommon({ maxTransitions: flagNumber(flags, 'maxTransitions') }, flags) };
    if (action === 'subgraph' && subject === 'status') return { toolName: 'onehive_court_subgraphStatus', input: withCommon({ celesteSubgraphUrl: flagString(flags, 'celesteSubgraphUrl'), agreementSubgraphUrl: flagString(flags, 'agreementSubgraphUrl'), maxIndexedAgeSeconds: flagNumber(flags, 'maxIndexedAgeSeconds') }, flags) };
    if (action === 'stake') return { toolName: 'onehive_court_stakeTx', input: withCommon({ amountHny: flagString(flags, 'amount'), juror: flagString(flags, 'juror'), data: flagString(flags, 'data') }, flags) };
    if (action === 'activate') return { toolName: 'onehive_court_activateTx', input: withCommon({ amountHny: flagString(flags, 'amount') }, flags) };
    if (action === 'deactivate') return { toolName: 'onehive_court_deactivateTx', input: withCommon({ amountHny: flagString(flags, 'amount') }, flags) };
    if (action === 'unstake') return { toolName: 'onehive_court_unstakeTx', input: withCommon({ amountHny: flagString(flags, 'amount') }, flags) };
    if (action === 'commit') {
      rejectKeeperPasswordFlag(flags);
      return { toolName: 'onehive_court_commitTx', input: withCommon({ voteId: flagString(flags, 'voteId'), disputeId: flagString(flags, 'dispute') ?? subject, roundId: flagString(flags, 'round'), commitment: flagString(flags, 'commitment'), outcome: flagString(flags, 'outcome'), salt: flagString(flags, 'salt') }, flags) };
    }
    if (action === 'reveal') {
      rejectKeeperPasswordFlag(flags);
      return { toolName: 'onehive_court_revealTx', input: withCommon({ voteId: flagString(flags, 'voteId'), disputeId: flagString(flags, 'dispute') ?? subject, roundId: flagString(flags, 'round'), juror: flagString(flags, 'juror'), outcome: flagString(flags, 'outcome'), salt: flagString(flags, 'salt') }, flags) };
    }
    if (action === 'appeal') return { toolName: 'onehive_court_appealTx', input: withCommon({ disputeId: flagString(flags, 'dispute') ?? subject, roundId: flagString(flags, 'round'), outcome: flagString(flags, 'outcome'), ruling: flagString(flags, 'ruling'), confirm: flagBool(flags, 'confirm'), mode: flagString(flags, 'mode') }, flags) };
    if (action === 'rewards') return { toolName: 'onehive_court_rewards', input: withCommon({ disputeId: flagString(flags, 'dispute') ?? subject, roundId: flagString(flags, 'round'), juror: flagString(flags, 'juror') }, flags) };
    if (action === 'claim-rewards' || (action === 'claim' && subject === 'rewards')) return { toolName: 'onehive_court_claimRewardsTx', input: withCommon({ disputeId: flagString(flags, 'dispute') ?? (action === 'claim-rewards' ? subject : undefined), roundId: flagString(flags, 'round'), juror: flagString(flags, 'juror') }, flags) };
  }

  throw new Error(`Unknown honey command: ${positional.join(' ')}`);
}

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, nested) => (typeof nested === 'bigint' ? nested.toString() : nested), 2);
}

async function runKeystoreCli(action: string | undefined, subject: string | undefined, flags: ParsedFlags['flags'], io: CliIO): Promise<OneHiveToolResult<unknown>> {
  rejectKeystoreSecretFlags(flags);
  const dir = flagString(flags, 'dir');
  if (action === 'list' || action === 'ls' || action === undefined) return ok(await listKeystores(dir));
  if (action === 'show-policy' || action === 'policy') {
    const path = flagString(flags, 'policy') ?? defaultKeystorePolicyPath();
    return ok({ path, policy: await loadKeystorePolicy(path) });
  }
  if (action === 'default-policy' || action === 'init-policy') {
    const account = flagString(flags, 'account') ?? flagString(flags, 'address') ?? subject;
    if (!account || !/^0x[a-fA-F0-9]{40}$/.test(account)) throw new Error('A valid --account 0x... address is required to create the default safe automation policy.');
    const label = flagString(flags, 'label');
    const preset = flagString(flags, 'preset') ?? 'safe-automation';
    if (!['safe-automation', 'full-governance', 'full-access'].includes(preset)) throw new Error('--preset must be safe-automation, full-governance, or full-access.');
    const policy = buildKeystorePolicyPreset({ address: account as `0x${string}`, ...(label ? { label } : {}), preset: preset as KeystorePolicyPreset });
    const path = flagString(flags, 'policy') ?? defaultKeystorePolicyPath();
    if (flagBool(flags, 'write')) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify(policy, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      return ok({ path, policy }, [`Wrote ${preset} keystore policy. safe-automation allows only support/unsupport and heartbeat; full-governance excludes swaps/transfers; full-access relies on submit-time allowlist/ABI policy and includes swaps/transfers.`]);
    }
    return ok({ path, policy }, [`Preview only. Add --write to write this ${preset} keystore policy.`]);
  }
  if (action === 'generate' || action === 'import') {
    const passphrasePath = flagString(flags, 'passphraseFile');
    const original = process.env.HONEY_KEYSTORE_PASSPHRASE_FILE;
    if (passphrasePath) process.env.HONEY_KEYSTORE_PASSPHRASE_FILE = passphrasePath;
    try {
      const passphrase = await readPassphraseFromFile();
      const privateKey = action === 'import' ? (io.stdin ?? '').trim() : undefined;
      if (action === 'import' && !privateKey) throw new Error('Private key import requires the private key on stdin, not as a CLI argument.');
      const metadata = await createEncryptedKeystore({ label: flagString(flags, 'label') ?? subject ?? 'onehive-keystore', passphrase, ...(privateKey ? { privateKey: privateKey as `0x${string}` } : {}), ...(flagString(flags, 'expectedAddress') ? { expectedAddress: flagString(flags, 'expectedAddress') as `0x${string}` } : {}), ...(dir ? { dir } : {}) });
      return ok(metadata, ['Encrypted keystore created. Back it up securely and authorize it explicitly in the keystore policy before signing.']);
    } finally {
      if (passphrasePath) {
        if (original === undefined) delete process.env.HONEY_KEYSTORE_PASSPHRASE_FILE;
        else process.env.HONEY_KEYSTORE_PASSPHRASE_FILE = original;
      }
    }
  }
  return fail('unknown_keystore_command', `Unknown honey keystore command: ${action ?? ''}`, undefined, false);
}

function humanSummary(toolName: string, result: OneHiveToolResult<unknown>): string {
  const lines: string[] = [];
  lines.push(`${result.ok ? 'OK' : 'ERROR'} ${toolName}`);
  if (result.warnings?.length) for (const warning of result.warnings) lines.push(`warning: ${warning}`);
  if (!result.ok) lines.push(`${result.error?.code ?? 'error'}: ${result.error?.message ?? 'Unknown error.'}`);
  if (result.ok && result.data && typeof result.data === 'object') {
    const data = result.data as Record<string, unknown>;
    const summary = (data.decoded as { humanSummary?: string } | undefined)?.humanSummary ?? data.humanSummary;
    if (typeof summary === 'string') lines.push(summary);
    else lines.push(stableStringify(result.data));
    if (data.walletCheck) lines.push(...walletCheckLines(data as WalletPreview));
    if (Array.isArray(data.previews)) {
      for (const tx of data.previews as WalletPreview[]) {
        lines.push(...walletCheckLines(tx), stableStringify(tx));
      }
    }
  } else if (result.error?.details && typeof result.error.details === 'object' && 'walletCheck' in result.error.details) {
    lines.push(...walletCheckLines(result.error.details as WalletPreview));
  } else if (result.ok && result.data !== undefined) {
    lines.push(String(result.data));
  }
  return memberCopy(`${lines.join('\n')}\n`);
}

async function agreementRequired(tx: TxPreview, configuredAgreement: TxPreview['to'] | undefined, explicitManifest: boolean) {
  const { agreement, settingId } = await readCurrentAgreementSetting(tx.chainId, configuredAgreement);
  const command = `honey disputes sign ${settingId ?? '<settingId>'} --from ${tx.from} --chain ${tx.chainId}`;
  const lookup = settingId === undefined
    ? ` Find the current setting with honey disputes status --chain ${tx.chainId} --agreement ${agreement}.`
    : '';
  const manifest = explicitManifest ? '\nInclude the same --manifest PATH when running this command.' : '';
  return fail('simulation_reverted', `This account must accept the current Agreement before acting.${lookup}\n${command}${manifest}`, tx);
}

function collateralRequired(tx: TxPreview, explicitManifest: string | undefined) {
  const app = tx.decoded.method === 'newVote' ? 'decision' : 'conviction';
  const manifest = explicitManifest ? ` --manifest '${explicitManifest.replace(/'/g, "'\\''")}'` : '';
  return fail('simulation_reverted', `This account needs Agreement collateral before acting.\nhoney disputes collateral --from ${tx.from} --app ${app} --chain ${tx.chainId}${manifest}`, tx);
}

function collateralRevert(reason: string): boolean {
  return /STAKING_NOT_ENOUGH_BALANCE|\b(?:AGR|STAKING)_(?=[A-Z_]*LOCK)(?=[A-Z_]*ALLOWANCE)[A-Z_]+\b/i.test(reason);
}

function labelPreview(tx: TxPreview, manifest: { label: NonNullable<TxPreview['deployment']> } | undefined, addresses: readonly TxPreview['to'][]) {
  if (manifest) tx.deployment = manifest.label;
  tx.deployment ??= tx.chainId === 100 ? 'production' : tx.chainId === 10200 ? 'test-dao' : 'local-fork';
  const allowlisted = isAllowlistedWriteTarget(tx.to, [...addresses]);
  if (manifest && allowlisted) {
    tx.policy.checks = tx.policy.checks.filter(check => check.name !== 'allowlisted-target');
    tx.policy.checks.push({ name: 'allowlisted-target', status: 'pass', detail: 'Target is allowlisted.' });
  }
  return Boolean(manifest && allowlisted);
}

export async function runHoneyCli(args: string[], io: CliIO = {}): Promise<number> {
  if (isCourtRoute(args)) {
    const { runCourtCli } = await import('./kleros-court/cli.js');
    return runCourtCli(args, io);
  }
  const stdout = io.stdout ?? processStdout;
  const stderr = io.stderr ?? processStderr;
  const { positional, flags } = parseArgs(args);
  try {
    if (positional[0] === 'request') {
      const { runRequestCli } = await import('./onehive/request-cli.js');
      stdout.write(`${await runRequestCli(positional.slice(1), flags)}\n`);
      return 0;
    }
    if (['gnosis-demo', 'test-dao'].includes(flagString(flags, 'network') ?? '')) throw new CliUsageError('Use --chain ID for deployment selection.');
    if (positional[0] === 'keystore') {
      const result = await runKeystoreCli(positional[1], positional[2], flags, io);
      const json = flagBool(flags, 'json') || flagBool(flags, 'preview');
      stdout.write(json ? `${stableStringify(result)}\n` : humanSummary('honey_keystore', result));
      return result.ok ? 0 : 1;
    }
    if (positional[0] === 'signer') {
      const result = await runSignerManager(positional[1], flags);
      const json = flagBool(flags, 'json') || flagBool(flags, 'preview');
      stdout.write(json ? `${stableStringify(result)}\n` : humanSummary('honey_signer', result));
      return result.ok ? 0 : 1;
    }
    const dispatch = buildDispatch(args, io);
    const tool = getOneHiveTool(dispatch.toolName);
    const collateral = dispatch.toolName === 'onehive_agreement_collateral';
    if (!tool && !collateral) throw new Error(`Unknown tool ${dispatch.toolName}. Available tools: ${oneHiveTools.map((entry) => entry.name).join(', ')}`);
    const manifestFlag = flagString(flags, 'manifest');
    const manifestPath = manifestFlag ?? process.env.HONEY_SIGNER_MANIFEST;
    const requestedChainId = dispatch.input.chainId;
    const manifest = manifestPath && (tool?.prepareWithDeployment || collateral)
      ? await (await import('./onehive/shared-policy.js')).readPreviewDeployment(manifestPath, requestedChainId === undefined ? undefined : Number(requestedChainId))
      : undefined;
    const addresses = manifest && {
      conviction: addressFromEnv('ONEHIVE_CONVICTION_VOTING', manifest.conviction),
      agreement: addressFromEnv('ONEHIVE_AGREEMENT', manifest.agreement),
      decision: addressFromEnv('ONEHIVE_DISPUTABLE_VOTING', manifest.decision),
      honey: addressFromEnv('ONEHIVE_HNY', manifest.honey)
    };
    let result: OneHiveToolResult<unknown>;
    if (collateral) {
      const input = dispatch.input as Parameters<typeof readAgreementCollateral>[0];
      result = await readAgreementCollateral({ ...input, chainId: manifest ? (manifest.label === 'test-dao' ? 100 : 31337) : input.chainId ?? CHAIN_FLAG_DEFAULT },
        manifest && manifestPath ? { path: manifestPath, label: manifest.label, addresses: manifest } : undefined);
    } else if (dispatch.toolName === 'onehive_honey_proposals_list' && positional[0] === 'proposals' && flags.page !== undefined) {
      const page = flagNumber(flags, 'page');
      if (!manifestPath || page === undefined || !Number.isSafeInteger(page) || page < 1 || page > 10_000 ||
          ['dao', 'status', 'statuses', 'type', 'types', 'limit', 'first', 'skip', 'orderBy', 'orderDirection'].some(name => flags[name] !== undefined)) {
        throw new CliUsageError('Use proposals list --page 1..10000 --chain ID --manifest PATH without legacy Gardens filters.');
      }
      const { readConfiguredProposalPage } = await import('./onehive/proposal-index.js');
      result = await readConfiguredProposalPage(manifestPath, Number(dispatch.input.chainId), page);
    } else if (dispatch.toolName === 'onehive_walletconnect_pair' && dispatch.input.waitForApproval) {
      result = await walletConnectPair(dispatch.input, {
        onQr: ({ qrTerminal, qrPath }) => { stdout.write(`${qrTerminal}\nQR image: ${qrPath}\nWaiting for wallet approval...\n`); }
      });
    } else if (dispatch.toolName === 'onehive_tx_submit' && manifestPath && flags.manifest !== undefined) {
      result = await submitTxPreview(dispatch.input as Parameters<typeof submitTxPreview>[0], { manifestPath });
    } else {
      result = manifest && addresses && tool?.prepareWithDeployment
        ? await tool.prepareWithDeployment({ ...dispatch.input, chainId: manifest.chainId }, addresses)
        : await tool!.handler(dispatch.input);
    }
    if (result.error?.code === 'simulation_reverted') {
      const tx = result.error.details as TxPreview | undefined;
      if (tx?.decoded && tx.simulation && tx.policy) {
        labelPreview(tx, manifest, Object.values(addresses ?? {}));
        const preview = await withWalletCheck(tx);
        result.error.details = preview;
        const reason = tx.simulation.revertReason ?? '';
        if (tx.from && reason.includes('AGR_SIGNER_MUST_SIGN')) {
          result = await agreementRequired(preview, addresses?.agreement, Boolean(manifestFlag));
        } else if (tx.from && collateralRevert(reason)) {
          result = collateralRequired(preview, manifestFlag);
        }
      }
    }
    if (result.ok && result.data && typeof result.data === 'object' && 'decoded' in result.data && 'simulation' in result.data && 'policy' in result.data) {
      const tx = await withWalletCheck(withConfirmationPhrase(result.data as TxPreview));
      result.data = tx;
      const allowlistedForPreview = labelPreview(tx, manifest, Object.values(addresses ?? {}));
      if (dispatch.toolName === 'onehive_honey_approveTx' && flagString(flags, 'fundingIntent')) {
        tx.fundingIntent = JSON.parse(flagString(flags, 'fundingIntent')!);
      }
      if (!manifestPath) {
        tx.policy.checks = [...tx.policy.checks, { name: 'shared-transaction-check', status: 'fail', detail: 'A validated local-fork manifest is required for signing.' }];
      } else {
        try {
          const { checkCliPreview } = await import('./onehive/shared-policy.js');
          const checked = await checkCliPreview(tx, manifestPath);
          tx.deployment = checked.deployment;
          tx.simulation = { status: 'success', gasEstimate: checked.simulation.gas, blockNumber: checked.simulation.blockNumber, blockHash: checked.simulation.blockHash };
          tx.policy.checks = [...(allowlistedForPreview ? tx.policy.checks : []), { name: 'shared-transaction-check', status: 'pass', detail: `Checked ${checked.method} on ${checked.deployment} at block ${checked.simulation.blockNumber}.` }];
          tx.decoded.humanSummary += `${checked.presentation ? ` ${checked.presentation}.` : ''} Account ${checked.from}; deployment ${checked.deployment}; ${checked.contract} ${checked.to}; simulation succeeded at block ${checked.simulation.blockNumber} (${checked.simulation.blockHash}).`;
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Shared transaction check failed.';
          if (tx.from && (detail.includes('AGR_SIGNER_MUST_SIGN') || collateralRevert(detail))) {
            tx.simulation = { status: 'revert', revertReason: detail };
            result = detail.includes('AGR_SIGNER_MUST_SIGN')
              ? await agreementRequired(tx, addresses?.agreement, Boolean(manifestFlag))
              : collateralRequired(tx, manifestFlag);
          } else {
            tx.policy.checks = [...tx.policy.checks, { name: 'shared-transaction-check', status: 'fail', detail }];
          }
        }
      }
    }
    const json = flagBool(flags, 'json') || flagBool(flags, 'preview');
    stdout.write(json ? `${stableStringify(result)}\n` : humanSummary(dispatch.toolName, result));
    return result.ok ? 0 : 1;
  } catch (error) {
    if (error instanceof CliUsageError && (flagBool(flags, 'json') || flagBool(flags, 'preview'))) {
      stdout.write(`${stableStringify(fail('invalid_arguments', error.message))}\n`);
      return 1;
    }
    const message = error instanceof Error ? error.message : 'Unknown CLI error.';
    stderr.write(memberCopy(`${message}\n`));
    return message.startsWith('Usage:') ? 0 : 1;
  }
}

export function helpText(): string {
  return `Usage: honey <area> <command> [args] [--json]

Areas:
  tool <onehive_tool_name> [json]           Dispatch a raw active onehive_* tool.
  request link|check                        Prepare a Honey app signature request or check chain state.
  submit [preview.json] --confirm PHRASE    Confirmation-gated WalletConnect/keystore/signer handoff.
  walletconnect pair|sessions|disconnect [--topic TOPIC]              Persistent WalletConnect pairing/session store.
  keystore list|generate|import|show-policy|default-policy Encrypted local keystore metadata and setup.
  signer start|stop|status                 Manage local honey-signer listener.
  token quote|approve|buy|sell|swap         Honey token quotes and previews.
  proposals list|show|forecast|create|stake|withdraw|execute
    Use list --page N --chain ID --manifest PATH with a configured deployment index.
  activity retrieve
  decisions list|get|show|create|vote|execute
  disputes sign|show|challenge|settle|dispute|evidence|close
  disputes collateral --from ACCOUNT [--app conviction|decision] [--chain ID] [--manifest PATH] [--prepare]
  disputes status [--proposal ID | --vote ID] [--chain ID] [--agreement ADDRESS] [--adapter ADDRESS]
    Read the current Agreement setting. Supply a Conviction proposal or Decision vote for its saved setting and latest challenge.
    --adapter identifies the Honey Agreement adapter for dispute details.
    Adapter rulings are 2 (void), 3 (challenger) or 4 (submitter). Agreement resolution can follow later.
  dispute-system stake --chain ID --core ADDRESS --expected-token ADDRESS --from ADDRESS --dispute-system ID --amount HNY (unsigned preview; submission blocked)
  dispute-system status --chain ID --core ADDRESS --expected-token ADDRESS (read-only)
  dispute-system adapter-status --chain ID --core ADDRESS --expected-token ADDRESS --adapter ADDRESS --agreement ADDRESS [--dispute ID]
${courtHelp}
  keepers status|heartbeat|subgraph status|stake|activate|deactivate|unstake|commit|reveal|appeal|rewards|claim-rewards

Examples:
  honey token quote --side buy --exact input --amount 1 --json
  honey proposals list --limit 5 --json
  honey proposals forecast 213 --json
  honey keepers status --json
  honey keepers heartbeat --max-transitions 20 --from 0x... --json
  honey keepers commit <disputeId> --round 0 --outcome 1 --salt 0x<32-byte-hex> --from 0x...
  honey submit preview.json --confirm "<exact confirmation phrase>" --walletconnect
  honey keystore list --json
  honey keystore default-policy --preset safe-automation --account 0x... --label bot --write --json
  honey keystore default-policy --preset full-governance --account 0x... --json
  honey keystore default-policy --preset full-access --account 0x... --json
  honey submit preview.json --keystore --keystore-account LABEL --confirm "<exact confirmation phrase>"
  honey signer start --keystore bot --socket .pi/honey-signer.sock
  honey submit preview.json --signer-daemon --confirm "<exact confirmation phrase>"

Deployment options:
  --manifest PATH or HONEY_SIGNER_MANIFEST selects deployment addresses for governance previews.
  Explicit ONEHIVE_* address overrides take precedence.

Safety notes:
  - Use request links for member signing in Honey. Use confirmation-gated submit for optional signer handoff.
  - Disputes, appeals and Keeper actions can risk collateral or keeper penalties.
  - Keeper commit/reveal secrets must use explicit --salt; --password is rejected because CLI args leak.
  - Keystore passphrases/private keys are never accepted as CLI args; use interactive unlock for signing and stdin for imports.
  - Unlimited approvals require the exact generated confirmation phrase.
`;
}

export async function main(): Promise<void> {
  let stdinText: string | undefined;
  if (!processStdin.isTTY) {
    try { stdinText = readFileSync(0, 'utf8'); } catch { stdinText = undefined; }
  }
  const io: CliIO = stdinText === undefined ? {} : { stdin: stdinText };
  const code = await runHoneyCli(process.argv.slice(2), io);
  process.exit(code);
}
