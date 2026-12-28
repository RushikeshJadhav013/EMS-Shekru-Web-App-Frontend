export type PreLogoutCallCleanupFn = () => Promise<void>;

let registeredPreLogoutCleanup: PreLogoutCallCleanupFn | null = null;

export const PRE_LOGOUT_CLEANUP_TIMEOUT_MS = 2_000;

/**
 * Allows `CallProvider` to register an authenticated pre-logout cleanup handler
 * that runs while auth/company/branch credentials are still present, strictly
 * bounded by `PRE_LOGOUT_CLEANUP_TIMEOUT_MS` so logout is never blocked.
 */
export function registerPreLogoutCallCleanup(fn: PreLogoutCallCleanupFn | null): () => void {
  registeredPreLogoutCleanup = fn;
  return () => {
    if (registeredPreLogoutCleanup === fn) {
      registeredPreLogoutCleanup = null;
    }
  };
}

export async function runBoundedPreLogoutCallCleanup(
  timeoutMs: number = PRE_LOGOUT_CLEANUP_TIMEOUT_MS,
): Promise<void> {
  const fn = registeredPreLogoutCleanup;
  if (!fn) return;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      fn().catch(() => {
        // Pre-logout cleanup errors must never block logout
      }),
      new Promise<void>((resolve) => {
        timeoutId = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}
