import type { ChainId } from '@1hive/honey-sdk/onehive/schemas';
import type { GardenConnectorDeps, GardenReadResult } from '@1hive/honey-sdk/onehive/clients/garden';

export * from '@1hive/honey-sdk/onehive/clients/garden';

const DEPRECATED_GARDENS_GNOSIS_SUBGRAPH_ID = 'EucdbfTKw6d9DFeA2yHP8W9ZPciQGpAQHZMFCy3i7TxZ';
const GARDENS_GNOSIS_SUBGRAPH_ID = 'G4EbcSW588SUy8CdprPPxCN69VN8mxvnwt4oyR6YpGza';

function normalizeGardensSubgraphId(id: string | undefined, warnings: string[]): string | undefined {
  if (!id) return id;
  if (id === DEPRECATED_GARDENS_GNOSIS_SUBGRAPH_ID) {
    warnings.push('Configured Gardens Gnosis subgraph ID is deprecated/unqueryable; using the current Gardens app subgraph ID instead.');
    return GARDENS_GNOSIS_SUBGRAPH_ID;
  }
  return id;
}

export function resolveGardensSubgraphUrl(network: ChainId): GardenReadResult<string | undefined> {
  const warnings: string[] = [];
  const networkSpecificUrl = network === 100 ? process.env.GARDENS_GNOSIS_SUBGRAPH_URL : process.env.GARDENS_CHIADO_SUBGRAPH_URL;
  const directUrl = networkSpecificUrl ?? process.env.GARDENS_SUBGRAPH_URL;
  if (directUrl) return { data: directUrl, warnings };

  const graphApiKey = process.env.THE_GRAPH_API_KEY ?? process.env.GRAPH_API_KEY;
  const networkSpecificId = network === 100 ? process.env.GARDENS_GNOSIS_SUBGRAPH_ID : process.env.GARDENS_CHIADO_SUBGRAPH_ID;
  const subgraphId = normalizeGardensSubgraphId(networkSpecificId ?? process.env.GARDENS_SUBGRAPH_ID ?? (network === 100 ? GARDENS_GNOSIS_SUBGRAPH_ID : undefined), warnings);
  if (graphApiKey && subgraphId) {
    return { data: `https://gateway.thegraph.com/api/${graphApiKey}/subgraphs/id/${subgraphId}`, warnings };
  }

  if (network === 100) {
    warnings.push('No Gardens subgraph endpoint configured. Set GARDENS_SUBGRAPH_URL or THE_GRAPH_API_KEY; legacy @1hive/connect-gardens fallback has been removed.');
  } else {
    warnings.push(`No Gardens subgraph endpoint configured for chain ${network}; set GARDENS_SUBGRAPH_URL or GARDENS_CHIADO_SUBGRAPH_URL.`);
  }
  return { data: undefined, warnings };
}

export function gardensOptions(chainId: ChainId): GardenConnectorDeps {
  const { data } = resolveGardensSubgraphUrl(chainId);
  return data ? { subgraphUrl: data } : {};
}
