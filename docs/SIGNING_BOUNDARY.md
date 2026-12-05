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

Use a Unix socket in an operator-owned directory. The daemon restricts socket
access to the owner. For TCP, keep both the daemon and CLI on loopback and set
`HONEY_SIGNER_TOKEN_FILE` to a private file containing a random bearer token.
Use HTTPS for bearer authentication to a remote external signer. Keep the
token, passphrases and keys out of arguments, signer JSON and logs.

Create a token file once and point both processes at it.

```sh
umask 077
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > signer.token
export HONEY_SIGNER_TOKEN_FILE="$PWD/signer.token"
```

See the [keystore guide](KEYSTORE.md) for local policy.
