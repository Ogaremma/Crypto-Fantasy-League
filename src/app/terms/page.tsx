import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader />
      <main className="py-8 sm:pb-16">
        <div className="mx-auto max-w-3xl space-y-6 px-4 sm:px-6 lg:px-8">
          <BackButton fallbackHref="/" label="Back" />
          <div>
            <h1 className="page-title">Terms of Use</h1>
            <p className="page-subtitle">Crypto Fantasy League — Base Sepolia Testnet Staging</p>
          </div>
          <div className="card-glass space-y-4 p-6 text-sm leading-relaxed text-[var(--color-text-secondary)]">
            <p>
              Crypto Fantasy League currently operates strictly on the <strong>Base Sepolia testnet (chainId 84532)</strong>. Base Mainnet and real-money paid competitions are disabled during testnet staging.
            </p>
            <p>
              Fantasy Points (FP) are non-monetary in-app squad drafting credits. Performance Points track competition scoring outcomes. Base Sepolia testnet USDC carries no real-world monetary value.
            </p>
            <p>
              <strong>Competition Fee Policy:</strong> 0% fee on USDC deposits, no additional surcharge on participant entries, and a 5% platform fee applied to total gross competition funding (participant entries + admin prize contributions), leaving 95% for top-50% winners. Cancelled competitions refund 100% of gross contributions (0% platform fee retained).
            </p>
            <p>
              Accounts engaging in abuse, multi-account manipulation, or attempts to bypass server-side authorization or rate limits may be suspended by platform administrators.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
