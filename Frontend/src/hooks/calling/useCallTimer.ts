import { useCallback, useEffect, useState } from 'react';

export function formatCallDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Counts elapsed seconds ONLY while an actual connected call transport is active.
 */
export function useCallTimer(isConnected: boolean) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!isConnected) {
      return;
    }

    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, [isConnected]);

  const resetTimer = useCallback(() => setElapsedSeconds(0), []);

  return {
    elapsedSeconds,
    formattedDuration: formatCallDuration(elapsedSeconds),
    resetTimer,
  };
}
