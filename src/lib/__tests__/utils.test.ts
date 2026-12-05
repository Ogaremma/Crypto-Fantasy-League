import { formatUSDC, parseUSDC, formatAddress, formatFP, calculatePercentageChange } from '@/lib/utils';

describe('utils', () => {
  describe('formatUSDC', () => {
    it('formats whole USDC amounts', () => {
      expect(formatUSDC(10_000_000n)).toBe('10');
      expect(formatUSDC(1_000_000n)).toBe('1');
      expect(formatUSDC(0n)).toBe('0');
    });

    it('formats fractional USDC amounts', () => {
      expect(formatUSDC(10_500_000n)).toBe('10.5');
      expect(formatUSDC(1_000_001n)).toBe('1.000001');
      expect(formatUSDC(500_000n)).toBe('0.5');
    });

    it('handles different decimals', () => {
      expect(formatUSDC(10_000_000_000_000_000_000n, 18)).toBe('10');
    });
  });

  describe('parseUSDC', () => {
    it('parses whole numbers', () => {
      expect(parseUSDC('10')).toBe(10_000_000n);
      expect(parseUSDC('1')).toBe(1_000_000n);
      expect(parseUSDC('0')).toBe(0n);
    });

    it('parses fractional numbers', () => {
      expect(parseUSDC('10.5')).toBe(10_500_000n);
      expect(parseUSDC('0.5')).toBe(500_000n);
      expect(parseUSDC('1.000001')).toBe(1_000_001n);
    });

    it('handles missing decimals', () => {
      expect(parseUSDC('10.')).toBe(10_000_000n);
    });
  });

  describe('formatAddress', () => {
    it('formats ethereum addresses', () => {
      expect(formatAddress('0x1234567890123456789012345678901234567890')).toBe('0x1234...7890');
      expect(formatAddress('0xabcdef')).toBe('0xabcd...cdef');
    });

    it('handles empty string', () => {
      expect(formatAddress('')).toBe('');
    });

    it('accepts custom character length', () => {
      expect(formatAddress('0x1234567890123456789012345678901234567890', 6)).toBe('0x123456...567890');
    });
  });

  describe('formatFP', () => {
    it('formats fantasy points', () => {
      expect(formatFP(700)).toBe('700 FP');
      expect(formatFP(1500)).toBe('1,500 FP');
      expect(formatFP(0)).toBe('0 FP');
    });
  });

  describe('calculatePercentageChange', () => {
    it('calculates positive change', () => {
      expect(calculatePercentageChange(100, 110)).toBe(10);
      expect(calculatePercentageChange(50, 75)).toBe(50);
    });

    it('calculates negative change', () => {
      expect(calculatePercentageChange(100, 90)).toBe(-10);
      expect(calculatePercentageChange(100, 50)).toBe(-50);
    });

    it('handles zero open price', () => {
      expect(calculatePercentageChange(0, 100)).toBe(0);
    });

    it('handles no change', () => {
      expect(calculatePercentageChange(100, 100)).toBe(0);
    });
  });
});