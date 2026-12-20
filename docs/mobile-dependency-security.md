# Mobile dependency security audit

Baseline: `development` (fe140dae0d30f99a312ff7dee248468c3eff74e3), audited 2026-12-20.
The registry advisory database changes over time; counts are a point-in-time observation.

| Audit scope | Before | After |
| --- | ---: | ---: |
| All dependencies | 49 (34 moderate, 13 high, 2 critical) | 24 (24 moderate, 0 high, 0 critical) |
| `--omit=dev` | 20 (10 moderate, 8 high, 2 critical) | 6 (6 moderate, 0 high, 0 critical) |

Changes: normal npm audit fix (lockfile only), i18next 26.3.6 (within patched 26.3.x), brace-expansion 1.1.22 through a scoped override for 1.x consumers, Axios 1.22.0, and removal of deprecated jest-native in favor of React Native Testing Library's built-in matchers. Expo SDK 58, React Native and react-native-svg versions are unchanged. No forced audit fix.

## Remaining moderate advisories

- css-what / css-select / react-native-svg: selector parsing and serialization. The automated remediation would downgrade react-native-svg to 10.0.0, incompatible with the current native stack. Keep the supported SVG version; do not accept arbitrary untrusted SVG XML/CSS for parsing. Track upstream releases and test a compatible upgrade.
- minimatch and glob, including their Jest and Expo fingerprint consumers: pattern processing and resource exhaustion. No compatible automated fix was reported. Most paths are build/test tooling; Expo fingerprint also appears in npm's production dependency graph. Do not interpret that graph as proof of execution in the installed mobile app. Review upstream releases and repeat audit after upgrades.
- Deprecated transitive glob, inflight and whatwg-encoding are tracked separately from vulnerability severity; do not replace them by forcing incompatible dependency ranges.

## Reproducible verification

From mobile/:

```sh
npm ci
npm audit --audit-level=high
npm audit --omit=dev
npm run lint
npx tsc --noEmit
npm test -- --runInBand
npx expo install --check
```

CI rejects high/critical advisories rather than hiding them. Moderate findings remain visible. An npm audit is a dependency inventory, not a complete security review; verify an Android preview build and its core flows before distribution. Re-audit the community/notifications and other unmerged feature branches once they are integrated. The backend is outside this npm audit.
