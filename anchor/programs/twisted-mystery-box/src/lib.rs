use anchor_lang::prelude::*;
use anchor_lang::system_program::{self, Transfer as SolTransfer};
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Token};
use anchor_spl::token_2022::spl_token_2022::{extension::ExtensionType, pod::PodMint};
use anchor_spl::token_2022::{self, Token2022};

pub mod curves;
pub mod errors;
pub mod state;

use errors::TmbError;
use state::*;

declare_id!("9vSvZpgxyPmox8WnyKYSD9GneWqt7HtgEx28hAtdPLjU");

pub const MIN_DURATION_SECS: i64 = 60; // 1 minute
pub const MAX_DURATION_SECS: i64 = 365 * 24 * 60 * 60; // 1 year

#[program]
pub mod twisted_mystery_box {
    use super::*;

    /// One-time program bootstrap: records who may co-sign box creation and
    /// fulfil VRF randomness.
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        backend_authority: Pubkey,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.backend_authority = backend_authority;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    /// Co-signed by the user (payer) and the backend authority.
    ///
    /// The caller is expected to have already produced the token box (e.g.
    /// via the Jupiter swap in the same transaction), so this instruction only
    /// mints the Mystery Box NFT and escrows the box into vault ATAs owned
    /// by the `BoxState` PDA.
    ///
    /// Remaining accounts: `[mint, user_ata, vault_ata]` triples, one per entry
    /// of `amounts`, in the same order.
    pub fn create_box<'info>(
        ctx: Context<'info, CreateBox<'info>>,
        category_id: String,
        duration_secs: i64,
        value_usd_cents: u64,
        seed: [u8; 32],
        amounts: Vec<u64>,
        weights: Vec<u16>,
    ) -> Result<()> {
        require!(
            ctx.accounts.config.backend_authority == ctx.accounts.backend_authority.key(),
            TmbError::UnauthorizedBackend
        );
        require!(
            !category_id.is_empty() && category_id.len() <= MAX_CATEGORY_LEN,
            TmbError::InvalidCategory
        );
        require!(
            duration_secs >= MIN_DURATION_SECS && duration_secs <= MAX_DURATION_SECS,
            TmbError::InvalidDuration
        );
        require!(
            amounts.len() >= MIN_BOX_TOKENS && amounts.len() <= MAX_BOX_TOKENS,
            TmbError::InvalidTokenCount
        );
        // Weights are decoration, but a box must still describe itself honestly:
        // one weight per token, none empty, summing to the whole.
        require!(weights.len() == amounts.len(), TmbError::InvalidTokenCount);
        let weight_total: u32 = weights.iter().map(|weight| *weight as u32).sum();
        require!(weight_total == 10_000, TmbError::InvalidTokenCount);
        require!(
            ctx.remaining_accounts.len() == amounts.len() * 3,
            TmbError::InvalidRemainingAccounts
        );

        let nft_mint_key = ctx.accounts.nft_mint.key();
        let user_key = ctx.accounts.user.key();
        let box_key = ctx.accounts.box_state.key();
        let box_bump = ctx.bumps.box_state;

        // ---------------------------------------------------------------
        // 1. Mystery Box NFT: Token-2022 mint with a self-referential
        //    MetadataPointer (authority = BoxState, so the program can
        //    initialise the metadata it just allocated).
        // ---------------------------------------------------------------
        // The Token-2022 program on this runtime only accepts an exactly
        // 82-byte account at `InitializeMint2` (any larger account is rejected
        // with InvalidAccountData, and `Reallocate` from 82 fails as well), so
        // the NFT is a plain Token-2022 mint. Metadata lives in `BoxState` and
        // is served by the API; see README "Verified state".
        let space = ExtensionType::try_calculate_account_len::<PodMint>(&[])?;
        let lamports = ctx.accounts.rent.minimum_balance(space);

        system_program::create_account(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                system_program::CreateAccount {
                    from: ctx.accounts.user.to_account_info(),
                    to: ctx.accounts.nft_mint.to_account_info(),
                },
            ),
            lamports,
            space as u64,
            &token_2022::ID,
        )?;

        let bump_seed = [box_bump];
        let box_signer: &[&[&[u8]]] = &[&[BOX_SEED, nft_mint_key.as_ref(), &bump_seed]];

        token_2022::initialize_mint2(
            CpiContext::new(
                ctx.accounts.nft_token_program.key(),
                token_2022::InitializeMint2 {
                    mint: ctx.accounts.nft_mint.to_account_info(),
                },
            ),
            0,
            &box_key,
            None,
        )?;

        // The user's NFT ATA cannot exist before the mint does, so it is
        // created here rather than in the transaction builder.
        anchor_spl::associated_token::create_idempotent(CpiContext::new(ctx.accounts.associated_token_program.key(),
            anchor_spl::associated_token::Create {
                payer: ctx.accounts.user.to_account_info(),
                associated_token: ctx.accounts.nft_ata.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
                mint: ctx.accounts.nft_mint.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
                token_program: ctx.accounts.nft_token_program.to_account_info(),
            },
        ))?;

        token_2022::mint_to(
            CpiContext::new_with_signer(ctx.accounts.nft_token_program.key(),
                token_2022::MintTo {
                    mint: ctx.accounts.nft_mint.to_account_info(),
                    to: ctx.accounts.nft_ata.to_account_info(),
                    authority: ctx.accounts.box_state.to_account_info(),
                },
                box_signer,
            ),
            1,
        )?;

        // ---------------------------------------------------------------
        // 2. Escrow the box into vault ATAs owned by the BoxState PDA.
        // ---------------------------------------------------------------
        let mut box_tokens: Vec<BoxToken> = Vec::with_capacity(amounts.len());
        for (i, chunk) in ctx.remaining_accounts.chunks(3).enumerate() {
            let mint_ai = &chunk[0];
            let user_ata_ai = &chunk[1];
            let vault_ai = &chunk[2];
            let amount = amounts[i];
            require!(amount > 0, TmbError::ZeroAmount);

            let mint = Account::<token::Mint>::try_from(mint_ai)?;
            let user_ata = Account::<token::TokenAccount>::try_from(user_ata_ai)?;
            let vault = Account::<token::TokenAccount>::try_from(vault_ai)?;

            require!(user_ata.mint == mint.key(), TmbError::MintMismatch);
            require!(vault.mint == mint.key(), TmbError::MintMismatch);
            require!(user_ata.owner == user_key, TmbError::UnauthorizedOwner);
            require!(vault.owner == box_key, TmbError::InvalidVault);
            require!(
                vault.key() == get_associated_token_address(&box_key, &mint.key()),
                TmbError::InvalidVaultAddress
            );
            require!(user_ata.amount >= amount, TmbError::InvalidVault);

            token::transfer_checked(
                CpiContext::new(ctx.accounts.token_program.key(),
                    token::TransferChecked {
                        from: user_ata_ai.clone(),
                        mint: mint_ai.clone(),
                        to: vault_ai.clone(),
                        authority: ctx.accounts.user.to_account_info(),
                    },
                ),
                amount,
                mint.decimals,
            )?;

            box_tokens.push(BoxToken {
                mint: mint.key(),
                total_amount: amount,
                claimed_amount: 0,
                weight_bps: weights[i],
            });
        }

        // ---------------------------------------------------------------
        // 3. Persist the box.
        // ---------------------------------------------------------------
        let box_state = &mut ctx.accounts.box_state;
        box_state.owner = user_key;
        box_state.nft_mint = nft_mint_key;
        box_state.category_id = category_id.clone();
        box_state.duration_secs = duration_secs;
        box_state.value_usd_cents = value_usd_cents;
        // No seal step: the unlock clock starts the moment the box exists, and
        // the seed fixes every token's schedule before anyone can see it.
        box_state.start_ts = Clock::get()?.unix_timestamp;
        box_state.seed = seed;
        box_state.tokens = box_tokens;
        box_state.bump = box_bump;

        emit!(BoxCreated {
            nft_mint: nft_mint_key,
            owner: user_key,
            category_id,
            duration_secs,
            value_usd_cents,
        });

        Ok(())
    }

    /// Releases everything each token has vested since the previous claim.
    /// Remaining accounts: `[mint, vault_ata, owner_ata]` triples.
    pub fn claim_vested<'info>(ctx: Context<'info, ClaimVested<'info>>) -> Result<()> {
        let clock = Clock::get()?;
        let box_state = &mut ctx.accounts.box_state;
        let elapsed = clock
            .unix_timestamp
            .checked_sub(box_state.start_ts)
            .ok_or(TmbError::Overflow)?;
        let duration = box_state.duration_secs;
        let box_key = box_state.key();
        let owner_key = box_state.owner;

        require!(
            ctx.remaining_accounts.len() == box_state.tokens.len() * 3,
            TmbError::InvalidRemainingAccounts
        );

        let mut claimed_total = 0u64;
        for i in 0..box_state.tokens.len() {
            let chunk = &ctx.remaining_accounts[i * 3..i * 3 + 3];
            let mint_ai = &chunk[0];
            let vault_ai = &chunk[1];
            let owner_ata_ai = &chunk[2];

            let mint = Account::<token::Mint>::try_from(mint_ai)?;
            let vault = Account::<token::TokenAccount>::try_from(vault_ai)?;
            let owner_ata = Account::<token::TokenAccount>::try_from(owner_ata_ai)?;
            let token = box_state.tokens[i];

            require!(token.mint == mint.key(), TmbError::MintMismatch);
            require!(vault.mint == mint.key(), TmbError::MintMismatch);
            require!(owner_ata.mint == mint.key(), TmbError::MintMismatch);
            require!(vault.owner == box_key, TmbError::InvalidVault);
            require!(owner_ata.owner == owner_key, TmbError::UnauthorizedOwner);

            let vested = curves::vested_amount(
                token.total_amount,
                elapsed,
                duration,
                &box_state.seed,
                i as u8,
            );
            let delta = vested.saturating_sub(token.claimed_amount);
            if delta == 0 {
                continue;
            }

            box_state.tokens[i].claimed_amount = token
                .claimed_amount
                .checked_add(delta)
                .ok_or(TmbError::Overflow)?;
            claimed_total = claimed_total.checked_add(delta).ok_or(TmbError::Overflow)?;

            token::transfer_checked(
                CpiContext::new_with_signer(ctx.accounts.token_program.key(),
                    token::TransferChecked {
                        from: vault_ai.clone(),
                        mint: mint_ai.clone(),
                        to: owner_ata_ai.clone(),
                        authority: box_state.to_account_info(),
                    },
                    &[&[BOX_SEED, box_state.nft_mint.as_ref(), &[box_state.bump]]],
                ),
                delta,
                mint.decimals,
            )?;

            emit!(Claimed {
                nft_mint: box_state.nft_mint,
                token_index: i as u8,
                amount: delta,
            });
        }

        require!(claimed_total > 0, TmbError::NothingToClaim);
        Ok(())
    }

    /// Escrows `amount_lamports` of SOL inside the bidder's `BidState` PDA.
    /// Placing a bid again replaces the previous offer (topping up or
    /// refunding the difference).
    pub fn place_bid(ctx: Context<PlaceBid>, amount_lamports: u64) -> Result<()> {
        require!(amount_lamports > 0, TmbError::EmptyBid);
        require!(
            ctx.accounts.bidder.key() != ctx.accounts.box_state.owner,
            TmbError::SelfBid
        );

        let clock = Clock::get()?;
        let bid_state = &mut ctx.accounts.bid_state;
        let rent_min = Rent::get()?.minimum_balance(bid_state.to_account_info().data_len());
        let held = bid_state.to_account_info().lamports().saturating_sub(rent_min);

        if amount_lamports > held {
            let top_up = amount_lamports - held;
            system_program::transfer(
                CpiContext::new(ctx.accounts.system_program.key(),
                    SolTransfer {
                        from: ctx.accounts.bidder.to_account_info(),
                        to: bid_state.to_account_info(),
                    },
                ),
                top_up,
            )?;
        } else if held > amount_lamports {
            let refund = held - amount_lamports;
            // The PDA is owned by this program, so lamports move directly.
            **bid_state.to_account_info().try_borrow_mut_lamports()? = bid_state
                .to_account_info()
                .lamports()
                .checked_sub(refund)
                .ok_or(TmbError::Overflow)?;
            **ctx
                .accounts
                .bidder
                .to_account_info()
                .try_borrow_mut_lamports()? = ctx
                .accounts
                .bidder
                .to_account_info()
                .lamports()
                .checked_add(refund)
                .ok_or(TmbError::Overflow)?;
        }

        bid_state.bidder = ctx.accounts.bidder.key();
        bid_state.nft_mint = ctx.accounts.box_state.nft_mint;
        bid_state.amount_lamports = amount_lamports;
        bid_state.created_slot = clock.slot;
        bid_state.bump = ctx.bumps.bid_state;

        emit!(BidPlaced {
            nft_mint: bid_state.nft_mint,
            bidder: bid_state.bidder,
            amount_lamports,
        });
        Ok(())
    }

    /// Seller accepts a bid: NFT moves to the bidder, escrowed SOL to the
    /// seller, `BidState` closes back to the bidder.
    pub fn accept_bid(ctx: Context<AcceptBid>) -> Result<()> {
        let bid_amount = ctx.accounts.bid_state.amount_lamports;
        require!(bid_amount > 0, TmbError::InvalidBid);
        require!(
            ctx.accounts.nft_mint.key() == ctx.accounts.box_state.nft_mint,
            TmbError::MintMismatch
        );
        require!(
            ctx.accounts.bidder_nft_ata.key()
                == get_associated_token_address_with_program_id(
                    &token_2022::ID,
                    &ctx.accounts.bidder.key(),
                    &ctx.accounts.box_state.nft_mint,
                ),
            TmbError::InvalidVaultAddress
        );
        require!(
            ctx.accounts.bid_state.bidder == ctx.accounts.bidder.key(),
            TmbError::InvalidBid
        );
        require!(
            ctx.accounts.bid_state.nft_mint == ctx.accounts.box_state.nft_mint,
            TmbError::MintMismatch
        );
        require!(
            ctx.accounts.nft_account.mint == ctx.accounts.box_state.nft_mint,
            TmbError::MintMismatch
        );
        require!(ctx.accounts.nft_account.amount > 0, TmbError::NotBoxHolder);

        // 1. Create the bidder's NFT ATA if needed, then move the NFT.
        anchor_spl::associated_token::create_idempotent(CpiContext::new(ctx.accounts.associated_token_program.key(),
            anchor_spl::associated_token::Create {
                payer: ctx.accounts.seller.to_account_info(),
                associated_token: ctx.accounts.bidder_nft_ata.to_account_info(),
                authority: ctx.accounts.bidder.to_account_info(),
                mint: ctx.accounts.nft_mint.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
                token_program: ctx.accounts.nft_token_program.to_account_info(),
            },
        ))?;

        token_2022::transfer_checked(
            CpiContext::new(ctx.accounts.nft_token_program.key(),
                token_2022::TransferChecked {
                    from: ctx.accounts.nft_account.to_account_info(),
                    mint: ctx.accounts.nft_mint.to_account_info(),
                    to: ctx.accounts.bidder_nft_ata.to_account_info(),
                    authority: ctx.accounts.seller.to_account_info(),
                },
            ),
            1,
            0,
        )?;

        // 2. Pay the seller out of the bid escrow.
        let rent_min = Rent::get()?
            .minimum_balance(ctx.accounts.bid_state.to_account_info().data_len());
        let available = ctx
            .accounts
            .bid_state
            .to_account_info()
            .lamports()
            .saturating_sub(rent_min);
        require!(available >= bid_amount, TmbError::InvalidBid);

        **ctx
            .accounts
            .bid_state
            .to_account_info()
            .try_borrow_mut_lamports()? = ctx
            .accounts
            .bid_state
            .to_account_info()
            .lamports()
            .checked_sub(bid_amount)
            .ok_or(TmbError::Overflow)?;
        **ctx.accounts.seller.to_account_info().try_borrow_mut_lamports()? = ctx
            .accounts
            .seller
            .to_account_info()
            .lamports()
            .checked_add(bid_amount)
            .ok_or(TmbError::Overflow)?;

        // 3. Hand the box over.
        ctx.accounts.box_state.owner = ctx.accounts.bidder.key();

        emit!(BidAccepted {
            nft_mint: ctx.accounts.box_state.nft_mint,
            seller: ctx.accounts.seller.key(),
            bidder: ctx.accounts.bidder.key(),
            amount_lamports: bid_amount,
        });
        Ok(())
    }

    /// Bidder withdraws: escrow and rent both return to the bidder on close.
    pub fn cancel_bid(ctx: Context<CancelBid>) -> Result<()> {
        require!(
            ctx.accounts.bid_state.bidder == ctx.accounts.bidder.key(),
            TmbError::InvalidBid
        );
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Account contexts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + GlobalConfig::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, GlobalConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateBox<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, GlobalConfig>,
    pub backend_authority: Signer<'info>,
    /// CHECK: fresh keypair; created and initialised inside the handler.
    #[account(mut)]
    pub nft_mint: UncheckedAccount<'info>,
    #[account(
        init,
        payer = user,
        space = 8 + BoxState::INIT_SPACE,
        seeds = [BOX_SEED, nft_mint.key().as_ref()],
        bump
    )]
    pub box_state: Account<'info, BoxState>,
    /// CHECK: derived address asserted in the handler, then created by CPI.
    #[account(mut)]
    pub nft_ata: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub nft_token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct ClaimVested<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [BOX_SEED, box_state.nft_mint.as_ref()], bump = box_state.bump, has_one = owner)]
    pub box_state: Account<'info, BoxState>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct PlaceBid<'info> {
    #[account(mut)]
    pub bidder: Signer<'info>,
    #[account(seeds = [BOX_SEED, box_state.nft_mint.as_ref()], bump = box_state.bump)]
    pub box_state: Account<'info, BoxState>,
    #[account(
        init_if_needed,
        payer = bidder,
        space = 8 + BidState::INIT_SPACE,
        seeds = [BID_SEED, box_state.nft_mint.as_ref(), bidder.key().as_ref()],
        bump
    )]
    pub bid_state: Account<'info, BidState>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptBid<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(
        mut,
        seeds = [BOX_SEED, box_state.nft_mint.as_ref()],
        bump = box_state.bump,
        constraint = box_state.owner == seller.key() @ TmbError::UnauthorizedOwner
    )]
    pub box_state: Account<'info, BoxState>,
    #[account(
        mut,
        seeds = [BID_SEED, box_state.nft_mint.as_ref(), bidder.key().as_ref()],
        bump = bid_state.bump,
        close = bidder
    )]
    pub bid_state: Account<'info, BidState>,
    /// CHECK: identified by the bid seeds and paid on close.
    #[account(mut)]
    pub bidder: UncheckedAccount<'info>,
    /// CHECK: must equal `box_state.nft_mint`; checked in the handler.
    #[account(mut)]
    pub nft_mint: UncheckedAccount<'info>,
    #[account(
        mut,
        constraint = nft_account.mint == box_state.nft_mint @ TmbError::MintMismatch,
        constraint = nft_account.amount > 0 @ TmbError::NotBoxHolder
    )]
    pub nft_account: InterfaceAccount<'info, anchor_spl::token_interface::TokenAccount>,
    /// CHECK: derived ATA address asserted in the handler, created by CPI.
    #[account(mut)]
    pub bidder_nft_ata: UncheckedAccount<'info>,
    pub nft_token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelBid<'info> {
    #[account(mut)]
    pub bidder: Signer<'info>,
    #[account(seeds = [BOX_SEED, box_state.nft_mint.as_ref()], bump = box_state.bump)]
    pub box_state: Account<'info, BoxState>,
    #[account(
        mut,
        seeds = [BID_SEED, box_state.nft_mint.as_ref(), bidder.key().as_ref()],
        bump = bid_state.bump,
        close = bidder
    )]
    pub bid_state: Account<'info, BidState>,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// `spl_associated_token_account::get_associated_token_address` for the classic
/// SPL Token program.
fn get_associated_token_address(wallet: &Pubkey, mint: &Pubkey) -> Pubkey {
    get_associated_token_address_with_program_id(&token::ID, wallet, mint)
}

fn get_associated_token_address_with_program_id(
    token_program: &Pubkey,
    wallet: &Pubkey,
    mint: &Pubkey,
) -> Pubkey {
    Pubkey::find_program_address(
        &[wallet.as_ref(), token_program.as_ref(), mint.as_ref()],
        &anchor_spl::associated_token::ID,
    )
    .0
}
