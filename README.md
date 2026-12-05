# Crypto Fantasy League

A fantasy cryptocurrency competition platform where users select cryptocurrency coins, build squads, and compete based on real-world coin price performance on Base.

## Architecture

```
crypto-fantasy-league/
├── src/                    # Next.js App Router frontend
│   ├── app/               # Pages and layouts
│   ├── components/        # React components
│   ├── hooks/             # Custom React hooks
│   ├── lib/               # Core libraries (config, supabase, wagmi, price-oracle)
│   └── types/             # TypeScript types
├── contracts/             # Solidity smart contracts (Foundry)
│   ├── src/               # Contract source code
│   ├── test/              # Contract tests
│   └── script/            # Deployment scripts
├── supabase/              # Database migrations and types
└── public/                # Static assets
```

## Tech Stack

- **Frontend**: Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS
- **Database**: Supabase (PostgreSQL)
- **Blockchain**: Base (Base Sepolia for development)
- **Smart Contracts**: Solidity, Foundry
- **Wallet**: wagmi v2, viem
- **Price Data**: CoinGecko API
- **Testing**: Jest, React Testing Library, Foundry

## Prerequisites

- Node.js 20+
- pnpm (recommended) or npm
- Foundry (for smart contracts)
- Supabase account
- CoinGecko API key (optional, for higher rate limits)

## Getting Started

### 1. Clone and Install

```bash
git clone <repository-url>
cd crypto-fantasy-league
pnpm install
```

### 2. Environment Setup

Copy the example environment file and fill in your values:

```bash
cp .env.example .env.local
```

Required environment variables:

| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anonymous key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (server-only) |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | WalletConnect project ID (optional) |
| `COINGECKO_API_KEY` | CoinGecko API key (optional) |

### 3. Database Setup

Run the Supabase migrations (to be created):

```bash
# Apply migrations to local Supabase
supabase db reset

# Or push to remote
supabase db push
```

### 4. Smart Contracts

```bash
cd contracts
forge install
forge build
forge test
```

### 5. Run Development Server

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Development Guidelines

### Blockchain

- **Only Base Sepolia during development** - Mainnet is disabled via `NEXT_PUBLIC_ENABLE_MAINNET=false`
- **USDC on Base Sepolia**: `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals)
- **Mainnet USDC (DO NOT USE IN DEV)**: `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`
- Never accept bridged USDbC
- All transactions require explicit approval

### Fantasy Squad Rules

- Exactly 5 coins: 1 L1, 1 L2, 1 DeFi, 1 Gaming, 1 RWA
- Total budget: 700 FP
- Each coin has configurable FP price
- 1 captain per squad (2x score multiplier)

### Competition Rules

- Daily and weekly competitions
- Top 50% win prizes
- 5% platform fee, 95% to prize pool
- Entry fee in native USDC on Base
- No squad changes after registration closes

### Price Data

- Sourced from CoinGecko API
- Opening/closing snapshots per competition
- Freshness validation (max 10 min age)
- Never invent or substitute missing prices

## Project Commands

```bash
# Frontend
pnpm dev          # Start dev server
pnpm build        # Production build
pnpm lint         # Run ESLint
pnpm typecheck    # Run TypeScript check
pnpm test         # Run Jest tests

# Smart Contracts
pnpm contracts:build    # Compile contracts
pnpm contracts:test     # Run contract tests
pnpm contracts:clean    # Clean build artifacts
```

## Deployment

### Frontend (Vercel)

1. Connect repository to Vercel
2. Add environment variables
3. Deploy

### Smart Contracts (Base Sepolia)

```bash
cd contracts
forge script script/Deploy.s.sol --rpc-url $SEPOLIA_RPC_URL --broadcast --verify
```

### Database (Supabase)

Migrations are applied via Supabase CLI or dashboard.

## Security

- No private keys in source control
- Mainnet disabled during development
- All user funds handled via smart contracts
- Server-side validation for all mutations
- Rate limiting on price API calls

## License

MIT