use anchor_lang::InitSpace;
use anchor_lang::prelude::*;

#[derive(InitSpace)]
#[account]
pub struct Escrow {
    pub maker: Pubkey,
    pub mint_a: Pubkey,
    pub mint_b: Pubkey,
    pub seed: u64,
    pub receive: u64,
    pub bump: u8,
}