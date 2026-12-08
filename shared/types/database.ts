export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      coins: {
        Row: {
          id: string;
          symbol: string;
          name: string;
          category: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
          coingecko_id: string;
          fp_price: number | null;
          icon_url: string | null;
          is_active: boolean;
          is_test: boolean;
          price_provider: string;
          price_provider_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          symbol: string;
          name: string;
          category: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
          coingecko_id: string;
          fp_price?: number | null;
          icon_url?: string | null;
          is_active?: boolean;
          is_test?: boolean;
          price_provider?: string;
          price_provider_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          symbol?: string;
          name?: string;
          category?: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
          coingecko_id?: string;
          fp_price?: number | null;
          icon_url?: string | null;
          is_active?: boolean;
          is_test?: boolean;
          price_provider?: string;
          price_provider_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      competitions: {
        Row: {
          id: string;
          name: string;
          description: string | null;
          frequency: 'daily' | 'weekly';
          status: 'upcoming' | 'registration_open' | 'registration_closed' | 'in_progress' | 'completed' | 'settled' | 'cancelled' | 'paused';
          entry_fee: string;
          max_participants: number;
          current_participants: number;
          registration_opens_at: string;
          registration_closes_at: string;
          competition_starts_at: string;
          competition_ends_at: string;
          gross_entry_pool: string;
          platform_fee: string;
          prize_pool: string;
          is_finalized: boolean;
          is_settled: boolean;
          is_published: boolean;
          published_at: string | null;
          paused_from_status: 'upcoming' | 'registration_open' | 'registration_closed' | 'in_progress' | 'completed' | 'settled' | 'cancelled' | 'paused' | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string | null;
          frequency: 'daily' | 'weekly';
          status?: 'upcoming' | 'registration_open' | 'registration_closed' | 'in_progress' | 'completed' | 'settled' | 'cancelled' | 'paused';
          entry_fee: string;
          max_participants: number;
          current_participants?: number;
          registration_opens_at: string;
          registration_closes_at: string;
          competition_starts_at: string;
          competition_ends_at: string;
          gross_entry_pool?: string;
          platform_fee?: string;
          prize_pool?: string;
          is_finalized?: boolean;
          is_settled?: boolean;
          is_published?: boolean;
          published_at?: string | null;
          paused_from_status?: 'upcoming' | 'registration_open' | 'registration_closed' | 'in_progress' | 'completed' | 'settled' | 'cancelled' | 'paused' | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string | null;
          frequency?: 'daily' | 'weekly';
          status?: 'upcoming' | 'registration_open' | 'registration_closed' | 'in_progress' | 'completed' | 'settled' | 'cancelled' | 'paused';
          entry_fee?: string;
          max_participants?: number;
          current_participants?: number;
          registration_opens_at?: string;
          registration_closes_at?: string;
          competition_starts_at?: string;
          competition_ends_at?: string;
          gross_entry_pool?: string;
          platform_fee?: string;
          prize_pool?: string;
          is_finalized?: boolean;
          is_settled?: boolean;
          is_published?: boolean;
          published_at?: string | null;
          paused_from_status?: 'upcoming' | 'registration_open' | 'registration_closed' | 'in_progress' | 'completed' | 'settled' | 'cancelled' | 'paused' | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      squads: {
        Row: {
          id: string;
          user_id: string;
          competition_id: string | null;
          name: string | null;
          captain_coin_id: string | null;
          total_fp: number;
          is_snapshot: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          competition_id?: string | null;
          name?: string | null;
          captain_coin_id?: string | null;
          total_fp?: number;
          is_snapshot?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          competition_id?: string | null;
          name?: string | null;
          captain_coin_id?: string | null;
          total_fp?: number;
          is_snapshot?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'squads_competition_id_fkey';
            columns: ['competition_id'];
            isOneToOne: false;
            referencedRelation: 'competitions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'squads_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          }
        ];
      };
      squad_coins: {
        Row: {
          id: string;
          squad_id: string;
          coin_id: string;
          category: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
          fp_price_snapshot: number;
          is_captain: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          squad_id: string;
          coin_id: string;
          category: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
          fp_price_snapshot: number;
          is_captain?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          squad_id?: string;
          coin_id?: string;
          category?: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
          fp_price_snapshot?: number;
          is_captain?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'squad_coins_squad_id_fkey';
            columns: ['squad_id'];
            isOneToOne: false;
            referencedRelation: 'squads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'squad_coins_coin_id_fkey';
            columns: ['coin_id'];
            isOneToOne: false;
            referencedRelation: 'coins';
            referencedColumns: ['id'];
          }
        ];
      };
      entries: {
        Row: {
          id: string;
          competition_id: string;
          user_id: string;
          squad_id: string;
          entry_stake: string;
          tx_hash: string | null;
          status: 'pending' | 'confirmed' | 'failed' | 'refunded';
          final_score: number | null;
          final_rank: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          competition_id: string;
          user_id: string;
          squad_id: string;
          entry_stake: string;
          tx_hash?: string | null;
          status?: 'pending' | 'confirmed' | 'failed' | 'refunded';
          final_score?: number | null;
          final_rank?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          competition_id?: string;
          user_id?: string;
          squad_id?: string;
          entry_stake?: string;
          tx_hash?: string | null;
          status?: 'pending' | 'confirmed' | 'failed' | 'refunded';
          final_score?: number | null;
          final_rank?: number | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'entries_competition_id_fkey';
            columns: ['competition_id'];
            isOneToOne: false;
            referencedRelation: 'competitions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'entries_squad_id_fkey';
            columns: ['squad_id'];
            isOneToOne: false;
            referencedRelation: 'squads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'entries_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          }
        ];
      };
      price_snapshots: {
        Row: {
          id: string;
          coin_id: string;
          price_usd: number;
          timestamp: string;
          source: 'coingecko' | 'manual';
          provider_ref: string | null;
          competition_id: string | null;
          snapshot_type: 'opening' | 'closing' | null;
          is_fresh: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          coin_id: string;
          price_usd: number;
          timestamp: string;
          source?: 'coingecko' | 'manual';
          provider_ref?: string | null;
          competition_id?: string | null;
          snapshot_type?: 'opening' | 'closing' | null;
          is_fresh?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          coin_id?: string;
          price_usd?: number;
          timestamp?: string;
          source?: 'coingecko' | 'manual';
          provider_ref?: string | null;
          competition_id?: string | null;
          snapshot_type?: 'opening' | 'closing' | null;
          is_fresh?: boolean;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'price_snapshots_coin_id_fkey';
            columns: ['coin_id'];
            isOneToOne: false;
            referencedRelation: 'coins';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'price_snapshots_competition_id_fkey';
            columns: ['competition_id'];
            isOneToOne: false;
            referencedRelation: 'competitions';
            referencedColumns: ['id'];
          }
        ];
      };
      profiles: {
        Row: {
          id: string;
          address: string | null;
          username: string | null;
          display_name: string | null;
          avatar_url: string | null;
          role: 'user' | 'moderator' | 'admin' | 'super_admin';
          status: 'active' | 'suspended' | 'deleted';
          onboarding_completed: boolean;
          username_updated_at: string | null;
          usdc_balance: string;
          total_winnings: string;
          competitions_entered: number;
          competitions_won: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          address?: string | null;
          username?: string | null;
          display_name?: string | null;
          avatar_url?: string | null;
          role?: 'user' | 'moderator' | 'admin' | 'super_admin';
          status?: 'active' | 'suspended' | 'deleted';
          onboarding_completed?: boolean;
          username_updated_at?: string | null;
          usdc_balance?: string;
          total_winnings?: string;
          competitions_entered?: number;
          competitions_won?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          address?: string | null;
          username?: string | null;
          display_name?: string | null;
          avatar_url?: string | null;
          role?: 'user' | 'moderator' | 'admin' | 'super_admin';
          status?: 'active' | 'suspended' | 'deleted';
          onboarding_completed?: boolean;
          username_updated_at?: string | null;
          usdc_balance?: string;
          total_winnings?: string;
          competitions_entered?: number;
          competitions_won?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      wallet_accounts: {
        Row: {
          id: string;
          user_id: string;
          provider: string;
          provider_user_id: string | null;
          provider_wallet_id: string | null;
          address: string | null;
          chain_id: number;
          status: 'not_configured' | 'pending' | 'ready' | 'failed' | 'disabled';
          last_error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          provider?: string;
          provider_user_id?: string | null;
          provider_wallet_id?: string | null;
          address?: string | null;
          chain_id?: number;
          status?: 'not_configured' | 'pending' | 'ready' | 'failed' | 'disabled';
          last_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          provider?: string;
          provider_user_id?: string | null;
          provider_wallet_id?: string | null;
          address?: string | null;
          chain_id?: number;
          status?: 'not_configured' | 'pending' | 'ready' | 'failed' | 'disabled';
          last_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'wallet_accounts_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          }
        ];
      };
      admin_audit_logs: {
        Row: {
          id: number;
          actor_id: string | null;
          actor_role: 'user' | 'moderator' | 'admin' | 'super_admin' | null;
          action: string;
          target_type: string | null;
          target_id: string | null;
          details: Json;
          created_at: string;
        };
        Insert: {
          id?: number;
          actor_id?: string | null;
          actor_role?: 'user' | 'moderator' | 'admin' | 'super_admin' | null;
          action: string;
          target_type?: string | null;
          target_id?: string | null;
          details?: Json;
          created_at?: string;
        };
        Update: {
          id?: number;
          actor_id?: string | null;
          actor_role?: 'user' | 'moderator' | 'admin' | 'super_admin' | null;
          action?: string;
          target_type?: string | null;
          target_id?: string | null;
          details?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'admin_audit_logs_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          }
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      is_username_available: {
        Args: { candidate: string };
        Returns: boolean;
      };
      get_public_profile: {
        Args: { username_input: string };
        Returns: {
          id: string;
          username: string | null;
          display_name: string | null;
          avatar_url: string | null;
          status: 'active' | 'suspended' | 'deleted';
          competitions_entered: number;
          competitions_won: number;
          created_at: string;
        }[];
      };
      bootstrap_admin: {
        Args: {
          p_user_id: string;
          p_role: 'admin' | 'super_admin';
          p_reason: string;
        };
        Returns: undefined;
      };
    };
    Enums: {
      coin_category: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
      competition_frequency: 'daily' | 'weekly';
      competition_status: 'upcoming' | 'registration_open' | 'registration_closed' | 'in_progress' | 'completed' | 'settled' | 'cancelled' | 'paused';
      entry_status: 'pending' | 'confirmed' | 'failed' | 'refunded';
      price_source: 'coingecko' | 'manual';
      snapshot_type: 'opening' | 'closing';
      app_role: 'user' | 'moderator' | 'admin' | 'super_admin';
      account_status: 'active' | 'suspended' | 'deleted';
      wallet_status: 'not_configured' | 'pending' | 'ready' | 'failed' | 'disabled';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
}