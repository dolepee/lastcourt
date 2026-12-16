# Last Court

**One cancelled padel court. Two groups of four. One atomic Stellar transaction decides who gets it. The losing group pays nothing.**

Live demo (Stellar testnet): **https://lastcourt-five.vercel.app**  
Repository: **https://github.com/dolepee/lastcourt**

> Everything here runs on **Stellar testnet** with free test XLM that is worth nothing. No mainnet keys, no real money, no investment product.

---

## The problem

A padel club cancels a court for an evening session. The venue wants to fill it, and players want the slot — but a court booking needs **four players paying together**. Today that means one captain fronts the money, chases four friends for Venmo/cash, and eats the loss when one drops out. Meanwhile the venue has no simple way to release a cancelled slot to *competing* groups without double-booking it or handling refunds.

Last Court turns a released court into a **single-use on-chain lock** that any group of four can race for. The first group to assemble four player-signed payments in one atomic Stellar transaction wins the court and pays the venue directly. Everyone else is rolled back by the Stellar ledger — no charge, no refund flow, no custody.

## What happens on-chain

There is **no Soroban contract** and no custom token. The whole mechanism is Stellar Classic transactions and a native XLM claimable balance.

### 1. The venue releases a slot

The server's **claim agent** account creates a **1-stroop (`0.0000001 XLM`) claimable balance** whose only claimant is the claim agent itself. That balance is the slot lock.

The lock transaction carries a hash memo committing to the canonical terms of the slot:

```json
{"v":1,"slotId":"…","venue":"G…","court":"Court 2","startsAt":"2026-12-17T18:30:00.000Z","priceStroops":120000000,"asset":"native","balanceId":"00000000…"}
```

The memo is `SHA-256` of that exact JSON (fixed key order). Because the claimable balance ID is derived from the lock transaction, the server first builds a probe transaction at the same sequence to learn the balance ID, hashes the terms including that ID, then builds the real lock transaction with the memo.

The venue also opens two independent lanes, **Group A** and **Group B**. Each group is assigned its own deterministic **fee channel** account (derived from `CHANNEL_MASTER_SECRET` via HMAC-SHA256), so the two groups never contend for the same source-account sequence number.

### 2. Four players fill a group lane

Each player joins with their own Stellar testnet address — either a burner wallet generated and held in their browser, or their own Freighter wallet on testnet. No captain fronts the money.

When the fourth seat fills, the server builds one unsigned **atomic transaction** for that group:

| Op | Source | Operation |
|----|--------|-----------|
| 0 | claim agent | `ClaimClaimableBalance` for the slot's 1-stroop lock |
| 1–4 | each player (seat 0–3) | `Payment` of `price` XLM directly to the venue address |

- Transaction source: that group's fee channel (so a failed race never touches a player's account for fees).
- Memo: the same terms hash as the lock.
- Timebounds: `maxTime = build time + 20 minutes`; the transaction cannot land after its signing window.
- Fee: a capped per-operation fee times five operations.

Each player signs **client-side** (burner key in browser or Freighter prompt) and posts the signed XDR. The server verifies that the transaction hash matches the stored attempt and that the signature is a valid Ed25519 signature from the seat's address over that exact hash. It stores only the 64-byte signature.

### 3. The race

Once all four valid signatures are collected, the server adds the fee-channel signature and the claim-agent signature (needed for op 0) and submits the transaction to Stellar testnet. Both groups may submit at any time; in the scripted demo both are sent at the same instant.

**Exactly one group can win**, because op 0 of every group transaction tries to claim the same claimable balance:

- **Winning transaction:** applies atomically. The claim consumes the lock, the four player-sourced payments transfer `4 × price` directly to the venue, and the 1 stroop returns to the claim agent. The venue receives exactly four shares and nothing else.
- **Losing transaction:** op 0 fails with `op_does_not_exist`. Stellar rolls back the entire transaction (`tx_failed`). No player payment is applied, no player is debited, and the fee is paid only by that group's fee channel. There is no refund step because there is nothing to refund.
- **Underfunded player:** fails with `op_underfunded`; the whole transaction rolls back, the lock remains unclaimed, and the other group can still win. The UI points at the specific seat and offers a free test-XLM top-up before a fresh checkout is signed.
- **Expired signatures / tampered transaction:** rejected (`tx_too_late`, `tx_bad_auth`); the lock remains unclaimed.
- **Uncertain network response:** the server reconciles by transaction hash against Horizon; re-sending the same signed transaction is idempotent and can never charge twice.
- **Lost response after a loser sees `op_does_not_exist`:** the server reconstructs the winner from Horizon by finding the transaction that claimed the lock, so the board cannot get stuck.

All amounts are integer stroops internally; no floating-point money math.

## Live deployment & testnet receipts

**App:** https://lastcourt-five.vercel.app  
**Health check:** https://lastcourt-five.vercel.app/api/health (`network: testnet`, `storage: blob`)  
**Demo race:** https://lastcourt-five.vercel.app/demo

<!-- LIVE_EVIDENCE_START -->
Recorded against the live production deployment on **Stellar testnet**, 2026-12-16 (all hashes verifiable on any testnet Horizon, e.g. `https://horizon-testnet.stellar.org/transactions/<hash>`):

| What | Slot | Transaction | Ledger | Result |
|------|------|-------------|--------|--------|
| Lock created for the **open slot** visitors can still join | [`818981d0f8`](https://lastcourt-five.vercel.app/slots/818981d0f8) | [`8f362eaa…c9ed6c`](https://horizon-testnet.stellar.org/transactions/8f362eaa080976226b56c6c863bd56b67e29f2f5297a4f8b181e81dc0bc9ed6c) | 6283312 | 1-stroop lock, Group A 1/4 (Tobi), Group B 1/4 (Zainab) |
| **Demo race** winner (Group A) | [`8556707a3f`](https://lastcourt-five.vercel.app/slots/8556707a3f) | [`bcb8bb18…3df4d`](https://horizon-testnet.stellar.org/transactions/bcb8bb18bde090217b4a774bb5b89022d02f1d840f423c2275b5d9528ce3df4d) | 6283310 | 5 ops applied: lock claimed, 4 players paid 12 XLM each to venue |
| Demo race loser (Group B) | [`8556707a3f`](https://lastcourt-five.vercel.app/slots/8556707a3f/g/B) | [`3fd1a351…2372e`](https://horizon-testnet.stellar.org/transactions/3fd1a351186fd5878ebf194fb495f4ac4fdd25044a28610c8ab02ea89862372e) | failed | `tx_failed` / `op_does_not_exist` on the claim — 0 XLM charged to Group B |
| **Production e2e** lock | [`334616f64f`](https://lastcourt-five.vercel.app/slots/334616f64f) | [`eaa694f4…9b0d`](https://horizon-testnet.stellar.org/transactions/eaa694f4e586133a8a7bc8ff754320c43461e038f799a93a006354969cce9b0d) | 6283334 | 1 stroop, sole claimant = claim agent, hash memo = terms hash |
| Production e2e winner (Group A) | [`334616f64f`](https://lastcourt-five.vercel.app/slots/334616f64f/g/A) | [`1df4b910…80afc`](https://horizon-testnet.stellar.org/transactions/1df4b910ebd67de26f7feb4bda4a5a7a89ee692d69b7117856a0e085b8780afc) | 6283353 | 5 ops applied; Group B raced simultaneously and was settled `not_submitted` |

Production e2e assertions that passed (`scripts/e2e-local.mjs`): lock verified on Horizon (amount, sole claimant, memo); both unsigned checkouts verified (claim + 4 direct payments + terms memo + timebounds); forged and wrong-seat signatures rejected (400 `invalid_signature`) with state unchanged; concurrent fourth signatures produced one winner and one clean loss; exact testnet balance deltas — **4 winning players −12 XLM each, 4 losing players 0, venue +48 XLM, claim agent +1 stroop**; lock balance gone (`404`).

The local end-to-end run additionally exercises the case where **both** fully signed transactions reach Horizon: Group A won in ledger 6283058 ([`9301e2d7…68e3`](https://horizon-testnet.stellar.org/transactions/9301e2d707a0962641c0ab5170e7bea8c1ff3a21b8badf7a7a20e61442f368e3)) and Group B's transaction was included and rejected `op_does_not_exist` in ledger 6283058's race ([`efcee63a…4ff4`](https://horizon-testnet.stellar.org/transactions/efcee63a29296b28c1d0da71f77c37cdcd7c71215363af4d679c482f52994ff4)) — with the same exact balance assertions.

Open-slot details: lock balance `00000000c805ec2ae4e7941175fa8d407ea1c4cf7e2f5b024c8a354e1cff438727913b14`, terms hash `f0a3ddd0dc28f5a802d6c29eb22cbeebdf335cd55ffaedb54ad941bed9296830`; the slot is a live testnet lock you can still race for until it settles.

The original protocol spike evidence (race, reversed order, underfunded rollback, expiry, tampered amount, duplicate replay) is in `spike/spike-evidence.json` locally; see `spike/README.md`.
<!-- LIVE_EVIDENCE_END -->

The production deployment uses a private **Vercel Blob** store for slot/group state (ETag conditional writes for optimistic concurrency across serverless instances); local development uses JSON files under `.data/`. Test XLM funding on the public deployment comes from Stellar Friendbot with a small server-side testnet funder as fallback.

## Try it in 60 seconds (no wallet install needed)

1. Open **https://lastcourt-five.vercel.app/demo** and press **Run the live race**. The server creates a real testnet slot, fills two groups of four with eight distinct testnet keys, collects eight real signatures, submits both fully signed transactions at once, and shows the winning and losing transaction hashes. One group wins; the other is rolled back and charged 0.
2. Open the seeded open slot from the homepage court board. It already has players in both lanes.
3. Open a lane with an open seat and take it with **New test wallet** — the browser creates a burner keypair, funds it with free test XLM from Friendbot, and takes the seat.
4. On the same device, use **Add another test player in this browser** until all four seats are filled. Each seat gets its own separate wallet and address.
5. Sign once for each seat (the demo can hold several seats in one browser). When the fourth signature arrives, the checkout is submitted automatically. If the other group already won, the page shows the rollback receipt: **0 XLM charged**.
6. To play both sides, open the other lane in a second browser profile and race it, or publish a fresh slot from **/slots/new** using any funded testnet address as the venue payout address.

Every screen labels test XLM as free test money worth nothing. Nothing here is a wallet, bank, escrow, or investment product.

## Run it locally

Requirements: Node.js 20.9+ (developed on Node 26, npm 11) and outbound HTTPS access to Stellar testnet Horizon and Friendbot. No database or Docker is required.

```bash
git clone https://github.com/dolepee/lastcourt.git
cd lastcourt
npm install

# 1. Generate local testnet-only server keys (.env.local, mode 600)
node scripts/bootstrap-env.mjs

# 2. Check Horizon/Friendbot and fund the server's testnet accounts
npm run setup:testnet

# 3. Build and run the production server
npm run build
npm start            # http://localhost:3000
```

For development with hot reload, `npm run dev` works on a normal machine (Turbopack). `npm start` after `npm run build` is the most deterministic path.

Optional — populate the board with live testnet proof and test data:

```bash
# Run one live race and create an open slot with one player in each lane
npm run seed -- --base=http://localhost:3000

# Full API + on-chain end-to-end test (winner, loser rollback, forged signature rejection, balances)
npm run e2e -- --base=http://localhost:3000 --out=.data/e2e-evidence.json
```

The seed and e2e scripts print transaction hashes and write a JSON summary locally. All keys created by the scripts are testnet-only.

### Environment variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `CLAIM_AGENT_SECRET` | yes | Server-held testnet key that owns every slot lock's claimable balance. Claims op 0 and receives the 1 stroop back; never receives player payments. |
| `CHANNEL_MASTER_SECRET` | yes | Derives one testnet fee-channel key per group via HMAC-SHA256. Pays network fees only; never receives player payments. |
| `FUNDER_SECRET` | recommended | Testnet account used to create/fund accounts when Friendbot is unavailable and to send 200 test XLM top-ups. Funded by Friendbot on first use. |
| `DEMO_MASTER_SECRET` | optional | Enables the scripted live race at `/demo` by deriving nine testnet demo actors (venue + 8 players). Leave empty to disable `/api/demo/race`. |
| `HORIZON_URL` | no | Defaults to `https://horizon-testnet.stellar.org`. |
| `FRIEND_URL` | no | Defaults to `https://friendbot.stellar.org`. |
| `BLOB_READ_WRITE_TOKEN` | production | Private Vercel Blob store token. When absent, the app stores JSON documents in `.data/` on the local filesystem. |
| `STORAGE` | no | Set to `file` to force local file storage even when a Blob token exists. |
| `LASTCOURT_DATA_DIR` | no | Override the local file-store directory (default `.data`). |

`scripts/bootstrap-env.mjs` writes `.env.local` with fresh testnet-only keys. `.env.local` is git-ignored; never reuse these keys on mainnet.

### Deploying to Vercel

1. Create a Vercel project for the repo (Next.js framework preset; Node 20.9+).
2. Create a **private** Vercel Blob store and connect it to the project in production/preview/development so `BLOB_READ_WRITE_TOKEN` is injected.
3. Set `CLAIM_AGENT_SECRET`, `CHANNEL_MASTER_SECRET`, `FUNDER_SECRET`, and optionally `DEMO_MASTER_SECRET` (fresh random Stellar secret keys; testnet only).
4. Deploy, then verify `https://<your-domain>/api/health` reports `"storage":"blob"`.
5. Optionally run `npm run seed -- --base=https://<your-domain>` and `npm run e2e -- --base=https://<your-domain>` to create live on-chain proof.

No build-time secrets are needed. The app has no database migrations: slot documents are created under the prefix `lastcourt/v1/slots/` in Blob or `.data/slots/` locally.

## Tests and verification

```bash
npm test            # Vitest unit tests: XLM/stroop math, terms hash, lock/group tx builders, signature checks
npm run typecheck   # TypeScript, no emit
npm run build       # Next.js production build
npm run e2e -- --base=http://localhost:3000
```

The unit tests cover:

- exact XLM ↔ stroop parsing/formatting with 7-decimal Stellar precision and malformed-input rejection;
- canonical terms hashing with fixed key order;
- lock transaction construction: 1-stroop claimable balance, claim agent as sole claimant, memo equals terms hash, balance ID derivation stable across probe and final transaction;
- group transaction construction: 5 operations (claim sourced by claim agent, four player-sourced payments to the venue), channel as transaction source, timebounds, memo;
- signature extraction and rejection of forged/wrong-seat/tampered signatures;
- transaction assembly with all four player signatures plus channel and claim-agent signatures, hash stability.

The API/on-chain end-to-end script (`scripts/e2e-local.mjs`) exercises a running instance against Stellar testnet and asserts on Horizon state:

1. publishes a new slot and verifies the lock transaction and 1-stroop claimable balance on Horizon, including the terms-hash memo;
2. funds and joins eight fresh testnet seat wallets (four per group);
3. inspects both unsigned checkouts (same lock, four player-sourced payments to the venue, same terms memo);
4. rejects a forged signature and a signature from the wrong seat;
5. records 3 + 3 signatures, then submits both fourth signatures concurrently;
6. waits for settlement and verifies exactly one winning transaction and one losing transaction on Horizon;
7. decodes the losing `result_xdr` and asserts `tx_failed` with `op_does_not_exist` on the claim operation;
8. asserts exact balance deltas: each winning player `−price`, each losing player `0`, venue `+4 × price`, claim agent `+1 stroop`;
9. asserts the lock claimable balance is gone (`404`) and the losing transaction's players were never debited.

`spike/` contains the original standalone protocol spike (`race.mjs`) that first proved the multi-source atomic race on testnet, including reversed order, underfunded, expired, tampered, and duplicate-replay scenarios. See `spike/README.md` for how it differs from the app (the spike used the venue as claimant; the app uses a dedicated claim agent so the venue receives exactly four shares).

## Architecture

```
app/
  page.tsx                         Court board (home) with live slots and race receipts
  slots/new/page.tsx               Publish a released slot
  slots/[id]/page.tsx              Public slot board and lane links
  slots/[id]/g/[group]/page.tsx    Group room: seats, join, checkout, sign, send, receipts
  demo/page.tsx                    Scripted live race
  api/                             JSON API routes (slots, groups, join, sign, submit, refresh, demo, testnet fund/balances, health)
components/                        Server and client UI (CourtDiagram, MatchBoard, GroupRoom, receipts, forms)
lib/stellar/
  accounts.ts                      Server keys, per-group fee channel derivation, Friendbot/funder funding
  tx.ts                            Lock tx, group tx, signature verification, final assembly
  terms.ts                         Canonical terms JSON + SHA-256 memo
  network.ts                       Horizon helpers, retries, submit reconciliation, claiming-tx lookup
lib/server/
  slots.ts                         Slot/group state machine: create, join, sign, submit, reconcile, demo race
  store.ts                         StorageAdapter + in-process key lock + optimistic retry
  blob-store.ts                    Private Vercel Blob adapter with ETag conditional writes
  file-store.ts                    Local JSON file adapter
  http.ts, errors.ts               API responses and typed errors
lib/client/
  wallets.ts                       Browser burner wallets, Freighter connector, client-side signing
  api.ts                           Fetch wrapper with typed API errors
lib/shared/                        Types, stroop math, formatting, seat-state derivation
scripts/                           bootstrap-env, setup-testnet, seed, e2e-local
tests/                             Vitest unit tests
spike/                             Original standalone testnet protocol spike
DESIGN.md                          Design tokens and interface rules
```

### Slot and group state machine

- Slot: `open` → `settled`.
- Group: `collecting` (seats filling, then signatures) → `ready` (all four signatures collected, waiting to send) → `submitting` → `won` or `lost`; a rejected/retryable transaction resets the group to `collecting` with `lastError` and a freshly built checkout.
- Group loss reasons: `slot_taken` (with a real failed transaction hash and `op_does_not_exist`) or `not_submitted` (closed when the other group won first; no player was charged).
- Signing window is 20 minutes; an expired attempt is rebuilt with a fresh sequence/timebounds and all four seats re-sign. A stale `submitting` claim (over 30 seconds) is retried by public reads; the same signed transaction is safe to resubmit.
- Every state mutation on a slot is an optimistic read-modify-write with ETag `ifMatch` in Blob (or `ConflictError` + retry in files), wrapped by an in-process key lock. Concurrent requests from different serverless instances cannot silently overwrite each other.

### API summary

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/health` | Network, storage kind, demo availability. |
| `GET` | `/api/slots` | Recent slots (most recent first). |
| `POST` | `/api/slots` | Validate terms, create the 1-stroop lock on testnet, open lanes A and B. |
| `GET` | `/api/slots/[id]` | Slot with bounded self-healing (retries stale/ready submits, reconciles consumed locks). |
| `POST` | `/api/slots/[id]/groups` | Create a missing lane (`A` or `B`). |
| `POST` | `/api/slots/[id]/groups/[group]/join` | Take the next open seat with a name and a Stellar address; builds the checkout when the 4th seat is filled. |
| `POST` | `/api/slots/[id]/groups/[group]/refresh` | Rebuild an expired/missing checkout with fresh timebounds. |
| `POST` | `/api/slots/[id]/groups/[group]/sign` | Verify a seat's signature for the current checkout, store it, auto-submit when all four are present. |
| `POST` | `/api/slots/[id]/groups/[group]/submit` | Send a fully signed checkout (or retry a ready one). |
| `POST` | `/api/demo/race` | Scripted live race using the same service functions (rate-limited). |
| `POST` | `/api/testnet/fund` | Fund a new testnet address via Friendbot/funder, or top up an existing one with 200 test XLM. |
| `GET` | `/api/testnet/balances?addresses=…` | Batch-read native balances for up to 12 addresses from Horizon. |

## Security and trust model

- **Testnet only.** Network passphrase is fixed to `Test SDF Network ; September 2015`; money is free test XLM worth nothing.
- **No player funds are ever held by the server.** Player payments are sourced directly from each player's account to the venue address inside the atomic transaction. The claim agent and fee channels never receive player shares.
- **Signatures are verified server-side.** The server checks the transaction hash, the seat address, and the Ed25519 signature over the exact unsigned transaction hash before storing a signature. The client cannot change the venue, amount, memo, or operations because any change alters the transaction hash.
- **Terms are bound on-chain.** The lock memo and every group checkout memo contain the SHA-256 of the canonical terms, including the balance ID, venue address, court, start time, price, and slot ID.
- **Burner keys stay in the browser.** New test wallets are generated client-side and stored only in `localStorage`; their secrets are never sent to the server. Freighter signs through the extension. The demo actor keys and server keys are derived from environment secrets and never sent to clients.
- **No secrets in the repo.** `.env.local`, data files, and SPIKE generated keys are git-ignored. `.env.example` documents the variables without values.
- **Bounded inputs.** Slot creation validates venue/court lengths, start time (future, within 180 days), price (0.1–1,000 XLM, up to 7 decimals), and Stellar public keys. Notes are capped at 240 characters. Join names are 1–24 characters. Funding and demo endpoints are rate-limited per process.
- **Known limits.** The app is a hackathon prototype on testnet: there is no mainnet deployment, no venue authentication/KYC, no production-grade distributed rate limiting (limits are per serverless instance), and no fiat on/off-ramp. Live state depends on the Vercel Blob store's availability. Stellar testnet Friendbot can be rate-limited; the deploy includes a small funder fallback for that case. This is not financial or legal advice, and no real-money use is intended.

## License

MIT — see [LICENSE](LICENSE).
