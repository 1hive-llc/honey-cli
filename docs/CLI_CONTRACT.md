# Honey CLI contract

The CLI supports human output and a stable JSON envelope for scripts and automation.

## Invocation model

```bash
honey <area> <command> [args]
honey <area> <command> [args] --json
```

- Default output is human-readable and may change for readability.
- `--json` output is the stable automation surface.
- Transaction-building commands return unsigned previews unless explicitly routed through `honey submit`.
- `honey submit` accepts a raw `TxPreview`, `{ "tx": ... }`, or a successful `OneHiveToolResult<TxPreview>` from stdin/file.

## JSON result envelope

All `--json` command output should be a single JSON object using the shared core result shape:

```ts
type OneHiveToolResult<T> =
  | {
      ok: true
      data: T
      warnings?: string[]
      warningDetails?: Array<{ category: string; severity: string; message: string }>
    }
  | {
      ok: false
      error: { code: string; message: string; details?: unknown; retryable?: boolean }
    }
```

Automation should branch on `ok`, not human-readable text.

## Exit codes

Current contract:

- `0`: command completed successfully (`ok: true`) or help was intentionally displayed.
- `1`: validation, policy, runtime, signer, RPC/subgraph, or submission failure (`ok: false` or thrown CLI error).

Future refinement may introduce more specific non-zero categories, but `0`/non-zero will remain stable.

## Stable preview requirements

A transaction preview exposed through `--json` must include:

- chain ID;
- target address;
- calldata;
- native value;
- decoded contract/method summary when safe;
- policy risk/checks;
- confirmation phrase when submission is possible;
- simulation status where required by the builder.

Callers must treat embedded simulation/policy checks as display metadata. `honey submit` and signer paths recompute preflight from exact transaction fields.


The CLI adds `walletCheck` to transaction previews and to previews attached to
simulation errors. It includes the network, chain ID, full target, contract,
function selector, native value, token amount and spender where applicable, and
`chatSummary` for asking the person to review the transaction before wallet handoff.

## Warning model

- `warnings: string[]` remains for human compatibility.
- `warningDetails[]` is the structured automation field.
- Security/collateral/signing warnings must stay visible in both human and JSON output.

## Areas of responsibility

- `honey token ...` — token metadata, balances, quotes, approvals, swaps.
- `honey proposals ...` — Conviction/funding proposal reads, forecasts, and previews.
- `honey decisions ...` — Decision/Disputable Voting reads and previews.
- `honey disputes ...` — Agreement and Disputes challenge, evidence, settlement, dispute and close flows.
- `honey disputes collateral --from ACCOUNT [--app conviction|decision] [--chain ID] [--manifest PATH] [--prepare]` — Read the Agreement collateral plan. With `--prepare --json`, `data.previews` contains the ordered unsigned transactions. Submit each entry only after the previous one confirms.
- `honey walletconnect disconnect [--topic TOPIC]` — Disconnect one saved wallet session by topic, or disconnect all saved sessions when the topic is omitted.
- Before each wallet request the CLI pings the saved session. If the wallet does not answer within 15 seconds the request stops with `walletconnect_unreachable` and the pairing is kept; open the wallet app and try again. A session the relay reports as gone is removed and the request stops with `walletconnect_disconnected`.
- `honey court ...` — court status, heartbeat, staking, keeper, appeal, rewards.
- `honey keystore ...` — encrypted local keystore metadata/setup.
- `honey signer ...` — local signer-daemon lifecycle.
- `honey submit ...` — exact-confirmation-gated handoff/submission.

## Proposal forecast

`honey proposals forecast <id> --json` returns a core `OneHiveToolResult<HoneyProposalForecastOutput>` with projected current conviction, threshold progress, eventual conviction, and estimated pass time if current support remains unchanged.
