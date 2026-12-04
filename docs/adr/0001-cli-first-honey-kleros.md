# CLI-first dispute previews

The CLI exposes dispute reads and unsigned previews through named commands and
structured JSON. Address, ABI, deployment and intent checks come from the SDK.
Capture uses an explicitly selected read-only endpoint and records a canonical
block hash. Offline replay consumes the recording and produces review data or
unsigned calldata. Confirmed submission goes through the separate
[signing boundary](../SIGNING_BOUNDARY.md).
