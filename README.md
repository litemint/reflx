# reflx.

**Prediction tournaments. Built on Stellar.**

Reflx is an open-source prediction tournament stack for integrating live predictions and competitive tournaments into your own application. It combines real-time markets, zero-knowledge-verified rankings and onchain prize distribution through Stellar smart contracts.

Much like [Twitch Predictions](https://help.twitch.tv/s/article/channel-points-predictions?language=en_US) add a new dimension of engagement to live streaming, Reflx enables you to build prediction experiences around whatever matters to your users.

**Economy-agnostic by design.** Use any currency for predictions, any Stellar token for prizes, and your own resolution logic through an extensible framework.

### No Wallet Required for Predictions

Bring your own users and economy. Participants are represented by opaque identifiers rather than wallet addresses. An Ed25519 attestation binds a participant to their receiving Stellar address **at claim time**.

## Live on Mainnet

### See it in action

Reflx powers **Predictions** in the Litemint App, bringing a new dimension of competition to the Litemint ecosystem.

Cyberbrawl players earn Flex Points through ranked play and various in-game activities, then use them to put their predictions to the test across Cyberbrawl, Stellar and beyond. They can enjoy friendly rivalry, climb the leaderboard and compete for prizes and a whole new set of bragging rights.

- Live tournament, play free as a guest: [reflx.ai](https://reflx.ai)
- Live tournament, Litemint account: [app.litemint.com/predictions](https://app.litemint.com/predictions)
- MCP server for AI clients: `https://reflx.ai/mcp` (see [MCP](#mcp))
  
| Network | Contract | ID |
| --- | --- | --- |
| Mainnet | host | [`CBBLCDTAN6YWGEUSIYOQFY5SZM4SNV24CR2GEFESXB522DFT5VP4P6RY`](https://stellar.expert/explorer/public/contract/CBBLCDTAN6YWGEUSIYOQFY5SZM4SNV24CR2GEFESXB522DFT5VP4P6RY) |
| Mainnet | resolver | [`CB7AQEM2SSQINL24LEUWPKRJXRIKUN3JYAQS2T5U3S2OCRU2UXQLP4CG`](https://stellar.expert/explorer/public/contract/CB7AQEM2SSQINL24LEUWPKRJXRIKUN3JYAQS2T5U3S2OCRU2UXQLP4CG) |

## How It Works

A Stellar smart contract commits the rules and every question, escrows the prize, locks each market at its deadline, verifies the final ranking with one zero-knowledge proof (Groth16) and pays every claim against a Poseidon results tree. A question can also resolve on its own from an onchain price feed (see [resolver](#contractsresolver)).

<p align="center"><img src="docs/tournament.svg" alt="How a tournament runs" width="609"></p>

Markets run in the engine, one fixed product market maker (FPMM) per question. Every action lands on the question's tape, and the tape's hash goes onchain at the deadline.

The tape of every question (participant, action, outcome, amount) is public through the engine, and the engine is open: anyone can replay a tape and recompute every result.

## Entry Fees

A tournament can start with terms: an entry price, a rake and a cut. Terms are set at start; only the price can change after.

| Function | Caller | What it does |
| --- | --- | --- |
| `start(..., terms)` | organizer | Optional `{ price, rake, cut }`, rake and cut in basis points. The prize can start at 0. |
| `buyin(tournament, player)` | player | Pays the price, once per wallet. The rake goes to the organizer, the rest joins the prize. |
| `reprice(tournament, price)` | organizer | Changes the price. At 0, entry is free. |
| `fund(tournament, from, amount)` | anyone | Adds to the prize. |

When the tournament ends, the cut of the prize goes to the organizer and claims are paid from the rest.

The engine does not gate entries. Your backend decides who is in and credits them with a grant.

## Resolver Contract

Resolution is extensible by design. The host contract never decides an outcome: each question names the only address allowed to resolve it, **an account or a contract**.

The resolver shipped here settles price questions from any feed exposing the [RedStone](https://redstone.finance) price feed interface on Stellar:

| Function | Caller | What it does |
| --- | --- | --- |
| `set(question, feed, bounds, age)` | admin | Binds a question to a feed contract, its price ranges and a maximum price age. Once per question. |
| `run(question)` | anyone | Reads the feed, finds the range the price falls in and calls `host.resolve` with that outcome. A stale price fails the call: it runs again once the feed is fresh, or the organizer cancels the question. |

## Circuits

One Groth16 proof (BN254) covers the whole ranking, and the host contract verifies it onchain.

- **Statement:** the results form a tree with the public `root`, they are sorted highest first, and they sum to the public `total`.
- **Tree:** leaf = `Poseidon(id, value)`, node = `Poseidon(left, leftSum, right, rightSum)`. Every node carries the sum of its subtree, and the contract recomputes the same hashes onchain for each claim.
- **Size:** `Ranking(9)` holds 512 participants per tournament, at about 665 constraints each.
- **Setup:** the public Hermez powers of tau; the verification key is in `circuits/ranking_vkey.json`. The key published here is the one the mainnet host is built with; `npm run setup` makes new keys for a deployment of your own.

## How to run

Requirements: Rust with the `wasm32v1-none` target, Stellar CLI 30, Node 22, circom 2.2.

No database to install: the engine stores its state in SQLite, built into Node. Prefer Redis, MySQL or anything else? A store is one class with three methods (`get`, `set`, `all`), see `engine/store.js`.

```bash
# keys and contracts
(cd circuits && npm install && npm run setup)
stellar contract build --package host
stellar contract build --package resolver

# two funded testnet accounts (organizer, prize receiver), and the two contracts
stellar keys generate reflx --network testnet --fund
stellar keys generate reflx-receiver --network testnet --fund
HOST=$(stellar contract deploy --wasm target/wasm32v1-none/release/host.wasm --source reflx --network testnet -- --admin reflx)
RESOLVER=$(stellar contract deploy --wasm target/wasm32v1-none/release/resolver.wasm --source reflx --network testnet -- --admin reflx --host $HOST)

# one whole tournament
cd engine && npm install
HOST=$HOST RESOLVER=$RESOLVER RECEIVER=$(stellar keys address reflx-receiver) ORGANIZER_SECRET=$(stellar keys secret reflx) ATTESTOR_SECRET=$(stellar keys secret reflx) npm run tournament
```

The last command plays a whole tournament on testnet in about 4 minutes: three questions (one answered by RedStone's BTC/USD feed, one by the organizer, one canceled), the ranking proof verified onchain, and the first place's claim.

### Tests

```bash
stellar contract build --package host
stellar contract build --package resolver
cargo test

cd circuits && npm run vectors
cd ../engine && npm test
```

### Engine

```bash
cd engine
cp .env.example .env
node --env-file=.env index.js
```

| Setting | What it is |
| --- | --- |
| `RPC`, `PASSPHRASE`, `FEE` | Stellar network |
| `HOST`, `RESOLVER` | Contract IDs |
| `ORGANIZER_SECRET` | Signs every contract call and funds the prize |
| `ATTESTOR_SECRET` | Signs claim attestation |
| `KEY` | Secret your backend sends with every request |
| `PORT`, `ADDRESS` | HTTP routes |
| `STORE` | Database file |

### MCP

A [Model Context Protocol](https://modelcontextprotocol.io/) server exposes the engine's public reads to AI clients (Claude, Cursor, VS Code) over **STDIO** or **HTTP**. Read-only, no key.

```bash
cd engine
npm run mcp
```

`Claude` config file (stdio transport)

```json
{
  "mcpServers": {
    "reflx": {
      "command": "node",
      "args": ["path/to/engine/mcp.js"],
      "env": {
        "MCP_STDIO": "1",
        "MCP_URL": "http://127.0.0.1:3010"
      }
    }
  }
}
```

## License

MIT. Copyright (c) 2026 LITEMINT LLC.
