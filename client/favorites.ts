import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { hubFavoriteRemoveRpc, hubFavoriteSetRpc, hubFavoritesListRpc, hubSyncRpc, type HubFavorite } from "../shared/contracts";

export function useFavoritesQuery() {
  const list = useRpc(hubFavoritesListRpc);
  return useQuery({ queryKey: ["session-hub", "favorites"], queryFn: () => list({}), staleTime: 4000 });
}

export function useFavoriteActions() {
  const queryClient = useQueryClient();
  const setFavorite = useRpc(hubFavoriteSetRpc);
  const removeFavorite = useRpc(hubFavoriteRemoveRpc);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["session-hub"] });
  return {
    async save(agentId: string, note: string): Promise<HubFavorite> {
      const result = await setFavorite({ agentId, note });
      void invalidate();
      return result.favorite;
    },
    async remove(agentId: string): Promise<void> {
      await removeFavorite({ agentId });
      void invalidate();
    },
  };
}

export interface SyncProgress {
  totalAgents: number;
  indexedAgents: number;
  totalMessages: number;
  pending: number;
}

function sameProgress(a: SyncProgress | null, b: SyncProgress): boolean {
  return !!a && a.totalAgents === b.totalAgents && a.indexedAgents === b.indexedAgents && a.totalMessages === b.totalMessages && a.pending === b.pending;
}

/**
 * Keeps the daemon-side conversation index warm. Runs a short sync RPC, waits briefly while a
 * backfill is in progress, and settles to a low-frequency heartbeat when everything is indexed.
 */
export function useHubSync(): SyncProgress | null {
  const sync = useRpc(hubSyncRpc);
  const queryClient = useQueryClient();
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const [tick, setTick] = useState(0);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const aliveRef = useRef(true);
  const lastInvalidateRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = (delay: number) => {
      if (!cancelled && aliveRef.current) timer = setTimeout(() => setTick((value) => value + 1), delay);
    };
    void (async () => {
      try {
        const result = await syncRef.current({ budgetMs: 1200 });
        if (cancelled) return;
        const next: SyncProgress = {
          totalAgents: result.totalAgents,
          indexedAgents: result.indexedAgents,
          totalMessages: result.totalMessages,
          pending: result.pending,
        };
        setProgress((previous) => (sameProgress(previous, next) ? previous : next));
        const now = Date.now();
        if (result.changed && (result.pending === 0 || now - lastInvalidateRef.current > 4000)) {
          lastInvalidateRef.current = now;
          void queryClient.invalidateQueries({ queryKey: ["session-hub"] });
        }
        schedule(result.pending > 0 ? 60 : 5000);
      } catch {
        schedule(10000);
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [tick, queryClient]);

  return progress;
}
