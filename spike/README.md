# Protocol spike

`race.mjs` is the original standalone Stellar testnet spike that proved the core
mechanism before the app was built: a 1-stroop claimable balance can act as a
single-use slot lock when it is claimed inside the same atomic transaction as
four player-sourced payments.

It runs six scenarios against Stellar testnet:

1. Two groups race from the same lock: exactly one wins, losers are not debited.
2. Reversed submission order: the other group wins.
3. One player is underfunded: the whole transaction fails `op_underfunded`, the
   lock stays available, and the other group can still win.
4. An expired transaction is rejected `tx_too_late`; a fresh one succeeds.
5. A tampered amount is rejected `tx_bad_auth`; the lock stays.
6. Replaying a winning transaction is idempotent.

Run it with `node race.mjs` (requires six funded testnet actors and a funded
venue). It uses the local gateway URLs `http://127.0.0.1:18081` / `18082`; edit
the constants at the top to point at public testnet Horizon and Friendbot.

## Relationship to the app

The spike used the venue as the claimable-balance claimant, so the venue
received the four shares **plus** the 1-stroop lock when it won. The production
app refines this: the lock's sole claimant is a dedicated server-held **claim
agent** that is separate from the venue. The claim agent claims the lock and
gets the 1 stroop back; the venue receives exactly four direct player shares
and nothing else. The app never uses a Soroban contract; the mechanism is
Stellar Classic transactions and claimable balances.

`spike-evidence.json`, `spike-keys.json`, and `spike-run.log` are generated
locally and git-ignored.
