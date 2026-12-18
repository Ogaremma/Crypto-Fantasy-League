import fs from 'node:fs';
import path from 'node:path';
import {
  LEGACY_QA_COMPETITION_DESCRIPTION,
  filterPublicCompetitions,
  isPublicCompetition,
  isTestCompetition,
} from '@shared/competitions/public-visibility';

const LEGACY_QA_ID = '20114ad8-e0f5-4365-b36f-fc4e9f936ad5';

describe('public competition visibility', () => {
  it('excludes the exact known legacy QA competition id', () => {
    expect(isTestCompetition({ id: LEGACY_QA_ID, name: 'Anything' })).toBe(true);
    expect(isPublicCompetition({ id: LEGACY_QA_ID, name: 'Anything' })).toBe(false);
  });

  it('excludes the exact legacy QA description regardless of case or whitespace', () => {
    expect(
      isTestCompetition({ description: `  ${LEGACY_QA_COMPETITION_DESCRIPTION.toUpperCase()}  ` })
    ).toBe(true);
  });

  it('honors an explicit is_test marker', () => {
    expect(isTestCompetition({ id: 'new-qa-id', is_test: true })).toBe(true);
    expect(isTestCompetition({ id: 'real-id', is_test: false })).toBe(false);
  });

  it('does not hide legitimate competitions based on title matching', () => {
    expect(
      isTestCompetition({ id: 'legitimate-id', name: 'QA Free Sprint 541688' })
    ).toBe(false);
  });

  it('filters test competitions from public collections without mutating input', () => {
    const rows = [
      { id: LEGACY_QA_ID, name: 'QA Free Sprint 541688' },
      { id: 'real-1', name: 'Weekly Real' },
      { id: 'new-qa', name: 'Future QA', is_test: true },
      { id: 'real-2', description: 'A normal competition.' },
    ];

    const filtered = filterPublicCompetitions(rows);

    expect(rows).toHaveLength(4);
    expect(filtered.map((row) => row.id)).toEqual(['real-1', 'real-2']);
  });

  it('keeps the landing page on real live five-tier market data without hardcoded previews', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src/app/page.tsx'), 'utf8');

    expect(source).toContain('getTierBoard');
    expect(source).toContain('getCoreCharactersMarketData');
    expect(source).not.toMatch(/const PREVIEW\s*=/);
    expect(source).toContain('500-point');
    expect(source).toContain('Five-tier');
  });
});
