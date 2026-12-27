import type { PluginServerContext } from "@getpaseo/plugin/server";
import { forkSession, type ForkPaseoLike } from "./server/fork";
import { SessionHub, type PaseoLike } from "./server/hub";
import {
  hubFavoriteRemoveRpc,
  hubFavoriteSetRpc,
  hubFacetsRpc,
  hubFavoritesListRpc,
  hubForkRpc,
  hubProjectsRpc,
  hubSearchRpc,
  hubSessionsRpc,
  hubStatusRpc,
  hubSyncRpc,
  hubTemplateRemoveRpc,
  hubTemplateSaveRpc,
  hubTemplatesListRpc,
} from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  const hub = new SessionHub();

  server.handle(hubSearchRpc, (input) => hub.search(input));
  server.handle(hubSessionsRpc, (input) => hub.listSessions(input));
  server.handle(hubFavoritesListRpc, () => ({ favorites: hub.listFavorites() }));
  server.handle(hubProjectsRpc, () => ({ projects: hub.projects() }));
  server.handle(hubFacetsRpc, () => hub.facets());
  server.handle(hubForkRpc, (input, context) => forkSession(context.paseo as unknown as ForkPaseoLike, hub, input.agentId));
  server.handle(hubTemplatesListRpc, () => ({ templates: hub.listTemplates() }));
  server.handle(hubTemplateSaveRpc, async ({ id, title, text }) => ({ template: await hub.saveTemplate({ id: id ?? null, title, text }) }));
  server.handle(hubTemplateRemoveRpc, async ({ id }) => ({ removed: await hub.removeTemplate(id) }));
  server.handle(hubFavoriteSetRpc, async ({ agentId, note }) => ({ favorite: await hub.setFavorite(agentId, note) }));
  server.handle(hubFavoriteRemoveRpc, async ({ agentId }) => ({ removed: await hub.removeFavorite(agentId) }));
  server.handle(hubStatusRpc, () => hub.status());
  server.handle(hubSyncRpc, (input, context) => hub.sync(context.paseo as unknown as PaseoLike, { budgetMs: input.budgetMs }));

  const stops = [
    server.addHook("agent.turn.after", async (event) => {
      hub.markDirty(event.agent.id);
    }),
    server.addHook("agent.create.after", async (event) => {
      hub.markDirty(event.agent.id);
    }),
    server.addHook("agent.archive.after", async (event) => {
      hub.markDirty(event.agent.id);
    }),
  ];

  return async () => {
    for (const stop of stops) stop();
    await hub.close();
  };
}
