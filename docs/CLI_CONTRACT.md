# Honey CLI contract

The CLI supports human output and stable JSON for scripts and automation.

## Invocation model

```bash
honey <area> <command> [args]
honey <area> <command> [args] --json
```

- Default output is human-readable and may change for readability.
- `--json` output is the stable automation surface.
- Use `honey request link` when a person needs to sign in Honey. Transaction-building commands return unsigned previews.
- `honey submit` is an optional signer handoff, including through WalletConnect.
- `honey submit` accepts a raw `TxPreview`, `{ "tx": ... }`, or a successful `OneHiveToolResult<TxPreview>` from stdin/file.

## JSON result envelope

Most `--json` commands use the shared core result shape below. See [request links](#request-links-v1) for the request commands’ result shapes.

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
- `honey request link|check ...` — Honey app signature requests and read-only completion checks.
- `honey submit ...` — optional exact-confirmation-gated handoff/submission.

## Request links v1

```text
honey request link <action> --from ACCOUNT [params] [--chain ID] [--expires SECONDS|ISO] [--app-url URL] [--json]
honey request check <link-or-payload> [--json]
```

| Action | Parameters |
| --- | --- |
| `proposal.create` | `--title TITLE --link URL --amount AMOUNT`. Use `0` for signaling. For funding, the signer is the beneficiary. |
| `conviction.support` | `--proposal ID --amount AMOUNT` |
| `conviction.withdraw` | `--proposal ID --amount AMOUNT` |
| `decision.vote` | `--vote ID --supports yes\|no` |

Specify a lowercase or checksummed signer address. Amounts are decimal strings
with up to 18 fractional digits. The chain defaults to Gnosis (100). The base
URL comes from `--app-url`, `HONEY_APP_URL`, or `https://preview.1hive.org` in
that order. The optional expiry accepts Unix seconds, an ISO date, or an ISO
timestamp with an explicit timezone.

The fragment has the form `/#/request/PAYLOAD`. The payload is unpadded
base64url of UTF-8 JSON and is limited to 2048 characters. It carries the
version, chain, expected account, optional expiry, action, and parameters. Honey
rebuilds the transaction in its existing preview flow and asks the member to
approve each required step.

- `link --json` returns `{link, payload, chatSummary, steps}`. Send the
  summary first and the link second. `steps` is an ordered array of approval
  descriptions. The app refreshes the proposal plan as the member progresses.
- `check --json` returns `{done, detail, txHash?}`. A valid check exits zero
  even when `done` is false. Invalid requests and failed reads exit one and
  report a plain message on stderr.
- Proposal links and completion checks read the DAO selected by
  `HONEY_SIGNER_MANIFEST` and the RPC for the request chain. Without a manifest,
  set `ONEHIVE_CONVICTION_VOTING` for Conviction requests or
  `ONEHIVE_DISPUTABLE_VOTING` for Decision checks. Proposal links also require
  `ONEHIVE_AGREEMENT`. Use the same contracts as the app. The link carries the
  chain ID, so the CLI relies on this configuration to select the DAO.
- Proposal creation matches a proposal event from the account with the same
  title. A withdrawal matches a single event from the account on that proposal
  for at least the requested amount. These matches include a transaction hash.
  Support checks the account's current stake against the requested minimum and
  a Decision check reads the account's current directly cast choice. Matching
  state or events may predate the link.

## Proposal forecast

`honey proposals forecast <id> --json` returns a core `OneHiveToolResult<HoneyProposalForecastOutput>` with projected current conviction, threshold progress, eventual conviction, and estimated pass time if current support remains unchanged.
