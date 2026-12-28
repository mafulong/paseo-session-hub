import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const hubHighlightSchema = z.object({
  start: z.number().int(),
  end: z.number().int(),
});

export const hubMatchSchema = z.object({
  seq: z.number().int(),
  role: z.enum(["user", "assistant"]),
  snippet: z.string(),
  highlights: z.array(hubHighlightSchema),
  timestamp: z.string().nullable(),
});

export const hubSessionSchema = z.object({
  agentId: z.string(),
  title: z.string(),
  cwd: z.string().nullable(),
  project: z.string(),
  provider: z.string().nullable(),
  status: z.string().nullable(),
  archived: z.boolean(),
  updatedAt: z.string().nullable(),
  favorited: z.boolean(),
  note: z.string(),
  matchCount: z.number().int(),
  titleMatched: z.boolean(),
  matches: z.array(hubMatchSchema),
});

export const hubFavoriteSchema = z.object({
  agentId: z.string(),
  title: z.string(),
  cwd: z.string().nullable(),
  project: z.string(),
  provider: z.string().nullable(),
  status: z.string().nullable(),
  archived: z.boolean(),
  updatedAt: z.string().nullable(),
  note: z.string(),
  favoritedAt: z.string(),
  messageCount: z.number().int(),
  lastUserMessageAt: z.string().nullable(),
});

export const hubSearchRpc = defineRpc({
  name: "hub.search",
  input: z.object({
    query: z.string().max(1000),
    favoritesOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    days: z.number().int().min(1).max(3650).nullable().optional(),
    projects: z.array(z.string().max(500)).max(100).optional(),
    directories: z.array(z.string().max(1000)).max(100).optional(),
  }),
  output: z.object({
    query: z.string(),
    terms: z.array(z.string()),
    totalSessions: z.number().int(),
    tookMs: z.number(),
    sessions: z.array(hubSessionSchema),
  }),
});

export const hubProjectsRpc = defineRpc({
  name: "hub.projects",
  input: z.object({}),
  output: z.object({
    projects: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        cwd: z.string().nullable(),
        sessionCount: z.number().int(),
        lastActiveAt: z.string().nullable(),
      }),
    ),
  }),
});

export const hubSessionSummarySchema = z.object({
  agentId: z.string(),
  title: z.string(),
  cwd: z.string().nullable(),
  project: z.string(),
  provider: z.string().nullable(),
  status: z.string().nullable(),
  archived: z.boolean(),
  updatedAt: z.string().nullable(),
  lastReplyAt: z.string().nullable(),
  lastReplyPreview: z.string().nullable(),
  favorited: z.boolean(),
  note: z.string(),
  messageCount: z.number().int(),
});

export const hubFacetsRpc = defineRpc({
  name: "hub.facets",
  input: z.object({}),
  output: z.object({
    directories: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        cwd: z.string(),
        sessionCount: z.number().int(),
        lastActiveAt: z.string().nullable(),
      }),
    ),
  }),
});

export const hubSessionsRpc = defineRpc({
  name: "hub.sessions",
  input: z.object({
    favoritesOnly: z.boolean().optional(),
    days: z.number().int().min(1).max(3650).nullable().optional(),
    projects: z.array(z.string().max(500)).max(100).optional(),
    directories: z.array(z.string().max(1000)).max(100).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({
    totalSessions: z.number().int(),
    tookMs: z.number(),
    sessions: z.array(hubSessionSummarySchema),
  }),
});

export const hubForkRpc = defineRpc({
  name: "hub.fork",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.object({
    agentId: z.string(),
    title: z.string(),
    workspaceId: z.string().nullable(),
  }),
});

export const hubTemplateSchema = z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const hubTemplatesListRpc = defineRpc({
  name: "hub.templates.list",
  input: z.object({}),
  output: z.object({ templates: z.array(hubTemplateSchema) }),
});

export const hubTemplateSaveRpc = defineRpc({
  name: "hub.templates.save",
  input: z.object({
    id: z.string().min(1).nullable().optional(),
    title: z.string().trim().min(1).max(80),
    text: z.string().trim().min(1).max(5000),
  }),
  output: z.object({ template: hubTemplateSchema }),
});

export const hubTemplateRemoveRpc = defineRpc({
  name: "hub.templates.remove",
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ removed: z.boolean() }),
});

export const hubFavoritesListRpc = defineRpc({
  name: "hub.favorites.list",
  input: z.object({}),
  output: z.object({ favorites: z.array(hubFavoriteSchema) }),
});

export const hubFavoriteSetRpc = defineRpc({
  name: "hub.favorites.set",
  input: z.object({ agentId: z.string().min(1), note: z.string().max(5000) }),
  output: z.object({ favorite: hubFavoriteSchema }),
});

export const hubFavoriteRemoveRpc = defineRpc({
  name: "hub.favorites.remove",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.object({ removed: z.boolean() }),
});

export const hubSyncRpc = defineRpc({
  name: "hub.sync",
  input: z.object({ budgetMs: z.number().int().min(50).max(5000).optional() }),
  output: z.object({
    pending: z.number().int(),
    totalAgents: z.number().int(),
    indexedAgents: z.number().int(),
    totalMessages: z.number().int(),
    changed: z.boolean(),
  }),
});

export const hubStatusRpc = defineRpc({
  name: "hub.status",
  input: z.object({}),
  output: z.object({
    totalAgents: z.number().int(),
    indexedAgents: z.number().int(),
    totalMessages: z.number().int(),
    pending: z.number().int(),
    syncing: z.boolean(),
    lastSyncAt: z.string().nullable(),
  }),
});

export type HubMatch = z.infer<typeof hubMatchSchema>;
export type HubSession = z.infer<typeof hubSessionSchema>;
export type HubFavorite = z.infer<typeof hubFavoriteSchema>;
export type HubProject = z.infer<typeof hubProjectsRpc.output>["projects"][number];
export type HubDirectory = z.infer<typeof hubFacetsRpc.output>["directories"][number];
export type HubFacets = z.infer<typeof hubFacetsRpc.output>;
export type HubTemplate = z.infer<typeof hubTemplateSchema>;
export type HubForkResult = z.infer<typeof hubForkRpc.output>;
export type HubSessionSummary = z.infer<typeof hubSessionSummarySchema>;
export type HubSyncResult = z.infer<typeof hubSyncRpc.output>;
export type HubStatusResult = z.infer<typeof hubStatusRpc.output>;

export const filesProjectSchema = z.object({
  key: z.string(),
  name: z.string(),
  root: z.string(),
  kind: z.string().nullable(),
});

export const filesProjectsRpc = defineRpc({
  name: "files.projects",
  input: z.object({}),
  output: z.object({ projects: z.array(filesProjectSchema) }),
});

export const filesTreeEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  type: z.enum(["dir", "file"]),
  ext: z.string().nullable(),
});

export const filesTreeRpc = defineRpc({
  name: "files.tree",
  input: z.object({
    projectKey: z.string().min(1),
    path: z.string().max(2000).optional(),
    showHidden: z.boolean().optional(),
  }),
  output: z.object({
    projectKey: z.string(),
    path: z.string(),
    entries: z.array(filesTreeEntrySchema),
    truncated: z.boolean(),
  }),
});

export const filesReadRpc = defineRpc({
  name: "files.read",
  input: z.object({ projectKey: z.string().min(1), path: z.string().min(1).max(2000) }),
  output: z.object({
    projectKey: z.string(),
    path: z.string(),
    name: z.string(),
    ext: z.string(),
    size: z.number().int(),
    truncated: z.boolean(),
    binary: z.boolean(),
    content: z.string(),
  }),
});

export const filesSearchMatchSchema = z.object({
  line: z.number().int(),
  text: z.string(),
  highlights: z.array(hubHighlightSchema),
});

export const filesSearchFileSchema = z.object({
  projectKey: z.string(),
  projectName: z.string(),
  path: z.string(),
  name: z.string(),
  ext: z.string(),
  size: z.number().int(),
  matchCount: z.number().int(),
  matches: z.array(filesSearchMatchSchema),
});

export const filesSearchRpc = defineRpc({
  name: "files.search",
  input: z.object({
    query: z.string().min(1).max(500),
    projectKeys: z.array(z.string().max(200)).max(50).optional(),
    extensions: z.array(z.string().max(20)).max(50).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({
    query: z.string(),
    totalFiles: z.number().int(),
    truncated: z.boolean(),
    tookMs: z.number(),
    files: z.array(filesSearchFileSchema),
  }),
});

export const filesExtensionsRpc = defineRpc({
  name: "files.extensions",
  input: z.object({ projectKeys: z.array(z.string().max(200)).max(50).optional() }),
  output: z.object({
    extensions: z.array(z.object({ ext: z.string(), count: z.number().int() })),
    truncated: z.boolean(),
  }),
});

export type FilesProject = z.infer<typeof filesProjectSchema>;
export type FilesTreeEntry = z.infer<typeof filesTreeEntrySchema>;
export type FilesSearchFile = z.infer<typeof filesSearchFileSchema>;
export type FilesSearchMatch = z.infer<typeof filesSearchMatchSchema>;

export const gitChangeSchema = z.object({
  path: z.string(),
  origPath: z.string().nullable(),
  code: z.string(),
});

export const gitProjectSchema = z.object({
  key: z.string(),
  name: z.string(),
  root: z.string(),
});

export const gitProjectsRpc = defineRpc({
  name: "git.projects",
  input: z.object({}),
  output: z.object({ projects: z.array(gitProjectSchema) }),
});

export const gitStatusRpc = defineRpc({
  name: "git.status",
  input: z.object({ projectKey: z.string().min(1) }),
  output: z.object({
    projectKey: z.string(),
    branch: z.string(),
    detached: z.boolean(),
    upstream: z.string().nullable(),
    ahead: z.number().int(),
    behind: z.number().int(),
    noCommits: z.boolean(),
    staged: z.array(gitChangeSchema),
    unstaged: z.array(gitChangeSchema),
    untracked: z.array(gitChangeSchema),
    truncated: z.boolean(),
  }),
});

export const gitDiffRpc = defineRpc({
  name: "git.diff",
  input: z.object({
    projectKey: z.string().min(1),
    path: z.string().max(2000).optional(),
    staged: z.boolean().optional(),
    untracked: z.boolean().optional(),
  }),
  output: z.object({
    projectKey: z.string(),
    diff: z.string(),
    truncated: z.boolean(),
  }),
});

export const gitCommitSummarySchema = z.object({
  hash: z.string(),
  shortHash: z.string(),
  subject: z.string(),
  author: z.string(),
  authoredAt: z.string(),
  parents: z.array(z.string()),
});

export const gitCommitsRpc = defineRpc({
  name: "git.commits",
  input: z.object({
    projectKey: z.string().min(1),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  output: z.object({
    projectKey: z.string(),
    commits: z.array(gitCommitSummarySchema),
  }),
});

export const gitCommitRpc = defineRpc({
  name: "git.commit",
  input: z.object({
    projectKey: z.string().min(1),
    hash: z.string().min(4).max(64),
  }),
  output: z.object({
    projectKey: z.string(),
    commit: gitCommitSummarySchema.extend({
      body: z.string(),
      files: z.array(gitChangeSchema),
      filesTruncated: z.boolean(),
    }),
  }),
});

export const gitCommitDiffRpc = defineRpc({
  name: "git.commit.diff",
  input: z.object({
    projectKey: z.string().min(1),
    hash: z.string().min(4).max(64),
    path: z.string().max(2000).optional(),
  }),
  output: z.object({
    projectKey: z.string(),
    hash: z.string(),
    path: z.string().nullable(),
    diff: z.string(),
    truncated: z.boolean(),
  }),
});

export const gitBranchesRpc = defineRpc({
  name: "git.branches",
  input: z.object({ projectKey: z.string().min(1) }),
  output: z.object({
    projectKey: z.string(),
    current: z.string(),
    detached: z.boolean(),
    branches: z.array(z.string()),
  }),
});

export const gitBranchChangesRpc = defineRpc({
  name: "git.branch.changes",
  input: z.object({ projectKey: z.string().min(1), base: z.string().min(1).max(200) }),
  output: z.object({
    projectKey: z.string(),
    base: z.string(),
    mergeBase: z.string(),
    files: z.array(gitChangeSchema),
    filesTruncated: z.boolean(),
  }),
});

export const gitBranchDiffRpc = defineRpc({
  name: "git.branch.diff",
  input: z.object({
    projectKey: z.string().min(1),
    base: z.string().min(1).max(200),
    path: z.string().max(2000).optional(),
  }),
  output: z.object({
    projectKey: z.string(),
    base: z.string(),
    mergeBase: z.string(),
    path: z.string().nullable(),
    diff: z.string(),
    truncated: z.boolean(),
  }),
});

export const gitFileRpc = defineRpc({
  name: "git.file",
  input: z.object({
    projectKey: z.string().min(1),
    path: z.string().min(1).max(2000),
    ref: z.string().max(64).optional(),
  }),
  output: z.object({
    projectKey: z.string(),
    path: z.string(),
    ref: z.string().nullable(),
    name: z.string(),
    size: z.number().int(),
    truncated: z.boolean(),
    binary: z.boolean(),
    content: z.string(),
  }),
});

export type GitProject = z.infer<typeof gitProjectSchema>;
export type GitChange = z.infer<typeof gitChangeSchema>;
export type GitStatus = z.infer<typeof gitStatusRpc.output>;
export type GitCommitSummary = z.infer<typeof gitCommitSummarySchema>;
export type GitCommitDetail = z.infer<typeof gitCommitRpc.output>["commit"];
