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

Transaction actions return unsigned previews. Review the sender, target and
simulation before supplying the exact confirmation phrase to `honey submit`. The signer checks the request
again and verifies mined receipts. See the [CLI contract](docs/CLI_CONTRACT.md)
and [signing boundary](docs/SIGNING_BOUNDARY.md).

To open the preview desk with synthetic data, run
`node --import tsx examples/governance/preview.ts` from the checkout and open the
printed loopback URL. See the [desk guide](docs/LOCAL_WEB.md) for profile setup.

The [contributor guide](.honey) lists checks and [the changelog](CHANGELOG.md)
records command removals. Report vulnerabilities through the
[security policy](SECURITY.md).
