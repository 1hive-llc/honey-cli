import { readFileSync } from 'node:fs';
import { fail } from '@1hive/honey-sdk/onehive/schemas';
import { commands } from '@1hive/honey-sdk/kleros-court/commands';
import { courtGroups, courtHelp, isCourtRoute, snapshotGroup } from './routes.js';
import { memberCopy } from '../member-copy.js';
import { walletCheckLines, withWalletCheck, type WalletPreview } from '../onehive/wallet-check.js';
import { runCourtCommand } from '@1hive/honey-sdk/kleros-court/run';

type CourtIO = { stdin?: string; stdout?: Pick<NodeJS.WriteStream, 'write'> };

export async function runCourtCli(args: string[], io: CourtIO = {}) {
  const stdout = io.stdout ?? process.stdout;
  if (args.at(-1) === '--help') {
    stdout.write(courtHelp + '\n');
    return 0;
  }
  const [area, requestedGroup, ...rest] = args;
  const group = snapshotGroup(requestedGroup);
  const capture = group === 'capture';
  const command = area === 'disputes' ? 'resolve' : rest.shift();
  const json = rest.includes('--json');
  const options = rest.filter(a => a !== '--json');
  let walletPreview: WalletPreview | undefined;
  async function run() {
    if (!isCourtRoute(args)) return fail('court_usage', 'Unknown court command. See --help.');
    if (area !== 'disputes' && group && !capture) {
      const allowed: readonly string[] = courtGroups[group as keyof typeof courtGroups] ?? [];
      if (!command || !allowed.includes(command)) return fail('court_usage', 'Unknown operation in this Kleros group. See --help.');
    }
    const [flag, value] = options;
    if (!command || !commands.options.some(o => o.shape.command.value === command) ||
        options.length !== 2 || rest.length !== options.length + Number(json) ||
        flag !== (capture ? '--block' : '--snapshot') || !value || value.startsWith('--')) {
      return fail('court_usage', 'Supply one operation, its --snapshot file (or --block height for capture), and request JSON on stdin.');
    }
    try {
      const request = JSON.parse(io.stdin ?? '');
      if (!request || typeof request !== 'object' || Array.isArray(request) || 'command' in request) {
        return fail('court_input', 'Supply one request object. The command comes from the CLI.');
      }
      const input = { ...request, command };
      if (capture) {
        const { captureCourtRecording } = await import('./capture.js');
        return await captureCourtRecording(input, value);
      }
      const saved = JSON.parse(readFileSync(value, 'utf8'));
      // Accept the capture command's JSON envelope as well as a plain recording.
      const result = runCourtCommand(input, saved?.ok === true ? saved.data : saved);
      if (result.data && 'preview' in result.data) {
        // The recording already verifies that the staking token has 18 decimals.
        const preview = result.data.preview;
        const amount = 'amountRaw' in result.data ? { amountWei: result.data.amountRaw } : {};
        walletPreview = await withWalletCheck({
          ...preview,
          decoded: { ...preview.decoded, args: { ...preview.decoded.args, ...amount } }
        }, { decimals: 18, symbol: 'HNY' });
        return { ...result, data: { ...result.data, preview: { ...preview, walletCheck: walletPreview.walletCheck } } };
      }
      return result;
    } catch {
      return fail('court_input', 'Unable to read request or recording JSON.');
    }
  }
  const result = await run();
  const output = JSON.stringify(result, null, json ? undefined : 2);
  const summary = !json && walletPreview ? `\n${walletCheckLines(walletPreview).join('\n')}` : '';
  stdout.write((json ? output : memberCopy(output + summary)) + '\n');
  return result.ok ? 0 : 1;
}
