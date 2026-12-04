function envUrl(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

const DEFAULT_CELESTE_SUBGRAPH_DEPLOYMENT_ID = '0x0a0e39e376bf1e9a46c797368634bd886d15ec989039feb37a05e8448cdecb7d';
const DEFAULT_AGREEMENT_SUBGRAPH_DEPLOYMENT_ID = '0x291048c4f6e5ad955e5382a4e111ff9bce87f38ea8a1f44de76ff956d50727a5';

function graphGatewayUrl(id: string | undefined, kind: 'subgraph' | 'deployment'): string | undefined {
  if (!id) return undefined;
  const graphApiKey = envUrl('THE_GRAPH_API_KEY') ?? envUrl('GRAPH_API_KEY');
  const path = kind === 'deployment' ? 'deployments/id' : 'subgraphs/id';
  return graphApiKey ? `https://gateway.thegraph.com/api/${graphApiKey}/${path}/${id}` : undefined;
}

type ResolvedSubgraphEndpoint = { url?: string; source: 'cli' | 'env-url' | 'graph-gateway-id' | 'missing'; missingMessage?: string };

function resolveCelesteSubgraphEndpoint(input?: string): ResolvedSubgraphEndpoint {
  if (input) return { url: input, source: 'cli' };
  const envConfigured = envUrl('CELESTE_SUBGRAPH_URL') ?? envUrl('HONEY_COURT_SUBGRAPH_URL');
  if (envConfigured) return { url: envConfigured, source: 'env-url' };
  const deploymentUrl = graphGatewayUrl(envUrl('CELESTE_SUBGRAPH_DEPLOYMENT_ID') ?? envUrl('HONEY_COURT_SUBGRAPH_DEPLOYMENT_ID') ?? DEFAULT_CELESTE_SUBGRAPH_DEPLOYMENT_ID, 'deployment');
  if (deploymentUrl) return { url: deploymentUrl, source: 'graph-gateway-id' };
  const gatewayUrl = graphGatewayUrl(envUrl('CELESTE_SUBGRAPH_ID') ?? envUrl('HONEY_COURT_SUBGRAPH_ID'), 'subgraph');
  if (gatewayUrl) return { url: gatewayUrl, source: 'graph-gateway-id' };
  return { source: 'missing', missingMessage: 'THE_GRAPH_API_KEY is not configured for the built-in Disputes subgraph deployment ID. Alternatively set CELESTE_SUBGRAPH_URL for a full endpoint override.' };
}

function resolveAgreementSubgraphEndpoint(input?: string): ResolvedSubgraphEndpoint {
  if (input) return { url: input, source: 'cli' };
  const envConfigured = envUrl('AGREEMENT_SUBGRAPH_URL') ?? envUrl('ARAGON_AGREEMENT_SUBGRAPH_URL');
  if (envConfigured) return { url: envConfigured, source: 'env-url' };
  const deploymentUrl = graphGatewayUrl(envUrl('AGREEMENT_SUBGRAPH_DEPLOYMENT_ID') ?? envUrl('ARAGON_AGREEMENT_SUBGRAPH_DEPLOYMENT_ID') ?? DEFAULT_AGREEMENT_SUBGRAPH_DEPLOYMENT_ID, 'deployment');
  if (deploymentUrl) return { url: deploymentUrl, source: 'graph-gateway-id' };
  const gatewayUrl = graphGatewayUrl(envUrl('AGREEMENT_SUBGRAPH_ID') ?? envUrl('ARAGON_AGREEMENT_SUBGRAPH_ID'), 'subgraph');
  if (gatewayUrl) return { url: gatewayUrl, source: 'graph-gateway-id' };
  return { source: 'missing', missingMessage: 'THE_GRAPH_API_KEY is not configured for the built-in Agreement subgraph deployment ID. Alternatively set AGREEMENT_SUBGRAPH_URL for a full endpoint override.' };
}

export function disputeIndexOptions() {
  const celeste = resolveCelesteSubgraphEndpoint().url;
  const agreement = resolveAgreementSubgraphEndpoint().url;
  return {
    ...(celeste ? { celesteSubgraphUrl: celeste } : {}),
    ...(agreement ? { agreementSubgraphUrl: agreement } : {})
  };
}
