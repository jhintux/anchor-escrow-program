import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { AnchorEscrowProgram } from "../target/types/anchor_escrow_program";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createMint,
  getAssociatedTokenAddressSync,
  mintTo,
  TOKEN_PROGRAM_ID,
  transfer,
} from "@solana/spl-token";
import { ASSOCIATED_PROGRAM_ID } from "@coral-xyz/anchor/dist/cjs/utils/token";
import { expect } from "chai";

describe("anchor-escrow-program", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace
    .anchorEscrowProgram as Program<AnchorEscrowProgram>;

  const maker = provider.wallet.publicKey;
  const taker = anchor.web3.Keypair.generate();

  let mintA: anchor.web3.PublicKey;
  let mintB: anchor.web3.PublicKey;
  let makerAtaA: anchor.web3.PublicKey;
  let takerAtaB: anchor.web3.PublicKey;
  let makerAtaB: anchor.web3.PublicKey;
  let takerAtaA: anchor.web3.PublicKey;

  let escrowPda: anchor.web3.PublicKey;
  let escrowBump: number;
  let vault: anchor.web3.PublicKey;

  const depositAmount = 100;
  const receiveAmount = 200;

  before(async () => {
    await provider.connection.requestAirdrop(
      taker.publicKey,
      10 * anchor.web3.LAMPORTS_PER_SOL,
    );

    mintA = await createMint(
      provider.connection,
      provider.wallet.payer,
      maker,
      null,
      0,
    );

    mintB = await createMint(
      provider.connection,
      provider.wallet.payer,
      taker.publicKey,
      null,
      0,
    );

    makerAtaA = getAssociatedTokenAddressSync(mintA, maker);
    const makerAtaATx = new anchor.web3.Transaction().add(
      createAssociatedTokenAccountInstruction(
        provider.wallet.publicKey,
        makerAtaA,
        maker,
        mintA,
      ),
    );
    await provider.sendAndConfirm(makerAtaATx);
    // Mint enough mintA for all tests (multiple make/deposit calls across suite)
    await mintTo(
      provider.connection,
      provider.wallet.payer,
      mintA,
      makerAtaA,
      provider.wallet.payer,
      depositAmount * 10,
    );

    takerAtaB = getAssociatedTokenAddressSync(mintB, taker.publicKey);
    const takerAtaBTx = new anchor.web3.Transaction().add(
      createAssociatedTokenAccountInstruction(
        taker.publicKey,
        takerAtaB,
        taker.publicKey,
        mintB,
      ),
    );
    await provider.sendAndConfirm(takerAtaBTx, [taker]);
    await mintTo(
      provider.connection,
      taker,
      mintB,
      takerAtaB,
      taker,
      receiveAmount * 2,
    );
  });

  it("Makes the escrow", async () => {
    const seed = new anchor.BN(111);
    [escrowPda, escrowBump] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        maker.toBuffer(),
        seed.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    vault = getAssociatedTokenAddressSync(mintA, escrowPda, true);

    await program.methods
      .make(seed, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
      .accountsStrict({
        maker,
        mintA,
        mintB,
        makerAtaA,
        escrow: escrowPda,
        vault,
        associatedTokenProgram: ASSOCIATED_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    const makeAcc = await program.account.escrow.fetch(escrowPda);
    expect(makeAcc.bump).to.equal(escrowBump);
    expect(makeAcc.seed.toString()).to.equal(seed.toString());
  });

  it("Makes and refunds the escrow", async () => {
    const seed1 = new anchor.BN(1111);
    [escrowPda, escrowBump] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        maker.toBuffer(),
        seed1.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    vault = getAssociatedTokenAddressSync(mintA, escrowPda, true);

    // Make
    await program.methods
      .make(seed1, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
      .accountsStrict({
        maker: maker,
        mintA: mintA,
        mintB: mintB,
        makerAtaA: makerAtaA,
        escrow: escrowPda,
        vault: vault,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    const escrowAccount = await program.account.escrow.fetch(escrowPda);
    expect(escrowAccount.maker.toBase58()).to.equal(maker.toBase58());
    expect(escrowAccount.mintA.toBase58()).to.equal(mintA.toBase58());
    expect(escrowAccount.mintB.toBase58()).to.equal(mintB.toBase58());
    expect(escrowAccount.receive.toNumber()).to.equal(receiveAmount);
    expect(escrowAccount.bump).to.equal(escrowBump);

    const vaultBalance = (
      await provider.connection.getTokenAccountBalance(vault)
    ).value.uiAmount;
    expect(vaultBalance).to.equal(depositAmount);

    // Refund
    await program.methods
      .refund()
      .accountsStrict({
        maker: maker,
        mintA: mintA,
        makerAtaA: makerAtaA,
        escrow: escrowPda,
        vault: vault,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    // Check closed
    const escrowInfo = await provider.connection.getAccountInfo(escrowPda);
    expect(escrowInfo).to.be.null;

    const vaultInfo = await provider.connection.getAccountInfo(vault);
    expect(vaultInfo).to.be.null;
  });

  it("Makes and takes the escrow", async () => {
    const seed2 = new anchor.BN(2222);
    [escrowPda, escrowBump] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        maker.toBuffer(),
        seed2.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    vault = getAssociatedTokenAddressSync(mintA, escrowPda, true);

    // Make (again for take path)
    await program.methods
      .make(seed2, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
      .accountsStrict({
        maker: maker,
        mintA: mintA,
        mintB: mintB,
        makerAtaA: makerAtaA,
        escrow: escrowPda,
        vault: vault,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    // Setup for take
    takerAtaA = getAssociatedTokenAddressSync(mintA, taker.publicKey);
    makerAtaB = getAssociatedTokenAddressSync(mintB, maker);

    // Take
    await program.methods
      .take()
      .accountsStrict({
        taker: taker.publicKey,
        maker: maker,
        mintA: mintA,
        mintB: mintB,
        takerAtaA: takerAtaA,
        takerAtaB: takerAtaB,
        makerAtaB: makerAtaB,
        escrow: escrowPda,
        vault: vault,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .signers([taker])
      .rpc();

    // Check closed
    const escrowInfo = await provider.connection.getAccountInfo(escrowPda);
    expect(escrowInfo).to.be.null;

    const vaultInfo = await provider.connection.getAccountInfo(vault);
    expect(vaultInfo).to.be.null;

    // Check balances
    const takerBalanceA = (
      await provider.connection.getTokenAccountBalance(takerAtaA)
    ).value.uiAmount;
    expect(takerBalanceA).to.equal(depositAmount);

    const makerBalanceB = (
      await provider.connection.getTokenAccountBalance(makerAtaB)
    ).value.uiAmount;
    expect(makerBalanceB).to.equal(receiveAmount);
  });

  it("refund fails when called by non-maker", async () => {
    const seedRefund = new anchor.BN(3333);
    const [escrowPdaRefund, _bump] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        maker.toBuffer(),
        seedRefund.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    const vaultRefund = getAssociatedTokenAddressSync(mintA, escrowPdaRefund, true);

    await program.methods
      .make(seedRefund, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
      .accountsStrict({
        maker,
        mintA,
        mintB,
        makerAtaA,
        escrow: escrowPdaRefund,
        vault: vaultRefund,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    let refundRejected = false;
    try {
      await program.methods
        .refund()
        .accountsStrict({
          maker,
          mintA,
          makerAtaA,
          escrow: escrowPdaRefund,
          vault: vaultRefund,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([taker])
        .rpc();
    } catch {
      refundRejected = true;
    }
    expect(refundRejected).to.be.true;

    // Cleanup: maker refunds so later tests have consistent state
    await program.methods
      .refund()
      .accountsStrict({
        maker,
        mintA,
        makerAtaA,
        escrow: escrowPdaRefund,
        vault: vaultRefund,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();
  });

  it("take fails when taker has insufficient mintB balance", async () => {
    const seedTake = new anchor.BN(4444);
    const [escrowPdaTake, _bump] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        maker.toBuffer(),
        seedTake.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    const vaultTake = getAssociatedTokenAddressSync(mintA, escrowPdaTake, true);
    const takerAtaATake = getAssociatedTokenAddressSync(mintA, taker.publicKey);
    const makerAtaBTake = getAssociatedTokenAddressSync(mintB, maker);

    await program.methods
      .make(seedTake, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
      .accountsStrict({
        maker,
        mintA,
        mintB,
        makerAtaA,
        escrow: escrowPdaTake,
        vault: vaultTake,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    // Drain taker's mintB so they have less than receiveAmount
    const takerBalanceBefore = Number(
      (await provider.connection.getTokenAccountBalance(takerAtaB)).value
        .amount,
    );
    const drainAmount = Math.max(0, takerBalanceBefore - (receiveAmount - 1));
    if (drainAmount > 0) {
      await transfer(
        provider.connection,
        taker,
        takerAtaB,
        makerAtaBTake,
        taker,
        drainAmount,
      );
    }

    let takeRejected = false;
    try {
      await program.methods
        .take()
        .accountsStrict({
          taker: taker.publicKey,
          maker,
          mintA,
          mintB,
          takerAtaA: takerAtaATake,
          takerAtaB,
          makerAtaB: makerAtaBTake,
          escrow: escrowPdaTake,
          vault: vaultTake,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([taker])
        .rpc();
    } catch {
      takeRejected = true;
    }
    expect(takeRejected).to.be.true;

    // Refund so maker gets deposit back and state is clean
    await program.methods
      .refund()
      .accountsStrict({
        maker,
        mintA,
        makerAtaA,
        escrow: escrowPdaTake,
        vault: vaultTake,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    // Restore taker's mintB so later tests can take successfully
    await transfer(
      provider.connection,
      provider.wallet.payer,
      makerAtaBTake,
      takerAtaB,
      maker,
      receiveAmount,
    );
  });

  it("refund fails when escrow already closed", async () => {
    const seedDouble = new anchor.BN(5555);
    const [escrowPdaDouble, _bump] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        maker.toBuffer(),
        seedDouble.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    const vaultDouble = getAssociatedTokenAddressSync(mintA, escrowPdaDouble, true);

    await program.methods
      .make(seedDouble, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
      .accountsStrict({
        maker,
        mintA,
        mintB,
        makerAtaA,
        escrow: escrowPdaDouble,
        vault: vaultDouble,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    await program.methods
      .refund()
      .accountsStrict({
        maker,
        mintA,
        makerAtaA,
        escrow: escrowPdaDouble,
        vault: vaultDouble,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    let secondRefundRejected = false;
    try {
      await program.methods
        .refund()
        .accountsStrict({
          maker,
          mintA,
          makerAtaA,
          escrow: escrowPdaDouble,
          vault: vaultDouble,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .rpc();
    } catch {
      secondRefundRejected = true;
    }
    expect(secondRefundRejected).to.be.true;
  });

  it("take fails when escrow already closed", async () => {
    const seedTakeClosed = new anchor.BN(6666);
    const [escrowPdaClosed, _bump] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        maker.toBuffer(),
        seedTakeClosed.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    const vaultClosed = getAssociatedTokenAddressSync(mintA, escrowPdaClosed, true);
    const takerAtaAClosed = getAssociatedTokenAddressSync(mintA, taker.publicKey);
    const makerAtaBClosed = getAssociatedTokenAddressSync(mintB, maker);

    await program.methods
      .make(seedTakeClosed, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
      .accountsStrict({
        maker,
        mintA,
        mintB,
        makerAtaA,
        escrow: escrowPdaClosed,
        vault: vaultClosed,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    await program.methods
      .take()
      .accountsStrict({
        taker: taker.publicKey,
        maker,
        mintA,
        mintB,
        takerAtaA: takerAtaAClosed,
        takerAtaB,
        makerAtaB: makerAtaBClosed,
        escrow: escrowPdaClosed,
        vault: vaultClosed,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .signers([taker])
      .rpc();

    let secondTakeRejected = false;
    try {
      await program.methods
        .take()
        .accountsStrict({
          taker: taker.publicKey,
          maker,
          mintA,
          mintB,
          takerAtaA: takerAtaAClosed,
          takerAtaB,
          makerAtaB: makerAtaBClosed,
          escrow: escrowPdaClosed,
          vault: vaultClosed,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .signers([taker])
        .rpc();
    } catch {
      secondTakeRejected = true;
    }
    expect(secondTakeRejected).to.be.true;
  });

  it("make fails when escrow PDA already exists (duplicate seed)", async () => {
    const seedDup = new anchor.BN(7777);
    const [escrowPdaDup, _bump] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("escrow"),
        maker.toBuffer(),
        seedDup.toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    );
    const vaultDup = getAssociatedTokenAddressSync(mintA, escrowPdaDup, true);

    await program.methods
      .make(seedDup, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
      .accountsStrict({
        maker,
        mintA,
        mintB,
        makerAtaA,
        escrow: escrowPdaDup,
        vault: vaultDup,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    let duplicateMakeRejected = false;
    try {
      await program.methods
        .make(seedDup, new anchor.BN(depositAmount), new anchor.BN(receiveAmount))
        .accountsStrict({
          maker,
          mintA,
          mintB,
          makerAtaA,
          escrow: escrowPdaDup,
          vault: vaultDup,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .rpc();
    } catch {
      duplicateMakeRejected = true;
    }
    expect(duplicateMakeRejected).to.be.true;

    await program.methods
      .refund()
      .accountsStrict({
        maker,
        mintA,
        makerAtaA,
        escrow: escrowPdaDup,
        vault: vaultDup,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();
  });
});
