
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "admin_audit_logs": {
                  Row: {
                    "action": string,"actor_id": string | null,"actor_role": Database["public"]['Enums']["app_role"] | null,"created_at": string,"details": NonNullable<Json>,"id": number,"target_id": string | null,"target_type": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"actor_role"?: Database["public"]['Enums']["app_role"] | null,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: number,"target_id"?: string | null,"target_type"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"actor_role"?: Database["public"]['Enums']["app_role"] | null,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: number,"target_id"?: string | null,"target_type"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "admin_audit_logs_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"app_config": {
                  Row: {
                    "description": string | null,"key": string,"updated_at": string,"updated_by": string | null,"value_json": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "description"?: string | null,"key": string,"updated_at"?: string,"updated_by"?: string | null,"value_json": NonNullable<Json>
                  }
                  Update: {
                    "description"?: string | null,"key"?: string,"updated_at"?: string,"updated_by"?: string | null,"value_json"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "app_config_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"app_runtime_flags": {
                  Row: {
                    "bool_value": boolean,"description": string | null,"key": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bool_value"?: boolean,"description"?: string | null,"key": string,"updated_at"?: string
                  }
                  Update: {
                    "bool_value"?: boolean,"description"?: string | null,"key"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"coin_fp_price_history": {
                  Row: {
                    "coin_id": string,"created_at": string,"fetched_at": string,"fp_price": number,"fp_pricing_version": string,"id": string,"market_cap_usd": number,"observed_at": string | null,"price_usd": number | null,"pricing_config": NonNullable<Json>,"provider": string,"provider_asset_id": string,"volume_24h_usd": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "coin_id": string,"created_at"?: string,"fetched_at"?: string,"fp_price": number,"fp_pricing_version": string,"id"?: string,"market_cap_usd": number,"observed_at"?: string | null,"price_usd"?: number | null,"pricing_config"?: NonNullable<Json>,"provider": string,"provider_asset_id": string,"volume_24h_usd"?: number | null
                  }
                  Update: {
                    "coin_id"?: string,"created_at"?: string,"fetched_at"?: string,"fp_price"?: number,"fp_pricing_version"?: string,"id"?: string,"market_cap_usd"?: number,"observed_at"?: string | null,"price_usd"?: number | null,"pricing_config"?: NonNullable<Json>,"provider"?: string,"provider_asset_id"?: string,"volume_24h_usd"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "coin_fp_price_history_coin_id_fkey"
      columns: ["coin_id"]
isOneToOne: false
      referencedRelation: "coins"
      referencedColumns: ["id"]
    }
                  ]
                },"coins": {
                  Row: {
                    "asset_ref": string | null,"category": Database["public"]['Enums']["coin_category"],"coingecko_id": string,"contract_address": string | null,"created_at": string,"eligibility_reason": string | null,"eligibility_status": string,"fp_price": number | null,"fp_priced_at": string | null,"fp_pricing_version": string | null,"icon_url": string | null,"id": string,"is_active": boolean,"is_test": boolean,"market_cap_usd": number | null,"market_data_fetched_at": string | null,"market_data_observed_at": string | null,"name": string,"network": string | null,"price_change_24h_pct": number | null,"price_provider": string,"price_provider_id": string | null,"symbol": string,"updated_at": string,"volume_24h_usd": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "asset_ref"?: string | null,"category": Database["public"]['Enums']["coin_category"],"coingecko_id": string,"contract_address"?: string | null,"created_at"?: string,"eligibility_reason"?: string | null,"eligibility_status"?: string,"fp_price"?: number | null,"fp_priced_at"?: string | null,"fp_pricing_version"?: string | null,"icon_url"?: string | null,"id"?: string,"is_active"?: boolean,"is_test"?: boolean,"market_cap_usd"?: number | null,"market_data_fetched_at"?: string | null,"market_data_observed_at"?: string | null,"name": string,"network"?: string | null,"price_change_24h_pct"?: number | null,"price_provider"?: string,"price_provider_id"?: string | null,"symbol": string,"updated_at"?: string,"volume_24h_usd"?: number | null
                  }
                  Update: {
                    "asset_ref"?: string | null,"category"?: Database["public"]['Enums']["coin_category"],"coingecko_id"?: string,"contract_address"?: string | null,"created_at"?: string,"eligibility_reason"?: string | null,"eligibility_status"?: string,"fp_price"?: number | null,"fp_priced_at"?: string | null,"fp_pricing_version"?: string | null,"icon_url"?: string | null,"id"?: string,"is_active"?: boolean,"is_test"?: boolean,"market_cap_usd"?: number | null,"market_data_fetched_at"?: string | null,"market_data_observed_at"?: string | null,"name"?: string,"network"?: string | null,"price_change_24h_pct"?: number | null,"price_provider"?: string,"price_provider_id"?: string | null,"symbol"?: string,"updated_at"?: string,"volume_24h_usd"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"competition_admin_contributions": {
                  Row: {
                    "admin_user_id": string,"admin_wallet_address": string,"amount_base_units": number,"block_number": number,"chain_id": number,"competition_id": string,"confirmations": number,"contract_address": string,"created_at": string,"escrow_competition_id": number | null,"id": string,"journal_entry_id": string | null,"log_index": number,"refund_tx_hash": string | null,"refunded_at": string | null,"tx_hash": string,"verification_status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_user_id": string,"admin_wallet_address": string,"amount_base_units": number,"block_number": number,"chain_id"?: number,"competition_id": string,"confirmations": number,"contract_address": string,"created_at"?: string,"escrow_competition_id"?: number | null,"id"?: string,"journal_entry_id"?: string | null,"log_index": number,"refund_tx_hash"?: string | null,"refunded_at"?: string | null,"tx_hash": string,"verification_status"?: string
                  }
                  Update: {
                    "admin_user_id"?: string,"admin_wallet_address"?: string,"amount_base_units"?: number,"block_number"?: number,"chain_id"?: number,"competition_id"?: string,"confirmations"?: number,"contract_address"?: string,"created_at"?: string,"escrow_competition_id"?: number | null,"id"?: string,"journal_entry_id"?: string | null,"log_index"?: number,"refund_tx_hash"?: string | null,"refunded_at"?: string | null,"tx_hash"?: string,"verification_status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "competition_admin_contributions_admin_user_id_fkey"
      columns: ["admin_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_admin_contributions_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    }
                  ]
                },"competition_coin_prices": {
                  Row: {
                    "coin_id": string,"competition_id": string,"fp_price": number,"fp_pricing_version": string,"locked_at": string,"market_cap_usd": number | null,"metadata": NonNullable<Json>,"source": string
                  }
                  ComputedFields: never
                  Insert: {
                    "coin_id": string,"competition_id": string,"fp_price": number,"fp_pricing_version": string,"locked_at"?: string,"market_cap_usd"?: number | null,"metadata"?: NonNullable<Json>,"source"?: string
                  }
                  Update: {
                    "coin_id"?: string,"competition_id"?: string,"fp_price"?: number,"fp_pricing_version"?: string,"locked_at"?: string,"market_cap_usd"?: number | null,"metadata"?: NonNullable<Json>,"source"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "competition_coin_prices_coin_id_fkey"
      columns: ["coin_id"]
isOneToOne: false
      referencedRelation: "coins"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_coin_prices_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    }
                  ]
                },"competition_prize_claims": {
                  Row: {
                    "amount_base_units": number,"claim_tx_hash": string | null,"claimed_at": string | null,"competition_id": string,"created_at": string,"credit_error": string | null,"credit_journal_entry_id": string | null,"credit_status": string,"credited_at": string | null,"id": string,"status": string,"user_id": string,"winner_address": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_base_units": number,"claim_tx_hash"?: string | null,"claimed_at"?: string | null,"competition_id": string,"created_at"?: string,"credit_error"?: string | null,"credit_journal_entry_id"?: string | null,"credit_status"?: string,"credited_at"?: string | null,"id"?: string,"status"?: string,"user_id": string,"winner_address": string
                  }
                  Update: {
                    "amount_base_units"?: number,"claim_tx_hash"?: string | null,"claimed_at"?: string | null,"competition_id"?: string,"created_at"?: string,"credit_error"?: string | null,"credit_journal_entry_id"?: string | null,"credit_status"?: string,"credited_at"?: string | null,"id"?: string,"status"?: string,"user_id"?: string,"winner_address"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "competition_prize_claims_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_prize_claims_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"competition_prize_contributions": {
                  Row: {
                    "admin_wallet_address": string,"administrator_id": string,"amount_usdc_base_units": number,"chain_id": number,"competition_id": string,"created_at": string,"id": string,"tx_hash": string | null,"verification_status": string,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_wallet_address": string,"administrator_id": string,"amount_usdc_base_units": number,"chain_id"?: number,"competition_id": string,"created_at"?: string,"id"?: string,"tx_hash"?: string | null,"verification_status"?: string,"verified_at"?: string | null
                  }
                  Update: {
                    "admin_wallet_address"?: string,"administrator_id"?: string,"amount_usdc_base_units"?: number,"chain_id"?: number,"competition_id"?: string,"created_at"?: string,"id"?: string,"tx_hash"?: string | null,"verification_status"?: string,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "competition_prize_contributions_administrator_id_fkey"
      columns: ["administrator_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_prize_contributions_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    }
                  ]
                },"competition_score_breakdown": {
                  Row: {
                    "base_points": number,"captured_end_at": string,"captured_start_at": string,"coin_id": string,"competition_score_id": string,"end_price_usd": number,"end_snapshot_id": string | null,"id": string,"is_captain": boolean,"multiplier": number,"pct_change": number,"points": number,"scoring_version": string,"source": string,"start_price_usd": number,"start_snapshot_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "base_points": number,"captured_end_at": string,"captured_start_at": string,"coin_id": string,"competition_score_id": string,"end_price_usd": number,"end_snapshot_id"?: string | null,"id"?: string,"is_captain"?: boolean,"multiplier"?: number,"pct_change": number,"points": number,"scoring_version"?: string,"source": string,"start_price_usd": number,"start_snapshot_id"?: string | null
                  }
                  Update: {
                    "base_points"?: number,"captured_end_at"?: string,"captured_start_at"?: string,"coin_id"?: string,"competition_score_id"?: string,"end_price_usd"?: number,"end_snapshot_id"?: string | null,"id"?: string,"is_captain"?: boolean,"multiplier"?: number,"pct_change"?: number,"points"?: number,"scoring_version"?: string,"source"?: string,"start_price_usd"?: number,"start_snapshot_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "competition_score_breakdown_coin_id_fkey"
      columns: ["coin_id"]
isOneToOne: false
      referencedRelation: "coins"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_score_breakdown_competition_score_id_fkey"
      columns: ["competition_score_id"]
isOneToOne: false
      referencedRelation: "competition_scores"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_score_breakdown_end_snapshot_id_fkey"
      columns: ["end_snapshot_id"]
isOneToOne: false
      referencedRelation: "price_snapshots"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_score_breakdown_start_snapshot_id_fkey"
      columns: ["start_snapshot_id"]
isOneToOne: false
      referencedRelation: "price_snapshots"
      referencedColumns: ["id"]
    }
                  ]
                },"competition_scores": {
                  Row: {
                    "competition_id": string,"entry_id": string | null,"id": string,"metadata": NonNullable<Json>,"rank": number | null,"scored_at": string,"scoring_version": string,"squad_id": string,"total_score": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "competition_id": string,"entry_id"?: string | null,"id"?: string,"metadata"?: NonNullable<Json>,"rank"?: number | null,"scored_at"?: string,"scoring_version"?: string,"squad_id": string,"total_score"?: number,"user_id": string
                  }
                  Update: {
                    "competition_id"?: string,"entry_id"?: string | null,"id"?: string,"metadata"?: NonNullable<Json>,"rank"?: number | null,"scored_at"?: string,"scoring_version"?: string,"squad_id"?: string,"total_score"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "competition_scores_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_scores_entry_id_fkey"
      columns: ["entry_id"]
isOneToOne: false
      referencedRelation: "entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_scores_squad_id_fkey"
      columns: ["squad_id"]
isOneToOne: false
      referencedRelation: "squads"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "competition_scores_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"competition_settlements": {
                  Row: {
                    "competition_id": string,"confirmed_at": string | null,"created_at": string,"cutoff_tie_count": number,"escrow_competition_id": number,"platform_fee_base_units": number,"result_hash": string,"scoring_version": string,"settlement_tx_hash": string | null,"status": string,"total_distributed_base_units": number,"winner_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "competition_id": string,"confirmed_at"?: string | null,"created_at"?: string,"cutoff_tie_count"?: number,"escrow_competition_id": number,"platform_fee_base_units"?: number,"result_hash": string,"scoring_version": string,"settlement_tx_hash"?: string | null,"status"?: string,"total_distributed_base_units": number,"winner_count": number
                  }
                  Update: {
                    "competition_id"?: string,"confirmed_at"?: string | null,"created_at"?: string,"cutoff_tie_count"?: number,"escrow_competition_id"?: number,"platform_fee_base_units"?: number,"result_hash"?: string,"scoring_version"?: string,"settlement_tx_hash"?: string | null,"status"?: string,"total_distributed_base_units"?: number,"winner_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "competition_settlements_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: true
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    }
                  ]
                },"competitions": {
                  Row: {
                    "admin_prize_pool": number,"competition_ends_at": string,"competition_starts_at": string,"created_at": string,"current_participants": number,"description": string | null,"entry_fee": number,"escrow_competition_id": number | null,"fp_prices_locked_at": string | null,"fp_pricing_version": string | null,"frequency": Database["public"]['Enums']["competition_frequency"],"gross_entry_pool": number,"id": string,"is_finalized": boolean,"is_published": boolean,"is_settled": boolean,"is_test": boolean,"max_entry_stake": number,"max_participants": number,"min_entry_stake": number,"name": string,"paused_from_status": Database["public"]['Enums']["competition_status"] | null,"platform_fee": number,"prize_pool": number,"published_at": string | null,"registration_closes_at": string,"registration_opens_at": string,"scoring_version": string,"squad_persistence": string,"status": Database["public"]['Enums']["competition_status"],"updated_at": string,"winner_selection_mode": string
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_prize_pool"?: number,"competition_ends_at": string,"competition_starts_at": string,"created_at"?: string,"current_participants"?: number,"description"?: string | null,"entry_fee": number,"escrow_competition_id"?: number | null,"fp_prices_locked_at"?: string | null,"fp_pricing_version"?: string | null,"frequency": Database["public"]['Enums']["competition_frequency"],"gross_entry_pool"?: number,"id"?: string,"is_finalized"?: boolean,"is_published"?: boolean,"is_settled"?: boolean,"is_test"?: boolean,"max_entry_stake"?: number,"max_participants": number,"min_entry_stake"?: number,"name": string,"paused_from_status"?: Database["public"]['Enums']["competition_status"] | null,"platform_fee"?: number,"prize_pool"?: number,"published_at"?: string | null,"registration_closes_at": string,"registration_opens_at": string,"scoring_version"?: string,"squad_persistence"?: string,"status"?: Database["public"]['Enums']["competition_status"],"updated_at"?: string,"winner_selection_mode"?: string
                  }
                  Update: {
                    "admin_prize_pool"?: number,"competition_ends_at"?: string,"competition_starts_at"?: string,"created_at"?: string,"current_participants"?: number,"description"?: string | null,"entry_fee"?: number,"escrow_competition_id"?: number | null,"fp_prices_locked_at"?: string | null,"fp_pricing_version"?: string | null,"frequency"?: Database["public"]['Enums']["competition_frequency"],"gross_entry_pool"?: number,"id"?: string,"is_finalized"?: boolean,"is_published"?: boolean,"is_settled"?: boolean,"is_test"?: boolean,"max_entry_stake"?: number,"max_participants"?: number,"min_entry_stake"?: number,"name"?: string,"paused_from_status"?: Database["public"]['Enums']["competition_status"] | null,"platform_fee"?: number,"prize_pool"?: number,"published_at"?: string | null,"registration_closes_at"?: string,"registration_opens_at"?: string,"scoring_version"?: string,"squad_persistence"?: string,"status"?: Database["public"]['Enums']["competition_status"],"updated_at"?: string,"winner_selection_mode"?: string
                  }
                  Relationships: [
                    
                  ]
                },"entries": {
                  Row: {
                    "competition_id": string,"created_at": string,"entry_stake": number,"final_rank": number | null,"final_score": number | null,"id": string,"squad_id": string,"status": Database["public"]['Enums']["entry_status"],"tx_hash": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "competition_id": string,"created_at"?: string,"entry_stake": number,"final_rank"?: number | null,"final_score"?: number | null,"id"?: string,"squad_id": string,"status"?: Database["public"]['Enums']["entry_status"],"tx_hash"?: string | null,"user_id": string
                  }
                  Update: {
                    "competition_id"?: string,"created_at"?: string,"entry_stake"?: number,"final_rank"?: number | null,"final_score"?: number | null,"id"?: string,"squad_id"?: string,"status"?: Database["public"]['Enums']["entry_status"],"tx_hash"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "entries_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "entries_squad_id_fkey"
      columns: ["squad_id"]
isOneToOne: false
      referencedRelation: "squads"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "entries_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"escrow_transactions": {
                  Row: {
                    "block_number": number | null,"chain_id": number,"competition_id": string | null,"confirmations": number,"confirmed_at": string | null,"contract_address": string,"created_at": string,"id": string,"idempotency_key": string,"payload": NonNullable<Json>,"status": string,"tx_hash": string | null,"tx_type": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "block_number"?: number | null,"chain_id"?: number,"competition_id"?: string | null,"confirmations"?: number,"confirmed_at"?: string | null,"contract_address": string,"created_at"?: string,"id"?: string,"idempotency_key": string,"payload"?: NonNullable<Json>,"status"?: string,"tx_hash"?: string | null,"tx_type": string,"user_id"?: string | null
                  }
                  Update: {
                    "block_number"?: number | null,"chain_id"?: number,"competition_id"?: string | null,"confirmations"?: number,"confirmed_at"?: string | null,"contract_address"?: string,"created_at"?: string,"id"?: string,"idempotency_key"?: string,"payload"?: NonNullable<Json>,"status"?: string,"tx_hash"?: string | null,"tx_type"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "escrow_transactions_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "escrow_transactions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"fp_ledger": {
                  Row: {
                    "actor_id": string | null,"balance_after": number,"competition_id": string | null,"created_at": string,"delta": number,"entry_type": string,"id": string,"idempotency_key": string,"metadata": NonNullable<Json>,"reason": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"balance_after": number,"competition_id"?: string | null,"created_at"?: string,"delta": number,"entry_type": string,"id"?: string,"idempotency_key": string,"metadata"?: NonNullable<Json>,"reason": string,"user_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"balance_after"?: number,"competition_id"?: string | null,"created_at"?: string,"delta"?: number,"entry_type"?: string,"id"?: string,"idempotency_key"?: string,"metadata"?: NonNullable<Json>,"reason"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fp_ledger_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fp_ledger_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fp_ledger_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"fp_wallets": {
                  Row: {
                    "balance": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "balance"?: number,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "balance"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fp_wallets_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"market_job_runs": {
                  Row: {
                    "attempt_count": number,"competition_id": string | null,"created_at": string,"details": NonNullable<Json>,"error_message": string | null,"finished_at": string | null,"id": string,"job_key": string,"job_name": string,"started_at": string,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt_count"?: number,"competition_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"error_message"?: string | null,"finished_at"?: string | null,"id"?: string,"job_key": string,"job_name": string,"started_at"?: string,"status": string,"updated_at"?: string
                  }
                  Update: {
                    "attempt_count"?: number,"competition_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"error_message"?: string | null,"finished_at"?: string | null,"id"?: string,"job_key"?: string,"job_name"?: string,"started_at"?: string,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "market_job_runs_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "action_url": string | null,"body": string,"category": string,"created_at": string,"id": string,"metadata": NonNullable<Json>,"read_at": string | null,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action_url"?: string | null,"body": string,"category"?: string,"created_at"?: string,"id"?: string,"metadata"?: NonNullable<Json>,"read_at"?: string | null,"title": string,"user_id": string
                  }
                  Update: {
                    "action_url"?: string | null,"body"?: string,"category"?: string,"created_at"?: string,"id"?: string,"metadata"?: NonNullable<Json>,"read_at"?: string | null,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"points_ledger": {
                  Row: {
                    "balance_after": number,"competition_id": string | null,"competition_score_id": string | null,"created_at": string,"created_by": string | null,"delta": number,"id": string,"idempotency_key": string,"metadata": NonNullable<Json>,"reason": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "balance_after": number,"competition_id"?: string | null,"competition_score_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"delta": number,"id"?: string,"idempotency_key": string,"metadata"?: NonNullable<Json>,"reason": string,"user_id": string
                  }
                  Update: {
                    "balance_after"?: number,"competition_id"?: string | null,"competition_score_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"delta"?: number,"id"?: string,"idempotency_key"?: string,"metadata"?: NonNullable<Json>,"reason"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "points_ledger_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "points_ledger_competition_score_id_fkey"
      columns: ["competition_score_id"]
isOneToOne: false
      referencedRelation: "competition_scores"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "points_ledger_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "points_ledger_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"points_wallets": {
                  Row: {
                    "balance": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "balance"?: number,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "balance"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "points_wallets_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"price_snapshots": {
                  Row: {
                    "coin_id": string,"competition_id": string | null,"created_at": string,"id": string,"is_fresh": boolean,"is_valid": boolean,"metadata": NonNullable<Json>,"price_usd": number,"provider_ref": string | null,"snapshot_type": Database["public"]['Enums']["snapshot_type"] | null,"source": Database["public"]['Enums']["price_source"],"timestamp": string
                  }
                  ComputedFields: never
                  Insert: {
                    "coin_id": string,"competition_id"?: string | null,"created_at"?: string,"id"?: string,"is_fresh"?: boolean,"is_valid"?: boolean,"metadata"?: NonNullable<Json>,"price_usd": number,"provider_ref"?: string | null,"snapshot_type"?: Database["public"]['Enums']["snapshot_type"] | null,"source"?: Database["public"]['Enums']["price_source"],"timestamp": string
                  }
                  Update: {
                    "coin_id"?: string,"competition_id"?: string | null,"created_at"?: string,"id"?: string,"is_fresh"?: boolean,"is_valid"?: boolean,"metadata"?: NonNullable<Json>,"price_usd"?: number,"provider_ref"?: string | null,"snapshot_type"?: Database["public"]['Enums']["snapshot_type"] | null,"source"?: Database["public"]['Enums']["price_source"],"timestamp"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "price_snapshots_coin_id_fkey"
      columns: ["coin_id"]
isOneToOne: false
      referencedRelation: "coins"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "price_snapshots_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "address": string | null,"avatar_url": string | null,"competitions_entered": number,"competitions_won": number,"created_at": string,"display_name": string | null,"id": string,"keep_squad_between_competitions": boolean,"onboarding_completed": boolean,"role": Database["public"]['Enums']["app_role"],"status": Database["public"]['Enums']["account_status"],"total_winnings": number,"updated_at": string,"usdc_balance": number,"username": string | null,"username_updated_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"avatar_url"?: string | null,"competitions_entered"?: number,"competitions_won"?: number,"created_at"?: string,"display_name"?: string | null,"id"?: string,"keep_squad_between_competitions"?: boolean,"onboarding_completed"?: boolean,"role"?: Database["public"]['Enums']["app_role"],"status"?: Database["public"]['Enums']["account_status"],"total_winnings"?: number,"updated_at"?: string,"usdc_balance"?: number,"username"?: string | null,"username_updated_at"?: string | null
                  }
                  Update: {
                    "address"?: string | null,"avatar_url"?: string | null,"competitions_entered"?: number,"competitions_won"?: number,"created_at"?: string,"display_name"?: string | null,"id"?: string,"keep_squad_between_competitions"?: boolean,"onboarding_completed"?: boolean,"role"?: Database["public"]['Enums']["app_role"],"status"?: Database["public"]['Enums']["account_status"],"total_winnings"?: number,"updated_at"?: string,"usdc_balance"?: number,"username"?: string | null,"username_updated_at"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"squad_coins": {
                  Row: {
                    "category": Database["public"]['Enums']["coin_category"],"coin_id": string,"created_at": string,"fp_price_snapshot": number,"id": string,"is_captain": boolean,"role": string,"squad_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category": Database["public"]['Enums']["coin_category"],"coin_id": string,"created_at"?: string,"fp_price_snapshot": number,"id"?: string,"is_captain"?: boolean,"role"?: string,"squad_id": string
                  }
                  Update: {
                    "category"?: Database["public"]['Enums']["coin_category"],"coin_id"?: string,"created_at"?: string,"fp_price_snapshot"?: number,"id"?: string,"is_captain"?: boolean,"role"?: string,"squad_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "squad_coins_coin_id_fkey"
      columns: ["coin_id"]
isOneToOne: false
      referencedRelation: "coins"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "squad_coins_squad_id_fkey"
      columns: ["squad_id"]
isOneToOne: false
      referencedRelation: "squads"
      referencedColumns: ["id"]
    }
                  ]
                },"squads": {
                  Row: {
                    "captain_coin_id": string | null,"competition_id": string | null,"created_at": string,"id": string,"is_snapshot": boolean,"name": string | null,"total_fp": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "captain_coin_id"?: string | null,"competition_id"?: string | null,"created_at"?: string,"id"?: string,"is_snapshot"?: boolean,"name"?: string | null,"total_fp"?: number,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "captain_coin_id"?: string | null,"competition_id"?: string | null,"created_at"?: string,"id"?: string,"is_snapshot"?: boolean,"name"?: string | null,"total_fp"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "squads_captain_coin_id_fkey"
      columns: ["captain_coin_id"]
isOneToOne: false
      referencedRelation: "coins"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "squads_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "squads_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"usdc_accounts": {
                  Row: {
                    "account_type": string,"balance_base_units": number,"competition_id": string | null,"created_at": string,"id": string,"owner_user_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_type": string,"balance_base_units"?: number,"competition_id"?: string | null,"created_at"?: string,"id"?: string,"owner_user_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "account_type"?: string,"balance_base_units"?: number,"competition_id"?: string | null,"created_at"?: string,"id"?: string,"owner_user_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "usdc_accounts_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usdc_accounts_owner_user_id_fkey"
      columns: ["owner_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"usdc_chain_cursors": {
                  Row: {
                    "chain_id": number,"contract_address": string,"last_processed_block": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "chain_id": number,"contract_address": string,"last_processed_block"?: number,"updated_at"?: string
                  }
                  Update: {
                    "chain_id"?: number,"contract_address"?: string,"last_processed_block"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"usdc_deposit_addresses": {
                  Row: {
                    "chain_id": number,"created_at": string,"deposit_address": string,"derivation_ref": string | null,"key_provider": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "chain_id"?: number,"created_at"?: string,"deposit_address": string,"derivation_ref"?: string | null,"key_provider"?: string,"user_id": string
                  }
                  Update: {
                    "chain_id"?: number,"created_at"?: string,"deposit_address"?: string,"derivation_ref"?: string | null,"key_provider"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "usdc_deposit_addresses_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"usdc_deposit_events": {
                  Row: {
                    "amount_base_units": number,"block_number": number,"chain_id": number,"confirmations": number,"created_at": string,"from_address": string,"id": string,"journal_entry_id": string | null,"log_index": number,"recipient_user_id": string,"to_address": string,"token_address": string,"tx_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_base_units": number,"block_number": number,"chain_id"?: number,"confirmations": number,"created_at"?: string,"from_address": string,"id"?: string,"journal_entry_id"?: string | null,"log_index": number,"recipient_user_id": string,"to_address": string,"token_address": string,"tx_hash": string
                  }
                  Update: {
                    "amount_base_units"?: number,"block_number"?: number,"chain_id"?: number,"confirmations"?: number,"created_at"?: string,"from_address"?: string,"id"?: string,"journal_entry_id"?: string | null,"log_index"?: number,"recipient_user_id"?: string,"to_address"?: string,"token_address"?: string,"tx_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "usdc_deposit_events_journal_entry_id_fkey"
      columns: ["journal_entry_id"]
isOneToOne: false
      referencedRelation: "usdc_journal_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usdc_deposit_events_recipient_user_id_fkey"
      columns: ["recipient_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"usdc_journal_entries": {
                  Row: {
                    "chain_id": number,"competition_id": string | null,"created_at": string,"created_by": string | null,"entry_type": string,"id": string,"idempotency_key": string,"metadata": NonNullable<Json>,"tx_hash": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "chain_id"?: number,"competition_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"entry_type": string,"id"?: string,"idempotency_key": string,"metadata"?: NonNullable<Json>,"tx_hash"?: string | null
                  }
                  Update: {
                    "chain_id"?: number,"competition_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"entry_type"?: string,"id"?: string,"idempotency_key"?: string,"metadata"?: NonNullable<Json>,"tx_hash"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "usdc_journal_entries_competition_id_fkey"
      columns: ["competition_id"]
isOneToOne: false
      referencedRelation: "competitions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usdc_journal_entries_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"usdc_ledger_lines": {
                  Row: {
                    "account_id": string,"amount_base_units": number,"balance_after_base_units": number,"created_at": string,"direction": string,"id": string,"journal_entry_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"amount_base_units": number,"balance_after_base_units": number,"created_at"?: string,"direction": string,"id"?: string,"journal_entry_id": string
                  }
                  Update: {
                    "account_id"?: string,"amount_base_units"?: number,"balance_after_base_units"?: number,"created_at"?: string,"direction"?: string,"id"?: string,"journal_entry_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "usdc_ledger_lines_account_id_fkey"
      columns: ["account_id"]
isOneToOne: false
      referencedRelation: "usdc_accounts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usdc_ledger_lines_journal_entry_id_fkey"
      columns: ["journal_entry_id"]
isOneToOne: false
      referencedRelation: "usdc_journal_entries"
      referencedColumns: ["id"]
    }
                  ]
                },"usdc_withdrawals": {
                  Row: {
                    "amount_base_units": number,"chain_id": number,"created_at": string,"destination_address": string,"failure_reason": string | null,"id": string,"idempotency_key": string,"mfa_verified": boolean,"reserve_journal_entry_id": string | null,"settlement_journal_entry_id": string | null,"status": string,"tx_hash": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_base_units": number,"chain_id"?: number,"created_at"?: string,"destination_address": string,"failure_reason"?: string | null,"id"?: string,"idempotency_key": string,"mfa_verified"?: boolean,"reserve_journal_entry_id"?: string | null,"settlement_journal_entry_id"?: string | null,"status"?: string,"tx_hash"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "amount_base_units"?: number,"chain_id"?: number,"created_at"?: string,"destination_address"?: string,"failure_reason"?: string | null,"id"?: string,"idempotency_key"?: string,"mfa_verified"?: boolean,"reserve_journal_entry_id"?: string | null,"settlement_journal_entry_id"?: string | null,"status"?: string,"tx_hash"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "usdc_withdrawals_reserve_journal_entry_id_fkey"
      columns: ["reserve_journal_entry_id"]
isOneToOne: false
      referencedRelation: "usdc_journal_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usdc_withdrawals_settlement_journal_entry_id_fkey"
      columns: ["settlement_journal_entry_id"]
isOneToOne: false
      referencedRelation: "usdc_journal_entries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "usdc_withdrawals_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"wallet_accounts": {
                  Row: {
                    "address": string | null,"chain_id": number,"created_at": string,"id": string,"last_error": string | null,"provider": string,"provider_user_id": string | null,"provider_wallet_id": string | null,"status": Database["public"]['Enums']["wallet_status"],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"chain_id"?: number,"created_at"?: string,"id"?: string,"last_error"?: string | null,"provider"?: string,"provider_user_id"?: string | null,"provider_wallet_id"?: string | null,"status"?: Database["public"]['Enums']["wallet_status"],"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "address"?: string | null,"chain_id"?: number,"created_at"?: string,"id"?: string,"last_error"?: string | null,"provider"?: string,"provider_user_id"?: string | null,"provider_wallet_id"?: string | null,"status"?: Database["public"]['Enums']["wallet_status"],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "wallet_accounts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "admin_award_fp":
{ Args: { "p_administrator_id": string,"p_amount": number,"p_idempotency_key": string,"p_metadata"?: Json,"p_reason": string,"p_recipient_id": string }; Returns: {
              "actor_id": string | null,
"balance_after": number,
"competition_id": string | null,
"created_at": string,
"delta": number,
"entry_type": string,
"id": string,
"idempotency_key": string,
"metadata": NonNullable<Json>,
"reason": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "fp_ledger"
        isOneToOne: true
        isSetofReturn: false
      } },
"apply_fp_ledger_entry":
{ Args: { "p_actor_id"?: string,"p_competition_id"?: string,"p_delta": number,"p_entry_type": string,"p_idempotency_key": string,"p_metadata"?: Json,"p_reason": string,"p_user_id": string }; Returns: {
              "actor_id": string | null,
"balance_after": number,
"competition_id": string | null,
"created_at": string,
"delta": number,
"entry_type": string,
"id": string,
"idempotency_key": string,
"metadata": NonNullable<Json>,
"reason": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "fp_ledger"
        isOneToOne: true
        isSetofReturn: false
      } },
"apply_points_ledger_entry":
{ Args: { "p_competition_id"?: string,"p_competition_score_id"?: string,"p_created_by"?: string,"p_delta": number,"p_idempotency_key": string,"p_metadata"?: Json,"p_reason": string,"p_user_id": string }; Returns: {
              "balance_after": number,
"competition_id": string | null,
"competition_score_id": string | null,
"created_at": string,
"created_by": string | null,
"delta": number,
"id": string,
"idempotency_key": string,
"metadata": NonNullable<Json>,
"reason": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "points_ledger"
        isOneToOne: true
        isSetofReturn: false
      } },
"assign_user_deposit_address":
{ Args: { "p_deposit_address": string,"p_derivation_ref"?: string,"p_key_provider"?: string,"p_user_id": string }; Returns: string
                           },
"bootstrap_admin":
{ Args: { "p_reason": string,"p_role": Database["public"]['Enums']["app_role"],"p_user_id": string }; Returns: undefined
                           },
"claim_market_job":
{ Args: { "p_competition_id"?: string,"p_job_key": string,"p_job_name": string,"p_stale_after_seconds"?: number }; Returns: {
              "claimed": boolean,"job_attempt_count": number,"job_id": string,"job_status": string
            }[]
                           },
"competition_status_transition_allowed":
{ Args: { "p_from": Database["public"]['Enums']["competition_status"],"p_to": Database["public"]['Enums']["competition_status"] }; Returns: boolean
                           },
"confirm_usdc_competition_entry_to_escrow":
{ Args: { "p_competition_id": string,"p_escrow_contract_address": string,"p_idempotency_key": string,"p_stake_base_units": number,"p_tx_hash": string,"p_user_id": string }; Returns: string
                           },
"confirm_usdc_withdrawal":
{ Args: { "p_tx_hash": string,"p_withdrawal_id": string }; Returns: string
                           },
"credit_usdc_competition_prize":
{ Args: { "p_amount_base_units": number,"p_competition_id": string,"p_idempotency_key": string,"p_tx_hash": string,"p_user_id": string }; Returns: string
                           },
"record_competition_prize_credit_failure":
{ Args: { "p_claim_id": string,"p_error": string }; Returns: undefined
                           },
"verify_and_credit_competition_prize":
{ Args: { "p_claimed_amount_base_units": number,"p_competition_id": string,"p_idempotency_key": string,"p_log_index": number,"p_tx_hash": string,"p_user_id": string,"p_winner_address": string }; Returns: Json
                           },
"credit_verified_usdc_deposit":
{ Args: { "p_amount_base_units": number,"p_block_number": number,"p_chain_id": number,"p_confirmations": number,"p_from_address": string,"p_log_index": number,"p_recipient_user_id": string,"p_to_address": string,"p_token_address": string,"p_tx_hash": string }; Returns: string
                           },
"draft_test_catalogue_enabled":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"ensure_fp_wallet":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"ensure_points_wallet":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"ensure_usdc_account":
{ Args: { "p_account_type": string,"p_competition_id"?: string,"p_owner_user_id"?: string }; Returns: string
                           },
"get_my_competition_entry":
{ Args: { "p_competition_id": string }; Returns: Json
                           },
"get_my_draft_squad":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_my_fp_wallet":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_my_usdc_wallet":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_public_profile":
{ Args: { "username_input": string }; Returns: {
              "avatar_url": string,"competitions_entered": number,"competitions_won": number,"created_at": string,"display_name": string,"id": string,"status": Database["public"]['Enums']["account_status"],"username": string
            }[]
                           },
"get_squad_config":
{ Args: Record<PropertyKey, never>; Returns: {
              "budget_fp": number,"captain_multiplier": number,"max_size": number,"min_size": number
            }[]
                           },
"is_founding_super_admin":
{ Args: { "p_user_id": string }; Returns: boolean
                           },
"is_reserved_username":
{ Args: { "candidate": string }; Returns: boolean
                           },
"is_stablecoin_coin":
{ Args: { "p_name": string,"p_provider_id": string,"p_symbol": string }; Returns: boolean
                           },
"is_username_available":
{ Args: { "candidate": string }; Returns: boolean
                           },
"join_competition":
{ Args: { "p_competition_id": string }; Returns: Json
                           },
"leave_competition":
{ Args: { "p_competition_id": string }; Returns: Json
                           },
"lock_competition_coin_prices":
{ Args: { "p_competition_id": string }; Returns: number
                           },
"manage_user_role":
{ Args: { "p_actor_id": string,"p_allow_admin_grant"?: boolean,"p_next_role": Database["public"]['Enums']["app_role"],"p_reason": string,"p_target_user_id": string }; Returns: {
              "audit_log_id": number,"next_role": Database["public"]['Enums']["app_role"],"previous_role": Database["public"]['Enums']["app_role"],"target_user_id": string,"updated_at": string
            }[]
                           },
"manage_user_status":
{ Args: { "p_actor_id": string,"p_next_status": Database["public"]['Enums']["account_status"],"p_reason": string,"p_target_user_id": string }; Returns: {
              "audit_log_id": number,"next_status": Database["public"]['Enums']["account_status"],"previous_status": Database["public"]['Enums']["account_status"],"target_user_id": string,"updated_at": string
            }[]
                           },
"next_usdc_deposit_derivation_index":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"reconcile_usdc_treasury":
{ Args: { "p_onchain_treasury_base_units": number }; Returns: {
              "delta_base_units": number,"is_solvent": boolean,"onchain_treasury": number,"total_competition_pools": number,"total_liabilities": number,"total_user_available": number,"total_user_reserved": number,"total_withdrawal_pending": number
            }[]
                           },
"record_usdc_admin_prize_contribution":
{ Args: { "p_admin_user_id": string,"p_admin_wallet_address": string,"p_competition_id": string,"p_escrow_contract_address": string,"p_gross_amount_base_units": number,"p_idempotency_key": string,"p_tx_hash": string }; Returns: string
                           },
"refund_usdc_admin_prize_contribution":
{ Args: { "p_admin_user_id": string,"p_competition_id": string,"p_gross_amount_base_units": number,"p_idempotency_key": string,"p_tx_hash": string }; Returns: string
                           },
"refund_usdc_competition_entry":
{ Args: { "p_already_in_pool": boolean,"p_competition_id": string,"p_idempotency_key": string,"p_stake_base_units": number,"p_tx_hash": string,"p_user_id": string }; Returns: string
                           },
"release_usdc_withdrawal_reservation":
{ Args: { "p_failure_reason": string,"p_withdrawal_id": string }; Returns: string
                           },
"request_usdc_withdrawal":
{ Args: { "p_amount_base_units": number,"p_destination_address": string,"p_idempotency_key": string,"p_mfa_verified": boolean,"p_user_id": string }; Returns: string
                           },
"reserve_usdc_competition_entry":
{ Args: { "p_competition_id": string,"p_idempotency_key": string,"p_max_stake_base_units": number,"p_min_stake_base_units": number,"p_stake_base_units": number,"p_user_id": string }; Returns: string
                           },
"save_draft_squad":
{ Args: { "p_captain_coin_id": string,"p_coin_ids": (string)[],"p_name": string,"p_squad_id": string,"p_substitute_coin_ids"?: (string)[] }; Returns: {
              "captain_coin_id": string,"coin_count": number,"saved_at": string,"squad_id": string,"total_fp": number,"user_id": string
            }[]
                           }
          }
          Enums: {
            "account_status": "active"|"suspended"|"deleted","app_role": "user"|"admin"|"super_admin"|"moderator","coin_category": "L1"|"L2"|"DeFi"|"Gaming"|"RWA","competition_frequency": "daily"|"weekly","competition_status": "upcoming"|"registration_open"|"registration_closed"|"in_progress"|"completed"|"settled"|"cancelled"|"paused","entry_status": "pending"|"confirmed"|"failed"|"refunded","price_source": "coingecko"|"manual","snapshot_type": "opening"|"closing","wallet_status": "not_configured"|"pending"|"ready"|"failed"|"disabled"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "account_status": ["active", "suspended", "deleted"],"app_role": ["user", "admin", "super_admin", "moderator"],"coin_category": ["L1", "L2", "DeFi", "Gaming", "RWA"],"competition_frequency": ["daily", "weekly"],"competition_status": ["upcoming", "registration_open", "registration_closed", "in_progress", "completed", "settled", "cancelled", "paused"],"entry_status": ["pending", "confirmed", "failed", "refunded"],"price_source": ["coingecko", "manual"],"snapshot_type": ["opening", "closing"],"wallet_status": ["not_configured", "pending", "ready", "failed", "disabled"]
          }
        }
} as const
