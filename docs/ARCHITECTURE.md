# Architecture

The Honey SDK handles deployment binding, address references, ABI and intent
checks, unsigned transaction builders, and mined receipt verification. The CLI
adapts SDK calls to public commands, flags, environment settings and tool
envelopes. The signer daemon enforces the v1 request protocol and local key
custody. The preview desk uses the SDK through a loopback HTTP worker with
read-only RPC calls and unsigned simulations.

See the [CLI contract](CLI_CONTRACT.md), [authority model](AUTHORITY_MODEL.md),
and [signing boundary](SIGNING_BOUNDARY.md).
