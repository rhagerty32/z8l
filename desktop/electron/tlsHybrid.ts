import tls from "node:tls";

/** IANA TLS 1.3 hybrid group: ML-KEM-768 + X25519 (Chrome/BoringSSL/OpenSSL 3.5+). */
export const HYBRID_TLS_GROUP = "X25519MLKEM768";

/**
 * Prefer hybrid KEX, then classical groups peers may still require.
 * Do not drop classical-only peers here — Google/Slack/HubSpot support varies by endpoint.
 */
export const PREFERRED_TLS_GROUPS = `${HYBRID_TLS_GROUP}:X25519:P-256:P-384`;

/** Electron majors that ship Chromium ≥ 131 (default X25519MLKEM768) and Node with OpenSSL ≥ 3.5. */
export const MIN_ELECTRON_MAJOR_FOR_HYBRID = 42;

/** OpenSSL 3.5.0+ advertises X25519MLKEM768 in the default TLS 1.3 group list. */
export function opensslSupportsHybridMlKem(opensslVersion: string): boolean {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(opensslVersion.trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major > 3) return true;
  if (major < 3) return false;
  return minor >= 5;
}

export function parseElectronMajor(version: string): number | null {
  const match = /^(\d+)\./.exec(version.trim());
  if (!match) return null;
  return Number(match[1]);
}

export type PreferHybridResult = {
  applied: boolean;
  groups: string;
  opensslVersion: string;
  reason: string;
};

/**
 * Configure Node's TLS client defaults (Electron main-process `fetch` / `https`) to prefer
 * X25519MLKEM768. Relies on OpenSSL — never builds KEMs or cipher suites in app code.
 */
export function preferHybridTlsKeyExchange(
  options: { tlsModule?: typeof tls; opensslVersion?: string } = {},
): PreferHybridResult {
  const tlsModule = options.tlsModule ?? tls;
  const opensslVersion = options.opensslVersion ?? process.versions.openssl ?? "";
  const groups = PREFERRED_TLS_GROUPS;

  if (!opensslSupportsHybridMlKem(opensslVersion)) {
    return {
      applied: false,
      groups,
      opensslVersion,
      reason: `OpenSSL ${opensslVersion || "(unknown)"} lacks ${HYBRID_TLS_GROUP}; need 3.5+`,
    };
  }

  tlsModule.DEFAULT_ECDH_CURVE = groups;
  return {
    applied: true,
    groups,
    opensslVersion,
    reason: `DEFAULT_ECDH_CURVE=${groups}`,
  };
}
