import type { PluginServerContext } from "@getpaseo/plugin/server";
import { FilesService, listProjectDirectory, readProjectFile, searchProjectFiles, type ProjectListLike } from "./server/files";
import { forkSession, type ForkPaseoLike } from "./server/fork";
import { GitService } from "./server/git";
import { SessionHub, type PaseoLike } from "./server/hub";
import {
  gitBranchesRpc,
  gitBranchChangesRpc,
  gitBranchDiffRpc,
  gitCommitDiffRpc,
  gitCommitRpc,
  gitCommitsRpc,
  gitDiffRpc,
  gitFileRpc,
  gitProjectsRpc,
  gitStatusRpc,
  hubFavoriteRemoveRpc,
  hubFavoriteSetRpc,
  filesExtensionsRpc,
  filesProjectsRpc,
  filesReadRpc,
  filesSearchRpc,
  filesTreeRpc,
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
  const files = new FilesService();
  const git = new GitService(files);

  server.handle(hubSearchRpc, (input) => hub.search(input));
  server.handle(filesProjectsRpc, async (_input, context) => ({ projects: await files.listProjects(context.paseo as unknown as ProjectListLike) }));
  server.handle(filesTreeRpc, async (input, context) => {
    const project = await files.requireProject(context.paseo as unknown as ProjectListLike, input.projectKey);
    return listProjectDirectory(project, input.path ?? "", input.showHidden === true);
  });
  server.handle(filesReadRpc, async (input, context) => {
    const project = await files.requireProject(context.paseo as unknown as ProjectListLike, input.projectKey);
    return readProjectFile(project, input.path);
  });
  server.handle(filesSearchRpc, async (input, context) => {
    const projects = await files.searchProjects(context.paseo as unknown as ProjectListLike, input.projectKeys);
    return searchProjectFiles(projects, input);
  });
  server.handle(filesExtensionsRpc, async (input, context) => files.extensions(context.paseo as unknown as ProjectListLike, input.projectKeys));
  server.handle(gitProjectsRpc, async (_input, context) => ({ projects: await git.listProjects(context.paseo as unknown as ProjectListLike) }));
  server.handle(gitStatusRpc, (input, context) => git.status(context.paseo as unknown as ProjectListLike, input.projectKey));
  server.handle(gitDiffRpc, (input, context) =>
    git.diff(context.paseo as unknown as ProjectListLike, input.projectKey, input),
  );
  server.handle(gitCommitsRpc, (input, context) =>
    git.commits(context.paseo as unknown as ProjectListLike, input.projectKey, input.limit),
  );
  server.handle(gitCommitRpc, (input, context) =>
    git.commit(context.paseo as unknown as ProjectListLike, input.projectKey, input.hash),
  );
  server.handle(gitCommitDiffRpc, (input, context) =>
    git.commitDiff(context.paseo as unknown as ProjectListLike, input.projectKey, input.hash, input.path),
  );
  server.handle(gitBranchesRpc, (input, context) =>
    git.branches(context.paseo as unknown as ProjectListLike, input.projectKey),
  );
  server.handle(gitBranchChangesRpc, (input, context) =>
    git.branchChanges(context.paseo as unknown as ProjectListLike, input.projectKey, input.base),
  );
  server.handle(gitBranchDiffRpc, (input, context) =>
    git.branchDiff(context.paseo as unknown as ProjectListLike, input.projectKey, input.base, input.path),
  );
  server.handle(gitFileRpc, (input, context) =>
    git.file(context.paseo as unknown as ProjectListLike, input.projectKey, input.path, input.ref),
  );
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
