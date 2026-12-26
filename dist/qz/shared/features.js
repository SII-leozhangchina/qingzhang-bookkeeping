// dist/qz/shared/features.js — temporary MVP feature toggles.
//
// Flip any flag back to `true` to restore the corresponding UI surfaces,
// routes, and onboarding steps without rewriting page modules or losing
// any existing ledger data.
export const FEATURES = Object.freeze({
  wallet: false,             // Temporary MVP pause: sandbox USDT/USDC wallet
  identityCheck: false,      // Temporary MVP pause: ID card / passport / selfie KYC flow
  agent: false,              // Temporary MVP pause: Scout / 小探 assistant
  sandboxCredentials: false, // Temporary MVP pause: simulated passkeys / recovery contacts / 2FA UI
});

export const isFeatureEnabled = key => FEATURES[key] !== false;

/** True when a signed-in /app/* route is active under the current feature flags. */
export function isRouteEnabled(pathname, features = FEATURES) {
  const clean = String(pathname || '').replace(/\/+$/, '') || '/';
  if (clean === '/app/wallet/identity') return Boolean(features.wallet && features.identityCheck);
  if (clean === '/app/wallet' || clean.startsWith('/app/wallet/')) return Boolean(features.wallet);
  if (clean === '/app/agent' || clean.startsWith('/app/agent/')) return Boolean(features.agent);
  return true;
}
