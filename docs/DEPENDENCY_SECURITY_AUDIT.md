# Dependency Security Audit

Date: 2026-12-05 (local workspace)
Scope: dependency/security audit only. No gameplay/schema/contract/wallet feature changes. No blind upgrades.

## Commands / evidence (verified)
- `npm audit --json` (fresh, after safe fixes): exit code 1 (vulnerabilities found). Summary from audit JSON: **56 vulnerabilities** (1 critical, 18 high, 32 moderate, 5 low).
- `npm audit --json` (before safe fixes, same session): **60 vulnerabilities** (1 critical, 21 high, 31 moderate, 7 low).
- GitHub Dependabot alert count (user-reported): **61 vulnerabilities** (4 critical, 22 high, 29 moderate, 6 low).
- Lockfile inspected: `package-lock.json` (npm lockfile v3). No `pnpm-lock.yaml`/`yarn.lock` present.
- Install check: `npm install next@14.2.35 eslint-config-next@14.2.35 @supabase/supabase-js@2.120.0 --save-exact` completed (exit 0) but reported peer conflict for `@supabase/ssr@0.12.7` requiring `@supabase/supabase-js@^2.114.0`; install proceeded and packages were updated in lockfile.

## Safe fixes applied (compatibility-preserving)
| Package | Before | After | Why safe | Result |
|---|---:|---:|---|---|
| `next` | 14.2.3 | 14.2.35 | Patch/minor within Next 14 line; matches existing `eslint-config-next` 14.x | Applied. Resolved prior Next 14 advisories reported in earlier audit snapshot (cache poisoning / image optimization DoS / SSRF / auth bypass / content injection class fixed by 14.2.35 line). |
| `eslint-config-next` | 14.2.3 | 14.2.35 | Version-aligned with Next 14.2.35 | Applied. |
| `@supabase/supabase-js` | 2.45.4 | 2.120.0 | Minor/feature-line update in v2; required by installed `@supabase/ssr@0.12.7` peer (`^2.114.0`) | Applied. `@supabase/auth-js` low advisory (`<=2.69.1`) no longer reported after update. |
| `@supabase/ssr` | ^0.12.7 (resolved 0.12.7) | ^0.12.7 (resolved 0.12.7) | No change needed | Already current for installed range. |

Post-fix verification (passed): `npm run lint`, `npm test -- --runInBand` (67/67), `npx tsc --noEmit`, `npm run build`, `forge fmt --check`, `forge build`, `forge test -vvv` (6/6).

## Current local `npm audit` findings (after safe fixes)
Total: **56** (1 critical, 18 high, 32 moderate, 5 low).

### Critical / High (local)
| Package | Severity | Fix available (npm) | Direct advisory / range (from audit) | Breaking/risk | Action |
|---|---|---|---|---|---|
| `next` | critical | `next@16.5.0` (major) | `>=10.0.0 <15.5.10` DoS via Image Optimizer remotePatterns config; `>=13.0.0 <15.0.8` HTTP request deserialization DoS (RSC) | Major/framework upgrade | **Not applied**. Requires Next 16 migration; current app is pinned to Next 14. |
| `postcss` | high | `next@16.5.0` (major, via Next) | `<8.5.10` XSS via unescaped `</style>` in stringify output; `<=8.5.11` sourceMap `url` file read/info disclosure | Tied to Next major path in audit fix graph / needs careful compatibility review | **Not applied now**. Project uses PostCSS 8.4.47 (dev dep) and Next has its own nested postcss; audit suggests Next major as fix path. |
| `glob` (transitive via eslint-config-next toolchain) | high | `eslint-config-next@16.5.0` (major) | `>=10.2.0 <10.5.0` CLI command injection; `>=9.0.0 <13.0.7` AbortSignal cancellation bypass | Major ESLint/Next config upgrade | **Not applied**. |
| `@next/eslint-plugin-next` / `eslint-config-next` | high | `eslint-config-next@16.5.0` (major) | Transitive via `glob` | Major | **Not applied**. |
| `zod` | high | `zod@4.6.7` (major) | `<4.6.6` memory exhaustion on oversized constrained collections | Major API change (v3 -> v4) | **Not applied**. Requires code migration/review. |
| `viem` | high | `viem@2.58.10` (minor/patch, but semver-major flag in audit object shown as false) | transitive via `abitype`, `ws` | Web3 stack change; can affect wagmi/viem typings/runtime | **Not applied** (needs targeted web3 compatibility test beyond current scope). |
| `ws` | high | via `viem@2.58.10` | `>=8.0.0 <8.20.1` uninitialized memory disclosure; `>=8.0.0 <8.21.0` memory exhaustion DoS | Transitive web3 stack | **Not applied**. |
| `abitype` | high | via `viem@2.58.10` | transitive via `zod` | Tied to viem/zod graph | **Not applied**. |
| `wagmi` / `@wagmi/connectors` / `@coinbase/wallet-sdk` / `@metamask/sdk` / `@metamask/sdk-communication-layer` | high | `wagmi@2.19.5` (minor/patch) | Coinbase Wallet SDK vuln; MetaMask SDK debug dependency exposure; connector chain | Wallet/Web3 behavior change risk | **Not applied**. Requires wallet-flow regression testing (out of scope / no wallet feature changes requested). |
| `@walletconnect/utils` / `query-string` / `decode-uri-component` | high | `wagmi@2.19.5` (minor/patch path) | `decode-uri-component` DoS ranges; transitive query-string/walletconnect path | Wallet stack transitive | **Not applied**. |
| `socket.io-client` / `engine.io-client` | high | `fixAvailable: true` (transitive) | transitive (`ws`) | Transitive; audit fix path not isolated by a single direct app dep change | **Not applied** without full tree review. |

### Moderate / Low (local, notable)
| Package | Severity | Fix available | Notes |
|---|---|---|---|
| `i18next` | moderate | via wagmi path | `i18next` deepExtend built-in pollution advisory (<26.3.4) in transitive wallet stack. Not applied. |
| `uuid` | moderate | via wagmi path | missing buffer bounds check in v3/v5/v6 (<11.1.1), transitive. Not applied. |
| `@stablelib/ed25519` | moderate | via wagmi path | signature malleability (<=2.0.2), transitive. Not applied. |
| Jest-related packages (`@jest/*`, etc.) | moderate | major (`jest@25` suggestion) / mixed | Audit suggests downgrading to `jest@25` as a "fix" path — unsafe/nonsensical for this project. **Not applied**. |
| `@supabase/auth-js` / `@supabase/supabase-js` | low (before fix) | 2.120.0 | Resolved by safe upgrade to `@supabase/supabase-js@2.120.0`. |
| Walletconnect/elliptic/eciesjs/secp256k1 | low | wagmi path / mixed | Transitive wallet-stack issues; not applied. |

## GitHub vs local audit comparison
| Source | Total | Critical | High | Moderate | Low | Notes |
|---|---:|---:|---:|---:|---:|---|
| GitHub Dependabot (user-reported) | 61 | 4 | 22 | 29 | 6 | GitHub may include advisories/scopes not identical to `npm audit` (e.g., different dependency graph scope, unpublished/private advisory mapping, or different evaluation time). |
| Local `npm audit` before safe fixes | 60 | 1 | 21 | 31 | 7 | Captured in this session before package updates. |
| Local `npm audit` after safe fixes | 56 | 1 | 18 | 32 | 5 | Captured after `next@14.2.35`, `eslint-config-next@14.2.35`, `@supabase/supabase-js@2.120.0`. |

Why counts differ (factual/limits):
- GitHub and `npm audit` use different data sources/scanners and may classify the same issue differently or include dev-only/transitive advisories differently.
- The GitHub count was reported by the user (not pulled via API in this session); exact GH alert IDs were not retrieved.
- Local audit was run against the current working lockfile after edits; GitHub may still reflect the remote default-branch state until push and rescan.
- Major-version fix suggestions from npm (e.g. Next 16, Zod 4, Jest 25) were intentionally not applied.

## Outstanding issues requiring manual decision / follow-up
- **Next 14 -> 16**: needed to satisfy npm's remaining Next-marked critical/high paths; major migration/routing/build validation required.
- **Zod 3 -> 4**: potential schema/API migration.
- **Web3 stack upgrades (`wagmi`/`viem`/walletconnect/metamask/coinbase-sdk chain)**: need wallet-flow regression tests and product decision.
- **ESLint toolchain major upgrade** (`eslint-config-next@16` / glob chain): major lint config migration.
- **PostCSS**: review direct/dev and transitive Next-bundled postcss exposure; avoid breaking Next 14 build.
- Re-run GitHub Dependabot after push to confirm remote alert state.

## Files changed for dependency audit
- `package.json` (version pins for `next`, `eslint-config-next`, `@supabase/supabase-js`)
- `package-lock.json` (resolved dependency tree)
