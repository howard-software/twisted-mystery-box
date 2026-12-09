use anchor_lang::prelude::*;

/// Maximum number of SPL tokens a Mystery Box can hold.
pub const MAX_BOX_TOKENS: usize = 4;
pub const MIN_BOX_TOKENS: usize = 3;
/// `category_id` is a CoinGecko category slug (e.g. "solana-ecosystem").
pub const MAX_CATEGORY_LEN: usize = 32;

pub const CONFIG_SEED: &[u8] = b"config";
pub const BOX_SEED: &[u8] = b"box";
pub const BID_SEED: &[u8] = b"bid";

#[account]
#[derive(InitSpace)]
pub struct GlobalConfig {
    pub admin: Pubkey,
    /// Co-signs every `create_box` and fulfils unseal randomness.
    pub backend_authority: Pubkey,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct BoxToken {
    pub mint: Pubkey,
    pub total_amount: u64,
    pub claimed_amount: u64,
    /// Share of the box this token was bought with, in basis points (1/10 000).
    /// Recorded so the artwork and any client can size it without prices.
    pub weight_bps: u16,
}

#[account]
#[derive(InitSpace)]
pub struct BoxState {
    /// Current NFT holder. Moves with the NFT on `accept_bid`.
    pub owner: Pubkey,
    pub nft_mint: Pubkey,
    /// CoinGecko category the tokens were drawn from.
    #[max_len(MAX_CATEGORY_LEN)]
    pub category_id: String,
    pub duration_secs: i64,
    /// Value at mint time, so the marketplace can price a box without
    /// revealing their composition.
    pub value_usd_cents: u64,
    /// Creation timestamp. The unlock window runs from this instant.
    pub start_ts: i64,
    /// Seed the per-token vesting schedules derive from (see `curves`). Rolled
    /// by the backend when it prices the box, fixed for the box's lifetime.
    pub seed: [u8; 32],
    #[max_len(MAX_BOX_TOKENS)]
    pub tokens: Vec<BoxToken>,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct BidState {
    pub bidder: Pubkey,
    pub nft_mint: Pubkey,
    /// SOL escrowed directly in this PDA on top of its rent-exempt minimum.
    pub amount_lamports: u64,
    pub created_slot: u64,
    pub bump: u8,
}

#[event]
pub struct BoxCreated {
    pub nft_mint: Pubkey,
    pub owner: Pubkey,
    pub category_id: String,
    pub duration_secs: i64,
    pub value_usd_cents: u64,
}

#[event]
pub struct Claimed {
    pub nft_mint: Pubkey,
    pub token_index: u8,
    pub amount: u64,
}

#[event]
pub struct BidPlaced {
    pub nft_mint: Pubkey,
    pub bidder: Pubkey,
    pub amount_lamports: u64,
}

#[event]
pub struct BidAccepted {
    pub nft_mint: Pubkey,
    pub seller: Pubkey,
    pub bidder: Pubkey,
    pub amount_lamports: u64,
}
