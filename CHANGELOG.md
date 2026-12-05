# Changelog

## Unreleased

- Breaking change for signer TCP listeners. Bind to loopback and set
  `HONEY_SIGNER_TOKEN_FILE` for the daemon and its CLI client. The daemon
  authenticates requests before reading the signer v1 body.
- Restrict local signer sockets to the operator and refuse to replace an
  existing path.

- Use Honey SDK v0.1.0 for protocol reads, transaction builders and fresh checks.
- Fix Agreement challenge labels. State 3 is Rejected and state 4 is Accepted.
- Remove `demo compare`, `demo case`, `demo identity` and `demo account`.
  These diagnostics belong to the demo.
- Remove `demo settings`, which printed demo deployment settings.
- Remove the `activity account` alias for the demo account diagnostic.
- Retire `--network gnosis-demo` and `--network test-dao`. Select the chain
  with `--chain` and use a reviewed deployment manifest for signing checks or
  deployment-index proposal pages.
- Preserve CLI tool names and legacy spelling aliases for automation. Use
  Disputes and Keepers in help, human output, and the standalone desk.
- Require the reviewed manifest and a fresh simulation for transaction
  handoff. Use explicit `--walletconnect` for a human wallet. The Safe mode
  returns a policy refusal under the signer v1 rules.
- Use Honey CLI as the default WalletConnect client and storage namespace.
  Set `WALLETCONNECT_STORAGE_PREFIX` to an existing session namespace to continue
  using its sessions.
- Move shared domain tests to SDK imports. Exercise the CLI and desk with
  synthetic transports in place of live-fork, seeded and recorded-deployment tests.
