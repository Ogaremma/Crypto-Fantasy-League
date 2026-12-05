import type { Config } from 'jest';
import nextJest from 'next/jest';

const createJestConfig = nextJest({ dir: './' });

const custom: Config = {
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testMatch: ['**/__tests__/**/*.test.{ts,tsx}', '**/*.test.{ts,tsx}'],
};

export default async () => {
  const jestConfig = await createJestConfig(custom)();
  return {
    ...jestConfig,
    moduleNameMapper: {
      // Specific moved modules first (must win over generic @/ aliases).
      '^@/lib/auth/validation$': '<rootDir>/shared/auth/validation.ts',
      '^@/lib/auth/action-state$': '<rootDir>/shared/auth/action-state.ts',
      '^@/lib/auth/roles$': '<rootDir>/shared/auth/roles.ts',
      '^@/lib/auth/route-access$': '<rootDir>/shared/auth/route-access.ts',
      '^@/lib/auth/guards$': '<rootDir>/backend/auth/guards.ts',
      '^@/lib/auth/rate-limit$': '<rootDir>/backend/auth/rate-limit.ts',
      '^@/lib/supabase/server$': '<rootDir>/backend/supabase/server.ts',
      '^@/lib/supabase/client$': '<rootDir>/frontend/lib/supabase/client.ts',
      '^@/lib/admin/(.*)$': '<rootDir>/backend/admin/$1',
      '^@/lib/wallet/(.*)$': '<rootDir>/backend/wallet/$1',
      '^@/types/(.*)$': '<rootDir>/shared/types/$1',
      '^@/types$': '<rootDir>/shared/types/index.ts',
      ...(jestConfig.moduleNameMapper || {}),
    },
  };
};
