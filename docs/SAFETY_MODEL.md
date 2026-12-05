# Safety model

Honey transaction commands return unsigned previews. Inspect the sender,
deployment, target, amount, simulation and any warnings before requesting
handoff. Review native value and ERC-20 amounts separately.

The signer uses current chain state to check intent, calldata, exact approvals
and deployment binding. It verifies the mined receipt and reports uncertainty
when the transaction may have been sent. Check the transaction status before
retrying an ambiguous submission.

See the [authority model](AUTHORITY_MODEL.md) and [signing boundary](SIGNING_BOUNDARY.md).
