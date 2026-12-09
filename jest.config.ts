import type { Config } from 'jest';
import nextJest from 'next/jest';

const createJestConfig = nextJest({ dir: './' });

const custom: Config = {
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testMatch: ['**/__tests__/**/*.test.{ts,tsx}', '**/*.test.{ts,tsx}'],
  modulePathIgnorePatterns: ['<rootDir>/contracts/'],
};

export default async () => {
  const jestConfig = await createJestConfig(custom)();
  return {
    ...jestConfig,
    moduleNameMapper: {
      // Authoritative moved modules (kept for explicitness; TS paths also resolve these).
      '^@shared/(.*)$': '<rootDir>/shared/$1',
      '^@backend/(.*)$': '<rootDir>/backend/$1',
      '^@frontend/(.*)$': '<rootDir>/frontend/$1',
      '^@/types/(.*)$': '<rootDir>/shared/types/$1',
      '^@/types$': '<rootDir>/shared/types/index.ts',
      ...(jestConfig.moduleNameMapper || {}),
    },
  };
};
