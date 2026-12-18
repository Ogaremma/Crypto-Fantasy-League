import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';

export default function DisclaimerPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader />
      <main className="py-8 sm:pb-16">
        <div className="mx-auto max-w-3xl space-y-6 px-4 sm:px-6 lg:px-8">
          <BackButton fallbackHref="/" label="Back" />
          <div>
            <h1 className="page-title">Risk &amp; Testnet Disclaimer</h1>
            <p className="page-subtitle">Not financial advice · Base Sepolia testnet only</p>
          </div>
          <div className="card-glass space-y-4 p-6 text-sm leading-relaxed text-[var(--color-text-secondary)]">
            <p>
              Crypto Fantasy League is a fantasy market competition game. Nothing displayed on this platform — including asset eligibility screening, FP salaries, prices, or rankings — constitutes financial, investment, tax, or legal advice.
            </p>
            <p>
              All blockchain integrations are strictly restricted to <strong>Base Sepolia testnet (chainId 84532)</strong> using native Base Sepolia USDC (<code>0x036CbD53842c5426634e7929541eC2318f3dCF7e</code>). Do not send Base Mainnet assets to any testnet deposit address.
            </p>
            <p>
              Market prices are retrieved from third-party providers (CoinGecko) and may experience delays or temporary outages. When market data is unavailable, no placeholder or fabricated prices are generated.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
