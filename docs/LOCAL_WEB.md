# Local preview desk

The desk shows Conviction proposals, Decision votes, linked Disputes and Keeper
positions. It binds to loopback and simulates supported operations with the
selected public wallet address. The desk keeps custody and signing operations
in the CLI and signer.

Try the synthetic desk from a checkout.

```sh
node --import tsx examples/governance/preview.ts
```

For configured reads, run `honey-web --profile PROFILE --port 8787`. The profile
uses environment-assignment syntax. Set `HONEY_WEB_CHAIN_ID` and the matching
RPC URL, such as `GNOSIS_RPC_URL` for chain 100. Set
`HONEY_WEB_PROPOSALS` and `HONEY_WEB_VOTES` to comma-separated IDs, or supply
a Gardens index endpoint. Disputes and Keeper views require reviewed adapter
and staking addresses. Configure those with `HONEY_WEB_ADAPTER`,
`HONEY_WEB_STAKE_CORE` and `HONEY_WEB_STAKE_COURT_ID`.
