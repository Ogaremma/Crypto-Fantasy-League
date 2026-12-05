-- Row Level Security policies for Crypto Fantasy League
-- This migration enables RLS and creates policies for all tables

-- Enable RLS on all tables
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE coins ENABLE ROW LEVEL SECURITY;
ALTER TABLE competitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE squads ENABLE ROW LEVEL SECURITY;
ALTER TABLE squad_coins ENABLE ROW LEVEL SECURITY;
ALTER TABLE entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_snapshots ENABLE ROW LEVEL SECURITY;

-- profiles: Users can only access their own profile
-- Public users cannot read profiles (privacy)
CREATE POLICY "Users can view own profile" ON profiles
    FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Users can update own profile" ON profiles
    FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- Service role can do anything (for admin operations)
CREATE POLICY "Service role full access profiles" ON profiles
    FOR ALL USING (auth.role() = 'service_role');

-- coins: Public read access for active coins only
CREATE POLICY "Public can read active coins" ON coins
    FOR SELECT USING (is_active = TRUE);

-- Service role can manage all coins
CREATE POLICY "Service role full access coins" ON coins
    FOR ALL USING (auth.role() = 'service_role');

-- competitions: Public read access for published competition info
-- Only non-cancelled competitions are visible
CREATE POLICY "Public can read published competitions" ON competitions
    FOR SELECT USING (status != 'cancelled');

-- Service role can manage all competitions
CREATE POLICY "Service role full access competitions" ON competitions
    FOR ALL USING (auth.role() = 'service_role');

-- squads: Users can only access their own squads
-- Public cannot read squads (they're private until competition ends)
CREATE POLICY "Users can view own squads" ON squads
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can create own squads" ON squads
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own squads before registration closes" ON squads
    FOR UPDATE USING (
        auth.uid() = user_id
        AND (
            competition_id IS NULL
            OR EXISTS (
                SELECT 1 FROM competitions c
                WHERE c.id = squads.competition_id
                AND c.registration_closes_at > NOW()
                AND c.status IN ('upcoming', 'registration_open')
            )
        )
    ) WITH CHECK (auth.uid() = user_id);

-- Service role full access
CREATE POLICY "Service role full access squads" ON squads
    FOR ALL USING (auth.role() = 'service_role');

-- squad_coins: Access follows squad ownership
CREATE POLICY "Users can view own squad coins" ON squad_coins
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM squads s
            WHERE s.id = squad_coins.squad_id
            AND s.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can manage own squad coins before registration closes" ON squad_coins
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM squads s
            JOIN competitions c ON c.id = s.competition_id
            WHERE s.id = squad_coins.squad_id
            AND s.user_id = auth.uid()
            AND (c.registration_closes_at > NOW() OR s.competition_id IS NULL)
            AND c.status IN ('upcoming', 'registration_open')
        )
    ) WITH CHECK (
        EXISTS (
            SELECT 1 FROM squads s
            JOIN competitions c ON c.id = s.competition_id
            WHERE s.id = squad_coins.squad_id
            AND s.user_id = auth.uid()
            AND (c.registration_closes_at > NOW() OR s.competition_id IS NULL)
            AND c.status IN ('upcoming', 'registration_open')
        )
    );

-- Service role full access
CREATE POLICY "Service role full access squad_coins" ON squad_coins
    FOR ALL USING (auth.role() = 'service_role');

-- entries: Users can view their own entries
-- Public can view finalized leaderboard data (entries with final_rank set)
CREATE POLICY "Users can view own entries" ON entries
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Public can view finalized leaderboard" ON entries
    FOR SELECT USING (
        final_rank IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM competitions c
            WHERE c.id = entries.competition_id
            AND c.is_finalized = TRUE
            AND c.status IN ('completed', 'settled')
        )
    );

-- Users cannot directly insert entries (must go through competition entry flow)
-- Service role manages entries
CREATE POLICY "Service role full access entries" ON entries
    FOR ALL USING (auth.role() = 'service_role');

-- price_snapshots: Public read access for verified price data
-- Users cannot modify price snapshots
CREATE POLICY "Public can read price snapshots" ON price_snapshots
    FOR SELECT USING (is_fresh = TRUE);

CREATE POLICY "Service role full access price_snapshots" ON price_snapshots
    FOR ALL USING (auth.role() = 'service_role');

-- Note: Wallet authentication is not yet implemented.
-- These policies assume auth.uid() corresponds to a verified wallet address.
-- Until wallet authentication is implemented, these policies should be reviewed
-- and potentially adjusted. The service role should be used for all
-- server-side operations that require elevated privileges.