import type { HexAddress, OneHiveToolResult } from '@1hive/honey-sdk/onehive/schemas';

export type GovernancePreviewAddresses = { conviction: HexAddress; decision: HexAddress; agreement: HexAddress; honey: HexAddress };

/**
 * Neutral tool definition contract shared by domain tools, the Pi adapter, and
 * the Honey CLI. This intentionally contains no Pi runtime/UI types.
 */
export type ToolDefinition<TInput, TOutput> = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler(input: TInput): Promise<OneHiveToolResult<TOutput>>;
  prepareWithDeployment?(input: TInput, addresses: GovernancePreviewAddresses): Promise<OneHiveToolResult<TOutput>>;
};

export function governancePreview<TInput, TOutput>(
  prepare: (input: TInput, addresses?: GovernancePreviewAddresses) => Promise<OneHiveToolResult<TOutput>>
) {
  return { handler: (input: TInput) => prepare(input), prepareWithDeployment: prepare };
}
