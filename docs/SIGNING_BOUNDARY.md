# Signing boundary

Use `HONEY_SIGNER_MANIFEST` to supply a reviewed deployment manifest. Local
private-key and daemon signing are restricted to a verified chain 31337 fork.
A verified chain 100 test deployment requires explicit WalletConnect handoff
to the matching human wallet. The Safe and Ledger modes currently refuse
submission.

The CLI checks the exact confirmation phrase. It rebuilds the transaction
intent through the SDK, compares the sender, target, calldata and value, and
obtains a fresh simulation. Exact token approvals require the supported action
they fund. On a successful handoff, it verifies the mined transaction and
receipt against the checked intent and a canonical block. A transport
interruption or an unverified receipt may require inspection before retry.

## Signer v1

The HTTP `POST /v1/sign` route works over a Unix socket or the configured local
listener. Requests carry a version, request ID, preview hash, confirmation
phrase hash, reviewed transaction and preliminary checks. The response echoes
the request ID and includes a transaction hash if submitted. The daemon binds
the request to its unlocked account and independently checks the deployment,
simulation, local policy and receipt.

Keep the listener within a trusted local boundary. The v1 transport uses the
local socket or network boundary for access. Keep passphrases and private keys
out of arguments, request JSON, and logs. See the [keystore guide](KEYSTORE.md).
