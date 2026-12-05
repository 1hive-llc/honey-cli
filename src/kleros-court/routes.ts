import type { Command } from '@1hive/honey-sdk/kleros-court/commands';

export const courtGroups = {
  juror: ['approve-stake', 'clear-stake-allowance', 'stake', 'my-votes', 'vote', 'withdraw-leftover'],
  keeper: ['pass-phase', 'draw', 'pass-period', 'execute-rewards', 'execute-ruling', 'execute-delayed-stakes'],
  case: ['settlement']
} as const satisfies Record<string, readonly Command['command'][]>;

export function snapshotGroup(group: string | undefined) {
  return group === 'member' ? 'juror' : group;
}

export function isCourtRoute([area, requestedGroup]: readonly string[]) {
  const group = snapshotGroup(requestedGroup);
  return (area === 'disputes' && group === 'resolve') ||
    ((area === 'kleros' || area === 'dispute-system') && group !== undefined && (Object.hasOwn(courtGroups, group) || group === 'capture'));
}

export const courtHelp = [
  ...Object.entries(courtGroups).map(([group, commands]) => `  dispute-system ${group === 'juror' ? 'member' : group} ${commands.join('|')}`),
  '  disputes resolve',
  '    Supply --snapshot BLOCK.json [--json] and request JSON on stdin. Reads and unsigned previews run offline.',
  '  dispute-system capture OPERATION --block HEIGHT [--json] < request.json',
  '    Read public getters for one operation. Save its JSON output for --snapshot.'
].join('\n');
