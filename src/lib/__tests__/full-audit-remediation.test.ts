import fs from 'node:fs';
import path from 'node:path';
import {
  buildGuestReturnPath,
  clearGuestSquadDraft,
  loadGuestSquadDraft,
  sanitizeGuestSquadDraft,
  saveGuestSquadDraft,
} from '@/lib/guest-squad-storage';
import {
  ELIGIBLE_CORE_CHARACTERS,
  INITIAL_TEN_CHARACTERS,
  inferCanonicalCategory,
} from '@/lib/core-characters';
import { calculatePrizeDistribution } from '@/components/calculator/PrizeCalculator';

describe('Full Platform Audit Remediation Verification', () => {
  describe('1. Guest Squad Storage & Preservation', () => {
    beforeEach(() => {
      clearGuestSquadDraft();
    });

    it('preserves, restores, deduplicates, and normalizes guest picks without trusting client FP', () => {
      const compId = '11111111-2222-4333-8444-555555555555';
      const saved = saveGuestSquadDraft({
        picks: [
          { providerAssetId: 'ethereum', symbol: 'eth', name: 'Ethereum', category: 'L1', isStarter: true, isCaptain: false },
          { providerAssetId: 'ethereum', symbol: 'ETH', name: 'Duplicate', category: 'L1', isStarter: true, isCaptain: true },
          { providerAssetId: 'solana', symbol: 'SOL', name: 'Solana', category: 'L1', isStarter: false, isCaptain: true },
          { providerAssetId: 'ondo-finance', symbol: 'ONDO', name: 'Ondo', category: 'RWA', isStarter: true, isCaptain: false },
        ],
        intendedAction: 'join_competition',
        targetCompetitionId: compId,
      });
      expect(saved).toBe(true);

      const loaded = loadGuestSquadDraft();
      expect(loaded).not.toBeNull();
      expect(loaded!.picks).toHaveLength(3);
      // Captain promoted to starter automatically
      const captains = loaded!.picks.filter((p) => p.isCaptain);
      expect(captains).toHaveLength(1);
      expect(captains[0].isStarter).toBe(true);
      expect(loaded!.targetCompetitionId).toBe(compId);
      expect(loaded!.intendedAction).toBe('join_competition');
      // No fpPrice field persisted or trusted
      expect('fpPrice' in (loaded!.picks[0] as unknown as Record<string, unknown>)).toBe(false);

      expect(buildGuestReturnPath(compId)).toBe(
        `/build-squad?restoreGuestDraft=1&competitionId=${compId}`
      );
      expect(buildGuestReturnPath('not-a-uuid')).toBe('/build-squad?restoreGuestDraft=1');

      clearGuestSquadDraft();
      expect(loadGuestSquadDraft()).toBeNull();
    });

    it('rejects expired (>24h) or malformed guest drafts', () => {
      const expired = sanitizeGuestSquadDraft({
        version: 1,
        picks: [{ providerAssetId: 'ethereum', symbol: 'ETH', name: 'Ethereum', category: 'L1', isStarter: true, isCaptain: true }],
        intendedAction: 'save_squad',
        targetCompetitionId: null,
        savedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      });
      expect(expired).toBeNull();
      expect(sanitizeGuestSquadDraft({ version: 2, picks: [] })).toBeNull();
    });
  });

  describe('2. Initial 10 Crypto Characters & Category Inference', () => {
    it('defines all 10 initial characters with USDC marked as excluded settlement stablecoin', () => {
      const symbols = INITIAL_TEN_CHARACTERS.map((c) => c.symbol);
      expect(symbols).toEqual(['ETH', 'SOL', 'ARB', 'OP', 'UNI', 'AAVE', 'SAND', 'AXS', 'USDC', 'ONDO']);
      expect(ELIGIBLE_CORE_CHARACTERS.map((c) => c.symbol)).toEqual([
        'ETH',
        'SOL',
        'ARB',
        'OP',
        'UNI',
        'AAVE',
        'SAND',
        'AXS',
        'ONDO',
      ]);
      expect(inferCanonicalCategory('ARB', 'arbitrum')).toBe('L2');
      expect(inferCanonicalCategory('ONDO', 'ondo-finance')).toBe('RWA');
      expect(inferCanonicalCategory('SAND', 'the-sandbox')).toBe('Gaming');
      expect(inferCanonicalCategory('AAVE', 'aave')).toBe('DeFi');
    });
  });

  describe('3. Platform Fee Policy (5% Combined Gross) in PrizeCalculator', () => {
    it('matches exact 60 USDC entries + 40 USDC admin = 100 USDC gross -> 5 USDC fee, 95 USDC prize pool with 0 dust', () => {
      const res = calculatePrizeDistribution({
        participants: 10,
        entryFeeUSDC: '6',
        adminContributionUSDC: '40',
      });
      expect(res.participantGrossPool).toBe(60_000_000n);
      expect(res.adminGrossPool).toBe(40_000_000n);
      expect(res.grossPool).toBe(100_000_000n);
      expect(res.platformFee).toBe(5_000_000n);
      expect(res.prizePool).toBe(95_000_000n);
      expect(res.winners).toBe(5);
      expect(res).not.toHaveProperty('distributions');
      expect(() => calculatePrizeDistribution({participants: 10, entryFeeUSDC: '1.0000001', adminContributionUSDC: '0'})).toThrow(/six decimals/);
    });

    it('applies 5% fee to admin-funded free-to-play competitions (0 USDC entry + 50 USDC admin -> 2.50 fee, 47.50 prize)', () => {
      const res = calculatePrizeDistribution({
        participants: 10,
        entryFeeUSDC: '0',
        adminContributionUSDC: '50',
      });
      expect(res.grossPool).toBe(50_000_000n);
      expect(res.platformFee).toBe(2_500_000n);
      expect(res.prizePool).toBe(47_500_000n);
      expect(res.prizePool + res.platformFee).toBe(res.grossPool);
    });
  });

  describe('4. Security, Visibility, OTP & Anti-Demo Regression Checks', () => {
    it('removes all legacy demo settings UI from /settings', () => {
      const settingsSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/settings/page.tsx'), 'utf8');
      expect(settingsSrc).not.toContain('Demo Trader');
      expect(settingsSrc).not.toContain('demo@cryptofantasyleague.com');
      expect(settingsSrc).not.toContain('demo-settings');
      expect(settingsSrc).not.toContain('showDemoBadge');
      expect(settingsSrc).toContain('keep_squad_between_competitions');
    });

    it('aligns admin financials badge, blocks raw manual settlement, and filters QA competition from /entries', () => {
      const finSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/admin/financials/page.tsx'), 'utf8');
      expect(finSrc).toContain('5% Combined Gross');
      expect(finSrc).not.toContain('5% Entries Only');

      const adminCompSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/admin/competitions/page.tsx'), 'utf8');
      expect(adminCompSrc).not.toMatch(/STATUS_OPTIONS\s*=\s*\[[^\]]*'settled'/);
      expect(adminCompSrc).toContain('verifyAdminPrizeFundingAction');
      expect(adminCompSrc).toContain('verifyEscrowSettlementAction');

      const entriesDataSrc = fs.readFileSync(path.join(process.cwd(), 'backend/entries/data.ts'), 'utf8');
      expect(entriesDataSrc).toContain('isTestCompetition');
    });

    it('configures 6-digit OTP email templates and removes dead footer routes', () => {
      const configToml = fs.readFileSync(path.join(process.cwd(), 'supabase/config.toml'), 'utf8');
      expect(configToml).toContain('otp_length = 6');
      expect(configToml).toContain('./supabase/templates/confirmation.html');

      const confirmTpl = fs.readFileSync(path.join(process.cwd(), 'supabase/templates/confirmation.html'), 'utf8');
      expect(confirmTpl).toContain('{{ .Token }}');

      expect(fs.existsSync(path.join(process.cwd(), 'src/app/terms/page.tsx'))).toBe(true);
      expect(fs.existsSync(path.join(process.cwd(), 'src/app/privacy/page.tsx'))).toBe(true);
      expect(fs.existsSync(path.join(process.cwd(), 'src/app/disclaimer/page.tsx'))).toBe(true);
    });

    it('keeps landing header exploration-first without prominent Login/Sign Up buttons for guests', () => {
      const navSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/account-nav.tsx'), 'utf8');
      expect(navSrc).toContain("if (variant === 'landing')");
      const homeSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/page.tsx'), 'utf8');
      expect(homeSrc).toContain('listPublicCompetitions');
      expect(homeSrc).toContain('loadLeaderboard');
      expect(homeSrc).toContain('getCoreCharactersMarketData');
    });
  });
});
