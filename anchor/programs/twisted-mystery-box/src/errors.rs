use anchor_lang::prelude::*;

#[error_code]
pub enum TmbError {
    #[msg("Only the configured backend authority may co-sign this instruction")]
    UnauthorizedBackend,
    #[msg("Category id must be between 1 and 32 bytes")]
    InvalidCategory,
    #[msg("Duration is outside the allowed range")]
    InvalidDuration,
    #[msg("A box must contain between 3 and 4 tokens")]
    InvalidTokenCount,
    #[msg("Remaining accounts must be [mint, user_ata, vault_ata] triples")]
    InvalidRemainingAccounts,
    #[msg("Token amount must be greater than zero")]
    ZeroAmount,
    #[msg("Vault account does not belong to this box")]
    InvalidVault,
    #[msg("Vault account is not the associated token account of the box PDA")]
    InvalidVaultAddress,
    #[msg("Token mint does not match the box vault")]
    MintMismatch,
    #[msg("Nothing has vested since the last claim")]
    NothingToClaim,
    #[msg("Only the box owner may do that")]
    UnauthorizedOwner,
    #[msg("The caller holds no Mystery Box NFT for this box")]
    NotBoxHolder,
    #[msg("Bid amount must be greater than zero")]
    EmptyBid,
    #[msg("You cannot bid on your own box")]
    SelfBid,
    #[msg("No bid exists for this bidder")]
    BidNotFound,
    #[msg("Bid is no longer the highest / escrow is inconsistent")]
    InvalidBid,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Metadata name or symbol is invalid")]
    InvalidMetadata,
}
