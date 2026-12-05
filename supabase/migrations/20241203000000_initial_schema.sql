-- Initial schema for Crypto Fantasy League
-- This migration creates all core tables with proper constraints and relationships

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Custom enum types
CREATE TYPE coin_category AS ENUM ('L1', 'L2', 'DeFi', 'Gaming', 'RWA');
CREATE TYPE competition_frequency AS ENUM ('daily', 'weekly');
CREATE TYPE competition_status AS ENUM (
    'upcoming',
    'registration_open',
    'registration_closed',
    'in_progress',
    'completed',
    'settled',
    'cancelled'
);
CREATE TYPE entry_status AS ENUM ('pending', 'confirmed', 'failed', 'refunded');
CREATE TYPE price_source AS ENUM ('coingecko', 'manual');
CREATE TYPE snapshot_type AS ENUM ('opening', 'closing');

-- profiles table
CREATE TABLE profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    address TEXT NOT NULL UNIQUE,
    username TEXT,
    avatar_url TEXT,
    usdc_balance NUMERIC(78, 0) NOT NULL DEFAULT 0,
    total_winnings NUMERIC(78, 0) NOT NULL DEFAULT 0,
    competitions_entered INTEGER NOT NULL DEFAULT 0,
    competitions_won INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- coins table
CREATE TABLE coins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    symbol TEXT NOT NULL,
    name TEXT NOT NULL,
    category coin_category NOT NULL,
    coingecko_id TEXT NOT NULL UNIQUE,
    fp_price INTEGER,
    icon_url TEXT,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    price_provider TEXT NOT NULL DEFAULT 'coingecko',
    price_provider_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(symbol, category)
);

-- competitions table
CREATE TABLE competitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    frequency competition_frequency NOT NULL,
    status competition_status NOT NULL DEFAULT 'upcoming',
    entry_fee NUMERIC(78, 0) NOT NULL,
    max_participants INTEGER NOT NULL,
    current_participants INTEGER NOT NULL DEFAULT 0,
    registration_opens_at TIMESTAMPTZ NOT NULL,
    registration_closes_at TIMESTAMPTZ NOT NULL,
    competition_starts_at TIMESTAMPTZ NOT NULL,
    competition_ends_at TIMESTAMPTZ NOT NULL,
    gross_entry_pool NUMERIC(78, 0) NOT NULL DEFAULT 0,
    platform_fee NUMERIC(78, 0) NOT NULL DEFAULT 0,
    prize_pool NUMERIC(78, 0) NOT NULL DEFAULT 0,
    is_finalized BOOLEAN NOT NULL DEFAULT FALSE,
    is_settled BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT valid_registration_window CHECK (registration_opens_at < registration_closes_at),
    CONSTRAINT valid_competition_window CHECK (competition_starts_at < competition_ends_at),
    CONSTRAINT valid_registration_before_competition CHECK (registration_closes_at <= competition_starts_at),
    CONSTRAINT positive_entry_fee CHECK (entry_fee > 0),
    CONSTRAINT positive_max_participants CHECK (max_participants > 0)
);

-- squads table
CREATE TABLE squads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    competition_id UUID REFERENCES competitions(id) ON DELETE SET NULL,
    name TEXT,
    captain_coin_id UUID REFERENCES coins(id) ON DELETE SET NULL,
    total_fp INTEGER NOT NULL DEFAULT 0,
    is_snapshot BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- squad_coins table (junction table with category and captain info)
CREATE TABLE squad_coins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    squad_id UUID NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
    coin_id UUID NOT NULL REFERENCES coins(id) ON DELETE RESTRICT,
    category coin_category NOT NULL,
    fp_price_snapshot INTEGER NOT NULL,
    is_captain BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(squad_id, coin_id),
    UNIQUE(squad_id, category)
);

-- entries table
CREATE TABLE entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competition_id UUID NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    squad_id UUID NOT NULL REFERENCES squads(id) ON DELETE RESTRICT,
    entry_stake NUMERIC(78, 0) NOT NULL,
    tx_hash TEXT,
    status entry_status NOT NULL DEFAULT 'pending',
    final_score NUMERIC(20, 10),
    final_rank INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(competition_id, user_id)
);

-- price_snapshots table
CREATE TABLE price_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    coin_id UUID NOT NULL REFERENCES coins(id) ON DELETE CASCADE,
    price_usd NUMERIC(20, 10) NOT NULL,
    timestamp TIMESTAMPTZ NOT NULL,
    source price_source NOT NULL DEFAULT 'coingecko',
    provider_ref TEXT,
    competition_id UUID REFERENCES competitions(id) ON DELETE SET NULL,
    snapshot_type snapshot_type,
    is_fresh BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(coin_id, timestamp, competition_id, snapshot_type)
);

-- Indexes for common queries
CREATE INDEX idx_coins_category_active ON coins(category, is_active);
CREATE INDEX idx_coins_coingecko_id ON coins(coingecko_id);
CREATE INDEX idx_competitions_status ON competitions(status);
CREATE INDEX idx_competitions_frequency ON competitions(frequency);
CREATE INDEX idx_competitions_registration_window ON competitions(registration_opens_at, registration_closes_at);
CREATE INDEX idx_squads_user_id ON squads(user_id);
CREATE INDEX idx_squads_competition_id ON squads(competition_id);
CREATE INDEX idx_squad_coins_squad_id ON squad_coins(squad_id);
CREATE INDEX idx_squad_coins_coin_id ON squad_coins(coin_id);
CREATE INDEX idx_entries_competition_id ON entries(competition_id);
CREATE INDEX idx_entries_user_id ON entries(user_id);
CREATE INDEX idx_entries_status ON entries(status);
CREATE INDEX idx_price_snapshots_coin_id ON price_snapshots(coin_id);
CREATE INDEX idx_price_snapshots_competition ON price_snapshots(competition_id, snapshot_type);
CREATE INDEX idx_price_snapshots_timestamp ON price_snapshots(timestamp);
CREATE INDEX idx_profiles_address ON profiles(address);

-- Updated_at trigger function
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Apply updated_at triggers
CREATE TRIGGER update_profiles_updated_at BEFORE UPDATE ON profiles
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_coins_updated_at BEFORE UPDATE ON coins
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_competitions_updated_at BEFORE UPDATE ON competitions
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_squads_updated_at BEFORE UPDATE ON squads
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS policies will be added in a separate migration