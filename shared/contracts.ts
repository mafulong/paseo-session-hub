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
  fileTypes: z.array(z.string()),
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
    fileTypes: z.array(z.string().max(20)).max(50).optional(),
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
  fileTypes: z.array(z.string()),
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
    fileTypes: z.array(
      z.object({
        type: z.string(),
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
    fileTypes: z.array(z.string().max(20)).max(50).optional(),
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
export type HubFileType = z.infer<typeof hubFacetsRpc.output>["fileTypes"][number];
export type HubFacets = z.infer<typeof hubFacetsRpc.output>;
export type HubTemplate = z.infer<typeof hubTemplateSchema>;
export type HubForkResult = z.infer<typeof hubForkRpc.output>;
export type HubSessionSummary = z.infer<typeof hubSessionSummarySchema>;
export type HubSyncResult = z.infer<typeof hubSyncRpc.output>;
export type HubStatusResult = z.infer<typeof hubStatusRpc.output>;
