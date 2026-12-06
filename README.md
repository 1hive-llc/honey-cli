# Honey CLI

Honey CLI reads Honey governance and dispute state, builds unsigned transaction
previews, and hands confirmed requests to an approved signer. It uses the Honey
SDK for protocol operations and includes a standalone, preview-only browser desk.

## Start here

- **See it running:** [preview.1hive.org](https://preview.1hive.org) is the Honey app on a test DAO. It uses DEMOHNY, a test token with no value. Wallets that held HNY on 28 November 2026 received some; if yours didn't, ask in the 1Hive Discord.
- **Using an agent?** Point it at this repository and have it read [`.honey`](.honey) first. It lists the commands, checks and rules for working here.
- **Found a problem or have an idea?** [Open an issue](https://github.com/1hive-llc/honey-cli/issues/new/choose) in this repository. Bugs, confusing wording and ideas are all welcome.
- **Want to change something?** Read [CONTRIBUTING.md](CONTRIBUTING.md). A pull request merges once CI passes. Changes to the signer, keystore and repository rules also need a maintainer review (see [CODEOWNERS](.github/CODEOWNERS)).

## Install

Use Node 22 or later. The SDK is pinned to a Git tag of
[`1hive-llc/honey-sdk`](https://github.com/1hive-llc/honey-sdk).

```sh
npm ci --ignore-scripts
node bin/honey.mjs --help
node bin/honey-signer.mjs --help
```

Install a tarball built with `npm pack` to use the `honey`, `honey-signer` and
`honey-web` commands from another directory.

## Use Honey

```sh
honey proposals list --limit 5 --json
honey decisions show 0 --chain 100 --json
honey disputes status --proposal 21 --chain 100 --json
honey token quote --side buy --input 1 --json
```

Set RPC and index endpoints as needed using the [starter settings](.env.example)
and [advanced settings](.env.advanced.example). For a reviewed deployment index,
set `HONEY_SUBGRAPH_URL` and use `honey proposals list --page N --chain ID
--manifest PATH`. For governance previews, pass `--manifest PATH` or set
`HONEY_SIGNER_MANIFEST` to use the deployment's Conviction Voting, Agreement,
Decision Voting and HNY addresses. The manifest also supplies the chain when
`--chain` is omitted. Explicit `ONEHIVE_*` address overrides take
precedence. Without either setting, previews use the production addresses by
default. Use the same deployment when preparing Agreement acceptance and
submitting a preview.

### Ask someone to sign

Use a request link when a member needs to sign. Post the `chatSummary` in
chat, then the `link`. The member opens Honey, connects the requested account,
reviews the action in the app, and approves each step in their own wallet.

```sh
honey request link decision.vote --from ACCOUNT --vote 3 --supports yes --json
honey request link conviction.support --from ACCOUNT --proposal 7 --amount 2.5
honey request link conviction.withdraw --from ACCOUNT --proposal 7 --amount 1
honey request link proposal.create --from ACCOUNT --title "A signaling proposal" --link https://example.org/forum/1 --amount 0
honey request check 'LINK_OR_PAYLOAD' --json
```

Links default to chain 100 and `https://preview.1hive.org`. Use `--app-url URL`
or `HONEY_APP_URL` for another app, `--chain ID` for its chain, and
`--expires SECONDS_OR_ISO` to set a deadline. Amounts are in token units.

Proposal links show the approvals expected from the account's current Agreement
and collateral position. For these reads and for `request check`, configure
the RPC and set `HONEY_SIGNER_MANIFEST` to the same DAO used by the app. You can
also set the relevant contract addresses explicitly. The
[CLI contract](docs/CLI_CONTRACT.md#request-links-v1) lists the settings and what
each completion check can establish.

Use `honey submit` for an optional signer handoff from an unsigned transaction
preview. Review the sender, target, and simulation before supplying the exact
confirmation phrase. See the [signing boundary](docs/SIGNING_BOUNDARY.md).

### Agreement collateral

Before creating a proposal or Decision vote, check the Agreement collateral for
the sender. The default app is `conviction`. Use `--app decision` for Decision Voting.

```sh
honey disputes collateral --from ACCOUNT --app conviction --chain 100 --manifest PATH
honey disputes collateral --from ACCOUNT --app conviction --chain 100 --manifest PATH --prepare --json > collateral.json
```

The JSON report includes the wallet balance and collateral shortfalls in token units.
`--prepare` includes one unsigned preview per required step, in order. In JSON,
each entry in `data.previews` can be saved as a separate submit preview. Use the
same manifest, accept the current Agreement if prompted, and wait for each step
to confirm before submitting the next. Submit checks the live shortfall again.

### Optional WalletConnect handoff

1. Run `honey walletconnect pair --wait` and have the person approve the pairing
   in their wallet. Use `honey walletconnect sessions` to list sessions.
2. Before running `submit`, paste the preview's `walletCheck.chatSummary` into
   chat and wait for the person's approval. For example:

   > Approve token spending. Please approve before I send the request to your
   > wallet. Gnosis (chain 100), ERC20 address ending 5555, approve (0x095ea7b3),
   > value 0 xDAI. Token amount 1.25 HNY. Spender
   > 0x3333333333333333333333333333333333333333. Your wallet should show the
   > same address and code. Reject the request if they differ.

3. After they approve in chat, run
   `honey submit preview.json --manifest PATH --confirm "EXACT PHRASE" --walletconnect`.
   The person can use the wallet's raw-data view to verify the first four bytes.

Use `honey walletconnect disconnect --topic TOPIC` to remove one session, or
`honey walletconnect disconnect` to remove all sessions.

To open the preview desk with synthetic data, run
`node --import tsx examples/governance/preview.ts` from the checkout and open the
printed loopback URL. See the [desk guide](docs/LOCAL_WEB.md) for profile setup.

The [contributor guide](.honey) lists checks and [the changelog](CHANGELOG.md)
records command removals. Report vulnerabilities through the
[security policy](SECURITY.md).
