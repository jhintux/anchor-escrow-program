## Anchor Escrow Program

An Anchor program that implements a token escrow: a maker deposits token A and specifies how much of token B they want in exchange; a taker can fulfill the trade by sending token B and receiving token A, or the maker can refund and get token A back.

### Program instructions

The program exposes three instructions (see `programs/anchor-escrow-program/src/instructions/`):

| Instruction | Description |
|-------------|-------------|
| **`make`** | Creates an escrow: the maker deposits an amount of token A (mint_a) into a vault and specifies the amount of token B (mint_b) they want to receive. Initializes an `Escrow` PDA (seeds: `escrow`, maker pubkey, seed) and a vault ATA that holds the deposited token A. |
| **`take`** | Fulfills the escrow: the taker receives the deposited token A from the vault into their ATA and sends the agreed amount of token B to the maker’s ATA. The escrow account is closed to the maker and the vault is closed (lamports/rent to maker). |
| **`refund`** | Cancels the escrow: the maker gets all token A back from the vault. The escrow account is closed to the maker and the vault is closed. |

### Capture of tests running

![Tests of the Escrow program](./assets/tests_pass.png)
