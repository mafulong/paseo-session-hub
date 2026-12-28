import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, Loading, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View, type TextStyle, type ViewStyle } from "react-native";
import {
  filesExtensionsRpc,
  filesProjectsRpc,
  filesReadRpc,
  filesSearchRpc,
  filesTreeRpc,
  type FilesProject,
  type FilesSearchFile,
  type FilesTreeEntry,
} from "../shared/contracts";
import { getGithubCodePalette, type GithubCodePalette } from "./github-theme";
import { useImmediatePress } from "./press";

type Theme = PluginScreenProps["theme"];

const TREE_ROW_HEIGHT = 28;

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function formatBytes(size: number): string {
  if (size < 1024) return size + " B";
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + " KB";
  return (size / (1024 * 1024)).toFixed(2) + " MB";
}

function Highlighted({ text, ranges, accent, style }: { text: string; ranges: Array<{ start: number; end: number }>; accent: string; style?: TextStyle }) {
  if (ranges.length === 0) return <Text style={style}>{text}</Text>;
  const parts: ReactNode[] = [];
  let position = 0;
  ranges.forEach((range, index) => {
    const start = Math.max(position, Math.min(range.start, text.length));
    const end = Math.max(start, Math.min(range.end, text.length));
    if (start > position) parts.push(text.slice(position, start));
    if (end > start) {
      parts.push(
        <Text key={"h-" + index} style={{ color: accent, fontWeight: "700" }}>
          {text.slice(start, end)}
        </Text>,
      );
    }
    position = Math.max(position, end);
  });
  if (position < text.length) parts.push(text.slice(position));
  return <Text style={style}>{parts}</Text>;
}

function Chip({
  label,
  active,
  theme,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  active: boolean;
  theme: Theme;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active }}
      onPressIn={fire}
      onPress={fire}
      style={{
        minHeight: 28,
        justifyContent: "center",
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.accent : "transparent",
      }}
    >
      <Text pointerEvents="none" style={{ color: active ? theme.colors.accentForeground : theme.colors.foregroundMuted, fontSize: small, fontWeight: active ? "600" : "500" }}>
        {label}
      </Text>
    </Pressable>
  );
}

function TreeProjectButton({
  project,
  active,
  theme,
  onSelect,
}: {
  project: FilesProject;
  active: boolean;
  theme: Theme;
  onSelect: (key: string) => void;
}) {
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(() => onSelect(project.key));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"浏览项目 " + project.name}
      accessibilityState={{ selected: active }}
      onPressIn={fire}
      onPress={fire}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        minHeight: 32,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
      }}
    >
      <Icon name={active ? "FolderOpen" : "Folder"} size={14} color={active ? theme.colors.accentForeground : theme.colors.foregroundMuted} />
      <Text pointerEvents="none" numberOfLines={1} style={{ color: active ? theme.colors.accentForeground : theme.colors.foreground, fontSize: small, fontWeight: active ? "600" : "500" }}>
        {project.name}
      </Text>
    </Pressable>
  );
}

interface DirListing {
  status: "loading" | "ready" | "error";
  entries: FilesTreeEntry[];
  truncated: boolean;
  error?: string;
}

type TreeRow =
  | { kind: "dir"; key: string; path: string; name: string; depth: number; open: boolean }
  | { kind: "file"; key: string; path: string; name: string; depth: number }
  | { kind: "loading"; key: string; depth: number }
  | { kind: "status"; key: string; depth: number; text: string }
  | { kind: "truncated"; key: string; depth: number };

function TreeRowView({
  row,
  theme,
  onToggle,
  onOpenFile,
}: {
  row: TreeRow;
  theme: Theme;
  onToggle: (path: string) => void;
  onOpenFile: (entry: { path: string; name: string }) => void;
}) {
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const fireToggle = useImmediatePress(() => {
    if (row.kind === "dir") onToggle(row.path);
  });
  const fireOpen = useImmediatePress(() => {
    if (row.kind === "file") onOpenFile({ path: row.path, name: row.name });
  });
  const rowStyle: ViewStyle = { height: TREE_ROW_HEIGHT, flexDirection: "row", alignItems: "center" };
  if (row.kind === "loading") {
    return (
      <View style={[rowStyle, { gap: 6, paddingLeft: 8 + row.depth * 16 }]}>
        <ActivityIndicator size="small" />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>加载中…</Text>
      </View>
    );
  }
  if (row.kind === "status") {
    return (
      <View style={[rowStyle, { paddingLeft: 8 + row.depth * 16 }]}>
        <Text numberOfLines={1} style={{ color: theme.colors.statusDanger, fontSize: small }}>
          {row.text}
        </Text>
      </View>
    );
  }
  if (row.kind === "truncated") {
    return (
      <View style={[rowStyle, { paddingLeft: 8 + row.depth * 16 }]}>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
          目录项较多，仅显示前 800 项
        </Text>
      </View>
    );
  }
  if (row.kind === "dir") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={"目录 " + row.path}
        onPressIn={fireToggle}
        onPress={fireToggle}
        style={[rowStyle, { gap: 4, paddingRight: 8, paddingLeft: 8 + row.depth * 16 }]}
      >
        <Icon name={row.open ? "ChevronDown" : "ChevronRight"} size={14} color={theme.colors.foregroundMuted} />
        <Icon name={row.open ? "FolderOpen" : "Folder"} size={15} color={theme.colors.accent} />
        <Text pointerEvents="none" numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: base, flexShrink: 1 }}>
          {row.name}
        </Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"打开文件 " + row.path}
      onPressIn={fireOpen}
      onPress={fireOpen}
      style={[rowStyle, { gap: 5, paddingRight: 8, paddingLeft: 8 + row.depth * 16 + 18 }]}
    >
      <Icon name="FileText" size={14} color={theme.colors.foregroundMuted} />
      <Text pointerEvents="none" numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: base, flexShrink: 1 }}>
        {row.name}
      </Text>
    </Pressable>
  );
}

function SearchResultCard({
  item,
  theme,
  onOpen,
}: {
  item: FilesSearchFile;
  theme: Theme;
  onOpen: () => void;
}) {
  const fireOpen = useImmediatePress(onOpen);
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const palette = getGithubCodePalette(theme);
  return (
    <View style={{ backgroundColor: theme.colors.surface1, borderColor: theme.colors.border, borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={"打开文件 " + item.projectName + "/" + item.path} onPressIn={fireOpen} onPress={fireOpen} style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: base, fontWeight: "600" }} numberOfLines={1}>
            {item.name}
          </Text>
          <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: theme.colors.surface2 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: small - 1 }}>{item.matchCount + " 处匹配"}</Text>
          </View>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: small - 1 }}>{formatBytes(item.size)}</Text>
        </View>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
          {item.projectName + " / " + item.path}
        </Text>
      </Pressable>
      {item.matches.map((match) => (
        <Pressable
          key={item.projectKey + ":" + item.path + ":" + match.line}
          accessibilityRole="button"
          accessibilityLabel={"打开匹配行 " + item.name + " 第 " + match.line + " 行"}
          onPressIn={fireOpen}
          onPress={fireOpen}
          style={{ flexDirection: "row", gap: 8, padding: 8, borderRadius: 8, backgroundColor: palette.bg, borderWidth: 1, borderColor: palette.border }}
        >
          <Text style={{ width: 42, color: palette.lineNumber, fontSize: small, fontFamily: "monospace", paddingTop: 1 }}>{match.line}</Text>
          <Highlighted
            text={match.text}
            ranges={match.highlights}
            accent={palette.addSign}
            style={{ flex: 1, color: palette.text, fontSize: base, lineHeight: base * 1.45, fontFamily: "monospace" }}
          />
        </Pressable>
      ))}
      {item.matchCount > item.matches.length ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: small - 1 }}>{"还有 " + (item.matchCount - item.matches.length) + " 行匹配，打开文件查看全部"}</Text>
      ) : null}
    </View>
  );
}

const MAX_PREVIEW_LINES = 10000;

const FileLineRow = memo(function FileLineRow({
  line,
  lineNumber,
  codeSize,
  lineHeight,
  mono,
  palette,
}: {
  line: string;
  lineNumber: number;
  codeSize: number;
  lineHeight: number;
  mono: string;
  palette: GithubCodePalette;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "stretch" }}>
      <View style={{ width: 54, backgroundColor: palette.gutterBg, alignItems: "flex-end", paddingRight: 12 }}>
        <Text style={{ color: palette.lineNumber, fontSize: codeSize, lineHeight, fontFamily: mono }}>{lineNumber}</Text>
      </View>
      <Text
        selectable
        style={{
          flex: 1,
          paddingLeft: 12,
          paddingRight: 12,
          color: palette.text,
          fontSize: codeSize,
          lineHeight,
          fontFamily: mono,
        }}
      >
        {line.length > 0 ? line : " "}
      </Text>
    </View>
  );
});

function FileLines({ content, theme, layout }: { content: string; theme: Theme; layout: PluginScreenProps["layout"] }) {
  const codeSize = theme.fontSize?.code ?? 13;
  const lineHeight = codeSize * 1.6;
  const mono = layout.platform === "ios" ? "Menlo" : "monospace";
  const palette = getGithubCodePalette(theme);
  const { lines, clipped } = useMemo(() => {
    const all = content.length > 0 ? content.split("\n") : [];
    if (all.length > MAX_PREVIEW_LINES) return { lines: all.slice(0, MAX_PREVIEW_LINES), clipped: true };
    return { lines: all, clipped: false };
  }, [content]);
  if (content.length === 0) {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.base ?? 14 }}>空文件</Text>
      </View>
    );
  }
  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        marginHorizontal: 12,
        marginTop: 8,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: palette.border,
        borderRadius: 8,
        backgroundColor: palette.bg,
        overflow: "hidden",
      }}
    >
      <FlatList<string>
        data={lines}
        keyExtractor={(_, index) => String(index)}
        initialNumToRender={60}
        maxToRenderPerBatch={60}
        windowSize={5}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingVertical: 8 }}
        ListFooterComponent={
          clipped ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: 12, paddingHorizontal: 12, paddingTop: 6 }}>
              文件行数较多，仅显示前 {MAX_PREVIEW_LINES} 行
            </Text>
          ) : null
        }
        renderItem={({ item, index }) => (
          <FileLineRow
            line={item}
            lineNumber={index + 1}
            codeSize={codeSize}
            lineHeight={lineHeight}
            mono={mono}
            palette={palette}
          />
        )}
      />
    </View>
  );
}

function FileViewer({
  file,
  projectName,
  theme,
  layout,
  onClose,
  onBackToResults,
}: {
  file: { projectKey: string; path: string; name: string };
  projectName: string;
  theme: Theme;
  layout: PluginScreenProps["layout"];
  onClose: () => void;
  onBackToResults?: () => void;
}) {
  const read = useRpc(filesReadRpc);
  const query = useQuery({
    queryKey: ["session-hub", "files", "read", file.projectKey, file.path],
    queryFn: () => read({ projectKey: file.projectKey, path: file.path }),
    staleTime: 5000,
    gcTime: 15000,
  });
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const codeSize = theme.fontSize?.code ?? 13;
  const data = query.data;
  const fireBack = useImmediatePress(() => {
    if (onBackToResults) onBackToResults();
  });
  const fireClose = useImmediatePress(onClose);
  const actionStyle = { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: theme.colors.surface2 } as const;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <Icon name="FileText" size={15} color={theme.colors.accent} />
        <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: base, fontWeight: "600", flexShrink: 1 }}>
          {file.name}
        </Text>
        {data ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>{formatBytes(data.size)}</Text> : null}
        {onBackToResults ? (
          <Pressable accessibilityRole="button" accessibilityLabel="返回搜索结果" onPressIn={fireBack} onPress={fireBack} style={actionStyle}>
            <Text pointerEvents="none" style={{ color: theme.colors.foreground, fontSize: small }}>返回搜索结果</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="关闭文件预览" onPressIn={fireClose} onPress={fireClose} style={actionStyle}>
          <Text pointerEvents="none" style={{ color: theme.colors.foreground, fontSize: small }}>关闭</Text>
        </Pressable>
      </View>
      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: small, paddingHorizontal: 12, paddingTop: 6 }}>
        {projectName} / {file.path}
      </Text>
      {query.isPending && !data ? (
        <Loading />
      ) : query.isError && !data ? (
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: base }}>{query.error instanceof Error ? query.error.message : "读取文件失败"}</Text>
        </View>
      ) : data?.binary ? (
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: base }}>{"二进制文件，无法预览（" + formatBytes(data.size) + "）"}</Text>
        </View>
      ) : (
        <View style={{ flex: 1, minHeight: 0 }}>
          {data?.truncated ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: small, paddingHorizontal: 12, paddingTop: 8 }}>
              文件较大，仅显示前 64 KB
            </Text>
          ) : null}
          <FileLines content={data?.content ?? ""} theme={theme} layout={layout} />
        </View>
      )}
    </View>
  );
}

export function FileBrowserScreen({ theme, layout }: PluginScreenProps) {
  const projectsRpc = useRpc(filesProjectsRpc);
  const searchRpc = useRpc(filesSearchRpc);
  const extensionsRpc = useRpc(filesExtensionsRpc);
  const treeRpc = useRpc(filesTreeRpc);
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const treeRpcRef = useRef(treeRpc);
  treeRpcRef.current = treeRpc;

  const [treeProjectKey, setTreeProjectKey] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [dirs, setDirs] = useState<Record<string, DirListing>>({});
  const requestSeqRef = useRef(0);
  const [file, setFile] = useState<{ projectKey: string; path: string; name: string } | null>(null);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 300).trim();
  const [showResults, setShowResults] = useState(false);
  const [selectedSearchProjects, setSelectedSearchProjects] = useState<string[]>([]);
  const [selectedExtensions, setSelectedExtensions] = useState<string[]>([]);

  const projectsQuery = useQuery({ queryKey: ["session-hub", "files", "projects"], queryFn: () => projectsRpc({}), staleTime: 30000, gcTime: 60000 });
  const projects: FilesProject[] = projectsQuery.data?.projects ?? [];
  const searching = debouncedQuery.length > 0;

  useEffect(() => {
    if (projects.length === 0) return;
    setTreeProjectKey((current) => {
      if (current && projects.some((project) => project.key === current)) return current;
      return (projects.find((project) => project.kind === "git") ?? projects[0]!).key;
    });
  }, [projects]);

  const loadDir = useCallback(async (projectKey: string, path: string, seq: number, includeHidden: boolean) => {
    setDirs((previous) => ({ ...previous, [path]: { status: "loading", entries: [], truncated: false } }));
    try {
      const result = await treeRpcRef.current({ projectKey, path, showHidden: includeHidden });
      if (requestSeqRef.current !== seq) return;
      setDirs((previous) => ({ ...previous, [path]: { status: "ready", entries: result.entries, truncated: result.truncated } }));
    } catch (error) {
      if (requestSeqRef.current !== seq) return;
      setDirs((previous) => ({
        ...previous,
        [path]: { status: "error", entries: [], truncated: false, error: error instanceof Error ? error.message : "读取目录失败" },
      }));
    }
  }, []);

  // Switching project or the hidden-items toggle resets the tree, closes any preview and reloads the root.
  useEffect(() => {
    if (!treeProjectKey) return;
    const seq = ++requestSeqRef.current;
    setExpanded({});
    setDirs({});
    setFile(null);
    void loadDir(treeProjectKey, "", seq, showHidden);
  }, [treeProjectKey, showHidden, loadDir]);

  // Lazily load any expanded directory that has no listing yet.
  useEffect(() => {
    if (!treeProjectKey) return;
    const seq = requestSeqRef.current;
    for (const path of Object.keys(expanded)) {
      if (expanded[path] && !dirs[path]) void loadDir(treeProjectKey, path, seq, showHidden);
    }
  }, [expanded, dirs, treeProjectKey, loadDir, showHidden]);

  const toggleTreeDir = useCallback((path: string) => {
    setExpanded((current) => {
      const next = { ...current };
      if (next[path]) {
        delete next[path];
        const prefix = path + "/";
        for (const key of Object.keys(next)) {
          if (key.startsWith(prefix)) delete next[key];
        }
      } else {
        next[path] = true;
      }
      return next;
    });
    // Collapsing a directory releases its listing (and nested listings) from memory.
    setDirs((current) => {
      if (!current[path]) return current;
      const prefix = path + "/";
      let changed = false;
      const next: Record<string, DirListing> = {};
      for (const [key, value] of Object.entries(current)) {
        if (key === path || key.startsWith(prefix)) {
          changed = true;
          continue;
        }
        next[key] = value;
      }
      return changed ? next : current;
    });
  }, []);

  const toggleShowHidden = useCallback(() => {
    const next = !showHidden;
    setShowHidden(next);
    toastRef.current.show(next ? "已显示隐藏文件与目录" : "已隐藏以 . 开头的文件和目录", { durationMs: 1600 });
  }, [showHidden]);
  const fireToggleHidden = useImmediatePress(toggleShowHidden);

  const treeProject = projects.find((project) => project.key === treeProjectKey) ?? null;

  const treeRows = useMemo(() => {
    const rows: TreeRow[] = [];
    const walk = (path: string, depth: number) => {
      const listing = dirs[path];
      if (!listing || listing.status === "loading") {
        rows.push({ kind: "loading", key: "loading:" + path, depth });
        return;
      }
      if (listing.status === "error") {
        rows.push({ kind: "status", key: "error:" + path, depth, text: listing.error || "读取目录失败" });
        return;
      }
      for (const entry of listing.entries) {
        if (entry.type === "dir") {
          const open = expanded[entry.path] === true;
          rows.push({ kind: "dir", key: "dir:" + entry.path, path: entry.path, name: entry.name, depth, open });
          if (open) walk(entry.path, depth + 1);
        } else {
          rows.push({ kind: "file", key: "file:" + entry.path, path: entry.path, name: entry.name, depth });
        }
      }
      if (listing.truncated) rows.push({ kind: "truncated", key: "truncated:" + path, depth });
    };
    if (treeProject) walk("", 0);
    return rows;
  }, [dirs, expanded, treeProject]);

  useEffect(() => {
    setShowResults(searching);
  }, [searching]);

  useEffect(() => {
    if (!searching) {
      setSelectedExtensions([]);
    }
  }, [searching]);

  const selectedProjectFilterKey = selectedSearchProjects.slice().sort().join("\u0001");
  const selectedExtensionKey = selectedExtensions.slice().sort().join("\u0001");

  // A new query or filter change always returns to the results list, closing any open preview.
  useEffect(() => {
    if (!searching) return;
    setShowResults(true);
    setFile(null);
  }, [searching, debouncedQuery, selectedProjectFilterKey, selectedExtensionKey]);

  const searchQuery = useQuery({
    queryKey: ["session-hub", "files", "search", debouncedQuery, selectedProjectFilterKey, selectedExtensionKey],
    queryFn: () =>
      searchRpc({
        query: debouncedQuery,
        limit: 80,
        ...(selectedSearchProjects.length > 0 ? { projectKeys: selectedSearchProjects } : {}),
        ...(selectedExtensions.length > 0 ? { extensions: selectedExtensions } : {}),
      }),
    enabled: searching,
    placeholderData: keepPreviousData,
    staleTime: 3000,
    gcTime: 30000,
  });
  const extensionsQuery = useQuery({
    queryKey: ["session-hub", "files", "extensions", selectedProjectFilterKey],
    queryFn: () => extensionsRpc(selectedSearchProjects.length > 0 ? { projectKeys: selectedSearchProjects } : {}),
    staleTime: 30000,
    gcTime: 60000,
    enabled: projects.length > 0 && searching,
  });
  const extensionOptions = extensionsQuery.data?.extensions ?? [];

  const openFile = useCallback((next: { projectKey: string; path: string; name: string }) => {
    setFile(next);
    setShowResults(false);
  }, []);

  const openTreeFile = useCallback(
    (entry: { path: string; name: string }) => {
      openFile({ projectKey: treeProjectKey, path: entry.path, name: entry.name });
    },
    [openFile, treeProjectKey],
  );

  const selectTreeProject = useCallback(
    (key: string) => {
      const project = projects.find((item) => item.key === key);
      setTreeProjectKey(key);
      if (project) toastRef.current.show("已切换项目：" + project.name, { durationMs: 1500 });
    },
    [projects],
  );

  const toggleSearchProject = useCallback(
    (key: string) => {
      const exists = selectedSearchProjects.includes(key);
      const next = exists ? selectedSearchProjects.filter((item) => item !== key) : [...selectedSearchProjects, key];
      setSelectedSearchProjects(next);
      setSelectedExtensions([]);
      const name = projects.find((project) => project.key === key)?.name ?? key;
      toastRef.current.show(
        next.length === 0 ? "搜索项目：全部项目" : (exists ? "已取消项目筛选：" : "已筛选项目：") + name,
        { durationMs: 1500 },
      );
    },
    [projects, selectedSearchProjects],
  );

  const clearSearchProjects = useCallback(() => {
    setSelectedSearchProjects([]);
    setSelectedExtensions([]);
    toastRef.current.show("搜索项目：全部项目", { durationMs: 1500 });
  }, []);

  const toggleExtension = useCallback(
    (ext: string) => {
      const exists = selectedExtensions.includes(ext);
      const next = exists ? selectedExtensions.filter((item) => item !== ext) : [...selectedExtensions, ext];
      setSelectedExtensions(next);
      toastRef.current.show(
        next.length === 0 ? "后缀筛选：全部后缀" : (exists ? "已取消后缀：" : "已筛选后缀：") + "." + ext,
        { durationMs: 1500 },
      );
    },
    [selectedExtensions],
  );

  const clearExtensions = useCallback(() => {
    setSelectedExtensions([]);
    toastRef.current.show("后缀筛选：全部后缀", { durationMs: 1500 });
  }, []);

  const fireClearQuery = useImmediatePress(() => setQuery(""));

  const padding = layout.compact ? 12 : 16;
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const selectedSearchProjectNames = projects
    .filter((project) => selectedSearchProjects.includes(project.key))
    .map((project) => project.name);
  const searchSummary =
    (selectedSearchProjects.length === 0 ? "全部项目" : "项目：" + selectedSearchProjectNames.join("、")) +
    " · " +
    (selectedExtensions.length === 0 ? "全部后缀" : "后缀：" + selectedExtensions.map((ext) => "." + ext).join("/"));

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={{ padding, gap: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: theme.colors.surface1, borderColor: theme.colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10 }}>
          <Icon name="Search" size={16} color={theme.colors.foregroundMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="搜索项目文件内容…"
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="搜索文件内容"
            style={{ flex: 1, paddingVertical: layout.compact ? 8 : 10, color: theme.colors.foreground, fontSize: base }}
          />
          {query.length > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel="清空文件搜索" onPressIn={fireClearQuery} onPress={fireClearQuery} hitSlop={8}>
              <Icon name="X" size={16} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
        {searching ? (
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ width: 30, color: theme.colors.foregroundMuted, fontSize: small }}>项目</Text>
              <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <Chip label="全部" active={selectedSearchProjects.length === 0} theme={theme} accessibilityLabel="文件项目筛选 全部" onPress={clearSearchProjects} />
                {projects.map((project) => (
                  <Chip
                    key={project.key}
                    label={project.name}
                    active={selectedSearchProjects.includes(project.key)}
                    theme={theme}
                    accessibilityLabel={"文件项目筛选 " + project.name}
                    onPress={() => toggleSearchProject(project.key)}
                  />
                ))}
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ width: 30, color: theme.colors.foregroundMuted, fontSize: small }}>后缀</Text>
              <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <Chip label="全部" active={selectedExtensions.length === 0} theme={theme} accessibilityLabel="后缀筛选 全部" onPress={clearExtensions} />
                {extensionOptions.slice(0, 40).map((option) => (
                  <Chip
                    key={option.ext}
                    label={"." + option.ext + " (" + option.count + ")"}
                    active={selectedExtensions.includes(option.ext)}
                    theme={theme}
                    accessibilityLabel={"后缀筛选 ." + option.ext}
                    onPress={() => toggleExtension(option.ext)}
                  />
                ))}
              </View>
            </View>
          </View>
        ) : null}
      </View>

      <View style={{ flex: 1, minHeight: 0, flexDirection: layout.compact ? "column" : "row" }}>
        <View
          style={{
            width: layout.compact ? undefined : 300,
            maxHeight: layout.compact ? 260 : undefined,
            borderRightWidth: layout.compact ? 0 : 1,
            borderBottomWidth: layout.compact ? 1 : 0,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface0,
          }}
        >
          <View style={{ paddingHorizontal: 10, paddingVertical: 8, gap: 6, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: small }}>项目（点击切换目录树）</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="开关显示隐藏文件"
                accessibilityState={{ selected: showHidden }}
                onPressIn={fireToggleHidden}
                onPress={fireToggleHidden}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  minHeight: 28,
                  paddingHorizontal: 9,
                  paddingVertical: 4,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: showHidden ? theme.colors.accent : theme.colors.border,
                  backgroundColor: showHidden ? theme.colors.accent : theme.colors.surface1,
                }}
              >
                <Icon name="Eye" size={13} color={showHidden ? theme.colors.accentForeground : theme.colors.foregroundMuted} />
                <Text pointerEvents="none" style={{ color: showHidden ? theme.colors.accentForeground : theme.colors.foregroundMuted, fontSize: small, fontWeight: showHidden ? "600" : "500" }}>
                  显示隐藏项
                </Text>
              </Pressable>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              {projects.map((project) => (
                <TreeProjectButton
                  key={project.key}
                  project={project}
                  active={project.key === treeProjectKey}
                  theme={theme}
                  onSelect={selectTreeProject}
                />
              ))}
              {projects.length === 0 && !projectsQuery.isPending ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>暂无已注册项目</Text> : null}
            </View>
          </View>
          <FlatList<TreeRow>
            key={treeProjectKey}
            data={treeRows}
            keyExtractor={(row) => row.key}
            getItemLayout={(_, index) => ({ length: TREE_ROW_HEIGHT, offset: TREE_ROW_HEIGHT * index, index })}
            initialNumToRender={30}
            maxToRenderPerBatch={30}
            windowSize={4}
            removeClippedSubviews
            keyboardShouldPersistTaps="handled"
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingVertical: 4 }}
            ListEmptyComponent={projectsQuery.isPending && !projectsQuery.data ? <Loading /> : null}
            renderItem={({ item }) => (
              <TreeRowView row={item} theme={theme} onToggle={toggleTreeDir} onOpenFile={openTreeFile} />
            )}
          />
        </View>

        <View style={{ flex: 1, minHeight: 0 }}>
          {searching && (showResults || !file) ? (
            searchQuery.isPending && !searchQuery.data ? (
              <Loading />
            ) : searchQuery.isError && !searchQuery.data ? (
              <View style={{ padding }}>
                <Text style={{ color: theme.colors.statusDanger, fontSize: base }}>{searchQuery.error instanceof Error ? searchQuery.error.message : "搜索失败"}</Text>
              </View>
            ) : (
              <FlatList<FilesSearchFile>
                data={searchQuery.data?.files ?? []}
                keyExtractor={(item) => item.projectKey + ":" + item.path}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding, gap: 10, paddingBottom: padding * 2 }}
                ListHeaderComponent={
                  searchQuery.data ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: small, paddingBottom: 4 }}>
                      {"找到 " +
                        searchQuery.data.totalFiles +
                        " 个文件" +
                        (searchQuery.data.truncated ? "（结果已截断：达到数量/扫描/时间上限，可缩小项目或后缀范围）" : "") +
                        " · " +
                        searchSummary +
                        " · " +
                        searchQuery.data.tookMs +
                        " ms" +
                        (searchQuery.isFetching ? " · 更新中…" : "")}
                    </Text>
                  ) : null
                }
                ListEmptyComponent={
                  <View style={{ padding: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, gap: 8 }}>
                    <Text style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}>没有找到匹配的文件内容</Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: base, lineHeight: base * 1.5 }}>
                      {"没有文件包含 “" + debouncedQuery + "”。当前筛选：" + searchSummary + "；已跳过 .git、node_modules、dist、build 等目录与二进制/大于 1 MB 的文件。"}
                    </Text>
                  </View>
                }
                renderItem={({ item }) => (
                  <SearchResultCard
                    item={item}
                    theme={theme}
                    onOpen={() => openFile({ projectKey: item.projectKey, path: item.path, name: item.name })}
                  />
                )}
              />
            )
          ) : file ? (
            <FileViewer
              file={file}
              projectName={projects.find((project) => project.key === file.projectKey)?.name ?? file.projectKey}
              theme={theme}
              layout={layout}
              onClose={() => setFile(null)}
              onBackToResults={
                searching
                  ? () => {
                      setFile(null);
                      setShowResults(true);
                    }
                  : undefined
              }
            />
          ) : (
            <ScrollView contentContainerStyle={{ padding }}>
              <View style={{ padding: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, gap: 8 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}>文件浏览器</Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: base, lineHeight: base * 1.5 }}>
                  · 左侧选择项目后展开多层目录，点击文件即可预览内容{"\n"}
                  · 在顶部输入关键词可搜索文件内容，支持按项目与文件后缀过滤{"\n"}
                  · 内容搜索会跳过 .git、node_modules、dist、build 等目录，以及二进制和大于 1 MB 的文件
                </Text>
              </View>
            </ScrollView>
          )}
        </View>
      </View>
      {searching && searchQuery.isFetching ? (
        <View style={{ position: "absolute", top: 8, right: 8 }}>
          <ActivityIndicator size="small" />
        </View>
      ) : null}
    </View>
  );
}
