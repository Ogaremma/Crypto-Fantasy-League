export const GUEST_SQUAD_STORAGE_KEY = 'cfl:guest-draft-squad:v1';
const MAX_DRAFT_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_PICKS = 20;

export interface GuestSquadCoinPick {
  providerAssetId: string;
  symbol: string;
  name: string;
  category: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
  isStarter: boolean;
  isCaptain: boolean;
}

export interface GuestSquadDraftPayload {
  version: 1;
  picks: GuestSquadCoinPick[];
  intendedAction: 'save_squad' | 'join_competition';
  targetCompetitionId: string | null;
  savedAt: string;
}

const VALID_CATEGORIES = new Set(['L1', 'L2', 'DeFi', 'Gaming', 'RWA']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sanitizeGuestSquadDraft(raw: unknown): GuestSquadDraftPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.picks)) return null;

  const savedAt = typeof obj.savedAt === 'string' ? obj.savedAt : null;
  if (!savedAt) return null;
  const savedMs = Date.parse(savedAt);
  if (!Number.isFinite(savedMs) || Date.now() - savedMs > MAX_DRAFT_AGE_MS) {
    return null;
  }

  const seen = new Set<string>();
  const picks: GuestSquadCoinPick[] = [];
  for (const item of obj.picks) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const providerAssetId = typeof p.providerAssetId === 'string' ? p.providerAssetId.trim() : '';
    const symbol = typeof p.symbol === 'string' ? p.symbol.trim().toUpperCase() : '';
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    const category = typeof p.category === 'string' && VALID_CATEGORIES.has(p.category)
      ? (p.category as GuestSquadCoinPick['category'])
      : 'L1';

    if (!providerAssetId || !/^[a-z0-9-_.]{1,100}$/i.test(providerAssetId) || !symbol || seen.has(providerAssetId)) {
      continue;
    }
    seen.add(providerAssetId);
    picks.push({
      providerAssetId,
      symbol: symbol.slice(0, 20),
      name: (name || symbol).slice(0, 80),
      category,
      isStarter: p.isStarter !== false,
      isCaptain: p.isCaptain === true,
    });
    if (picks.length >= MAX_PICKS) break;
  }

  if (picks.length === 0) return null;

  // Normalize captain: at most one captain, must be a starter
  let captainFound = false;
  for (const p of picks) {
    if (p.isCaptain && !captainFound) {
      p.isStarter = true;
      captainFound = true;
    } else {
      p.isCaptain = false;
    }
  }
  if (!captainFound) {
    const firstStarter = picks.find((p) => p.isStarter) ?? picks[0];
    firstStarter.isStarter = true;
    firstStarter.isCaptain = true;
  }

  const targetCompetitionId =
    typeof obj.targetCompetitionId === 'string' && UUID_RE.test(obj.targetCompetitionId.trim())
      ? obj.targetCompetitionId.trim()
      : null;

  const intendedAction: GuestSquadDraftPayload['intendedAction'] =
    obj.intendedAction === 'join_competition' && targetCompetitionId ? 'join_competition' : 'save_squad';

  return {
    version: 1,
    picks,
    intendedAction,
    targetCompetitionId,
    savedAt,
  };
}

export function buildGuestReturnPath(targetCompetitionId?: string | null): string {
  const params = new URLSearchParams({ restoreGuestDraft: '1' });
  if (targetCompetitionId && UUID_RE.test(targetCompetitionId.trim())) {
    params.set('competitionId', targetCompetitionId.trim());
  }
  return `/build-squad?${params.toString()}`;
}

export function saveGuestSquadDraft(payload: Omit<GuestSquadDraftPayload, 'version' | 'savedAt'>): boolean {
  if (typeof window === 'undefined') return false;
  const full: GuestSquadDraftPayload = {
    version: 1,
    picks: payload.picks,
    intendedAction: payload.intendedAction,
    targetCompetitionId: payload.targetCompetitionId,
    savedAt: new Date().toISOString(),
  };
  const clean = sanitizeGuestSquadDraft(full);
  if (!clean) {
    clearGuestSquadDraft();
    return false;
  }
  const serialized = JSON.stringify(clean);
  try {
    window.sessionStorage.setItem(GUEST_SQUAD_STORAGE_KEY, serialized);
  } catch {
    // ignore storage quota errors
  }
  try {
    window.localStorage.setItem(GUEST_SQUAD_STORAGE_KEY, serialized);
  } catch {
    // ignore storage quota errors
  }
  return true;
}

export function loadGuestSquadDraft(): GuestSquadDraftPayload | null {
  if (typeof window === 'undefined') return null;
  const sources = [
    () => window.sessionStorage.getItem(GUEST_SQUAD_STORAGE_KEY),
    () => window.localStorage.getItem(GUEST_SQUAD_STORAGE_KEY),
  ];
  for (const read of sources) {
    try {
      const raw = read();
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const valid = sanitizeGuestSquadDraft(parsed);
      if (valid) return valid;
    } catch {
      // ignore corrupted storage
    }
  }
  return null;
}

export function clearGuestSquadDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(GUEST_SQUAD_STORAGE_KEY);
  } catch {
    // ignore
  }
  try {
    window.localStorage.removeItem(GUEST_SQUAD_STORAGE_KEY);
  } catch {
    // ignore
  }
}
