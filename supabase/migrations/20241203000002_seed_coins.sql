-- Seed initial coin catalogue
-- This migration seeds the 9 approved coins with configurable FP prices
-- Coins without approved FP prices remain inactive (is_active = FALSE)
-- FP prices are NULL initially and must be configured before activation

-- Layer 1 coins
INSERT INTO coins (symbol, name, category, coingecko_id, fp_price, icon_url, is_active, price_provider, price_provider_id) VALUES
    ('ETH', 'Ethereum', 'L1', 'ethereum', NULL, 'https://assets.coingecko.com/coins/images/279/large/ethereum.png', FALSE, 'coingecko', 'ethereum'),
    ('SOL', 'Solana', 'L1', 'solana', NULL, 'https://assets.coingecko.com/coins/images/4128/large/solana.png', FALSE, 'coingecko', 'solana')
ON CONFLICT (coingecko_id) DO UPDATE SET
    symbol = EXCLUDED.symbol,
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    fp_price = EXCLUDED.fp_price,
    icon_url = EXCLUDED.icon_url,
    is_active = EXCLUDED.is_active,
    price_provider = EXCLUDED.price_provider,
    price_provider_id = EXCLUDED.price_provider_id,
    updated_at = NOW();

-- Layer 2 coins
INSERT INTO coins (symbol, name, category, coingecko_id, fp_price, icon_url, is_active, price_provider, price_provider_id) VALUES
    ('ARB', 'Arbitrum', 'L2', 'arbitrum', NULL, 'https://assets.coingecko.com/coins/images/16547/large/arb.jpg', FALSE, 'coingecko', 'arbitrum'),
    ('OP', 'Optimism', 'L2', 'optimism', NULL, 'https://assets.coingecko.com/coins/images/25244/large/op.png', FALSE, 'coingecko', 'optimism')
ON CONFLICT (coingecko_id) DO UPDATE SET
    symbol = EXCLUDED.symbol,
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    fp_price = EXCLUDED.fp_price,
    icon_url = EXCLUDED.icon_url,
    is_active = EXCLUDED.is_active,
    price_provider = EXCLUDED.price_provider,
    price_provider_id = EXCLUDED.price_provider_id,
    updated_at = NOW();

-- DeFi coins
INSERT INTO coins (symbol, name, category, coingecko_id, fp_price, icon_url, is_active, price_provider, price_provider_id) VALUES
    ('UNI', 'Uniswap', 'DeFi', 'uniswap', NULL, 'https://assets.coingecko.com/coins/images/12504/large/uniswap-uni.png', FALSE, 'coingecko', 'uniswap'),
    ('AAVE', 'Aave', 'DeFi', 'aave', NULL, 'https://assets.coingecko.com/coins/images/12645/large/AAVE.png', FALSE, 'coingecko', 'aave')
ON CONFLICT (coingecko_id) DO UPDATE SET
    symbol = EXCLUDED.symbol,
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    fp_price = EXCLUDED.fp_price,
    icon_url = EXCLUDED.icon_url,
    is_active = EXCLUDED.is_active,
    price_provider = EXCLUDED.price_provider,
    price_provider_id = EXCLUDED.price_provider_id,
    updated_at = NOW();

-- Gaming coins
INSERT INTO coins (symbol, name, category, coingecko_id, fp_price, icon_url, is_active, price_provider, price_provider_id) VALUES
    ('SAND', 'The Sandbox', 'Gaming', 'the-sandbox', NULL, 'https://assets.coingecko.com/coins/images/12128/large/sandbox.png', FALSE, 'coingecko', 'the-sandbox'),
    ('AXS', 'Axie Infinity', 'Gaming', 'axie-infinity', NULL, 'https://assets.coingecko.com/coins/images/13029/large/axie_infinity.png', FALSE, 'coingecko', 'axie-infinity')
ON CONFLICT (coingecko_id) DO UPDATE SET
    symbol = EXCLUDED.symbol,
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    fp_price = EXCLUDED.fp_price,
    icon_url = EXCLUDED.icon_url,
    is_active = EXCLUDED.is_active,
    price_provider = EXCLUDED.price_provider,
    price_provider_id = EXCLUDED.price_provider_id,
    updated_at = NOW();

-- RWA coins
INSERT INTO coins (symbol, name, category, coingecko_id, fp_price, icon_url, is_active, price_provider, price_provider_id) VALUES
    ('ONDO', 'Ondo Finance', 'RWA', 'ondo-finance', NULL, 'https://assets.coingecko.com/coins/images/25569/large/ondo.png', FALSE, 'coingecko', 'ondo-finance')
    -- Second RWA coin TBD - not yet selected
ON CONFLICT (coingecko_id) DO UPDATE SET
    symbol = EXCLUDED.symbol,
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    fp_price = EXCLUDED.fp_price,
    icon_url = EXCLUDED.icon_url,
    is_active = EXCLUDED.is_active,
    price_provider = EXCLUDED.price_provider,
    price_provider_id = EXCLUDED.price_provider_id,
    updated_at = NOW();

-- Note: FP prices are intentionally left as NULL
-- Coins must have approved FP prices set before they can be activated for squad selection
-- Use the following to activate coins once prices are approved:
-- UPDATE coins SET fp_price = <approved_price>, is_active = TRUE WHERE coingecko_id = '<coingecko_id>';