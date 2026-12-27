import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { hubFavoriteRemoveRpc, hubFavoriteSetRpc, hubFavoritesListRpc, hubSyncRpc, type HubFavorite, type HubSyncResult } from "../shared/contracts";

/**
 * Invalidates hub data (sessions, search results, favorites, projects, facets) without touching
 * the file browser or template queries, so background indexing does not refetch unrelated data.
 */
export function invalidateHubQueries(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => {
      const [root, scope] = query.queryKey;
      return root === "session-hub" && scope !== "files" && scope !== "templates";
    },
  });
}

export function useFavoritesQuery() {
  const list = useRpc(hubFavoritesListRpc);
  return useQuery({ queryKey: ["session-hub", "favorites"], queryFn: () => list({}), staleTime: 4000 });
}

export function useFavoriteActions() {
  const queryClient = useQueryClient();
  const setFavorite = useRpc(hubFavoriteSetRpc);
  const removeFavorite = useRpc(hubFavoriteRemoveRpc);
  const invalidate = () => invalidateHubQueries(queryClient);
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

type SyncRpc = (input: { budgetMs?: number }) => Promise<HubSyncResult>;

function sameProgress(a: SyncProgress | null, b: SyncProgress): boolean {
  return (
    !!a &&
    a.totalAgents === b.totalAgents &&
    a.indexedAgents === b.indexedAgents &&
    a.totalMessages === b.totalMessages &&
    a.pending === b.pending
  );
}

/**
 * Keeps the daemon-side conversation index warm. The sidebar entry and the session search screen
 * both call useHubSync, so the polling loop, progress state and query invalidation are shared at
 * module scope: with no subscribers the loop stops, with one or more it runs exactly one sync RPC
 * loop, polling quickly while a backfill is pending and settling to a 5s heartbeat afterwards.
 */
let syncRpc: SyncRpc | null = null;
let syncQueryClient: QueryClient | null = null;
let syncProgress: SyncProgress | null = null;
const syncListeners = new Set<(progress: SyncProgress | null) => void>();
let syncRunning = false;
let syncToken = 0;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let lastInvalidateAt = 0;

function emitSyncProgress(): void {
  for (const listener of syncListeners) listener(syncProgress);
}

function clearSyncTimer(): void {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
}

function scheduleSync(delay: number, token: number): void {
  clearSyncTimer();
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void runSync(token);
  }, delay);
}

async function runSync(token: number): Promise<void> {
  const rpc = syncRpc;
  if (!rpc) return;
  try {
    const result = await rpc({ budgetMs: 1200 });
    if (token !== syncToken || !syncRunning) return;
    const next: SyncProgress = {
      totalAgents: result.totalAgents,
      indexedAgents: result.indexedAgents,
      totalMessages: result.totalMessages,
      pending: result.pending,
    };
    if (!sameProgress(syncProgress, next)) {
      syncProgress = next;
      emitSyncProgress();
    }
    const now = Date.now();
    if (result.changed && (result.pending === 0 || now - lastInvalidateAt > 4000)) {
      lastInvalidateAt = now;
      if (syncQueryClient) void invalidateHubQueries(syncQueryClient);
    }
    scheduleSync(result.pending > 0 ? 60 : 5000, token);
  } catch {
    if (token === syncToken && syncRunning) scheduleSync(10000, token);
  }
}

function startSyncLoop(): void {
  if (syncRunning) return;
  syncRunning = true;
  syncToken++;
  void runSync(syncToken);
}

function stopSyncLoop(): void {
  syncRunning = false;
  syncToken++;
  clearSyncTimer();
  syncProgress = null;
}

export function useHubSync(): SyncProgress | null {
  const sync = useRpc(hubSyncRpc);
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<SyncProgress | null>(syncProgress);
  syncRpc = sync;
  syncQueryClient = queryClient;
  useEffect(() => {
    syncListeners.add(setProgress);
    setProgress(syncProgress);
    startSyncLoop();
    return () => {
      syncListeners.delete(setProgress);
      if (syncListeners.size === 0) stopSyncLoop();
    };
  }, [queryClient]);
  return progress;
}
