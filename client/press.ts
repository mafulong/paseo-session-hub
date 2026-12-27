import { useCallback, useRef } from "react";

/**
 * Returns a press handler that also fires on press-down, with duplicate events within 350ms
 * ignored. Filter chips and project selectors stay responsive even if a background re-render
 * or pointer capture interrupts a normal click sequence.
 */
export function useImmediatePress(action: () => void): () => void {
  const lastFiredRef = useRef(0);
  return useCallback(() => {
    const now = Date.now();
    if (now - lastFiredRef.current < 350) return;
    lastFiredRef.current = now;
    action();
  }, [action]);
}
