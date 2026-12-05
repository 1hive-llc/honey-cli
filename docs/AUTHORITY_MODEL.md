# Authority model

An unsigned preview describes an intended call and the checks observed when it
was built. A confirmation phrase records which preview the operator approved.
The wallet, interactive keystore or signer daemon decides whether it can
authorize the exact call.

The SDK binds the sender, deployment, targets and calldata, then simulates
against current state. The daemon reruns these checks and applies its fixed
action rules together with the local keystore policy. The operator owns the
RPC and manifest selection, the wallet session and the keystore policy.

See the [signing boundary](SIGNING_BOUNDARY.md) and [keystore guide](KEYSTORE.md).
