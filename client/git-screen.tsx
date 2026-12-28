import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, Loading, Modal, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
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
  type GitChange,
  type GitCommitSummary,
  type GitProject,
} from "../shared/contracts";
import { CodeLines } from "./code-view";
import { formatRelativeTime } from "./format";
import { getGithubCodePalette, type GithubCodePalette } from "./github-theme";
import { useImmediatePress } from "./press";

type Theme = PluginScreenProps["theme"];
type DiffSource = "staged" | "unstaged" | "untracked";

type Selection =
  | { kind: "diff"; source: DiffSource; path: string | null; title: string }
  | { kind: "commit"; hash: string }
  | { kind: "commit-diff"; hash: string; path: string | null }
  | { kind: "branch-diff"; base: string; path: string | null }
  | { kind: "file"; path: string; ref: string | null; back: Selection };

type GitRow =
  | { kind: "section"; key: string; section: "staged" | "unstaged" | "untracked" | "commits" | "branch"; title: string; count: number }
  | { kind: "change"; key: string; source: DiffSource; change: GitChange }
  | { kind: "branch-change"; key: string; base: string; change: GitChange }
  | { kind: "commit"; key: string; commit: GitCommitSummary }
  | { kind: "hint"; key: string; text: string };

function codeLabel(code: string): string {
  const kind = code[0];
  if (kind === "?") return "U";
  if (kind === "A" || kind === "M" || kind === "D" || kind === "R" || kind === "C" || kind === "U" || kind === "T") return kind;
  return kind || "?";
}

function codeColor(code: string, theme: Theme): string {
  const kind = code[0];
  if (kind === "A" || kind === "?") return theme.colors.statusSuccess;
  if (kind === "D") return theme.colors.statusDanger;
  if (kind === "U" || kind === "T") return theme.colors.statusWarning;
  if (kind === "R" || kind === "C") return theme.colors.accent;
  return theme.colors.foregroundMuted;
}

function SmallButton({
  label,
  accessibilityLabel,
  icon,
  theme,
  onPress,
  primary,
  disabled,
}: {
  label: string;
  accessibilityLabel?: string;
  icon?: string;
  theme: Theme;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  const foreground = primary ? theme.colors.accentForeground : theme.colors.foreground;
  const fire = useImmediatePress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      disabled={disabled}
      onPressIn={fire}
      onPress={fire}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        minHeight: 30,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 8,
        backgroundColor: primary ? theme.colors.accent : theme.colors.surface2,
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {icon ? <Icon name={icon} size={13} color={foreground} /> : null}
      <Text pointerEvents="none" style={{ color: foreground, fontSize: theme.fontSize?.sm ?? 12, fontWeight: primary ? "600" : "500" }}>
        {label}
      </Text>
    </Pressable>
  );
}

function ProjectButton({
  project,
  active,
  theme,
  onSelect,
}: {
  project: GitProject;
  active: boolean;
  theme: Theme;
  onSelect: (key: string) => void;
}) {
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(() => onSelect(project.key));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"Git 项目 " + project.name}
      accessibilityState={{ selected: active }}
      onPressIn={fire}
      onPress={fire}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        minHeight: 30,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
      }}
    >
      <Icon name="GitBranch" size={13} color={active ? theme.colors.accentForeground : theme.colors.foregroundMuted} />
      <Text
        pointerEvents="none"
        numberOfLines={1}
        style={{ color: active ? theme.colors.accentForeground : theme.colors.foreground, fontSize: small, fontWeight: active ? "600" : "500" }}
      >
        {project.name}
      </Text>
    </Pressable>
  );
}

function SectionRow({
  title,
  count,
  clickable,
  active,
  theme,
  onPress,
}: {
  title: string;
  count: number;
  clickable: boolean;
  active: boolean;
  theme: Theme;
  onPress: () => void;
}) {
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"分组 " + title}
      disabled={!clickable}
      onPressIn={fire}
      onPress={fire}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 32,
        paddingHorizontal: 10,
        backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      }}
    >
      <Text pointerEvents="none" style={{ color: theme.colors.foregroundMuted, fontSize: small, fontWeight: "600" }}>
        {title}
      </Text>
      <View style={{ paddingHorizontal: 6, borderRadius: 999, backgroundColor: theme.colors.surface2 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: small - 1 }}>{count}</Text>
      </View>
      <View style={{ flex: 1 }} />
      {clickable ? (
        <Text pointerEvents="none" style={{ color: theme.colors.accent, fontSize: small - 1 }}>
          查看全部 diff
        </Text>
      ) : null}
    </Pressable>
  );
}

function ChangeRow({
  change,
  active,
  theme,
  onPress,
}: {
  change: GitChange;
  active: boolean;
  theme: Theme;
  onPress: () => void;
}) {
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(onPress);
  const label = change.origPath ? change.origPath + " → " + change.path : change.path;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"查看 diff " + change.path}
      accessibilityState={{ selected: active }}
      onPressIn={fire}
      onPress={fire}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 32,
        paddingHorizontal: 10,
        paddingVertical: 4,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
      }}
    >
      <View style={{ width: 22, alignItems: "center" }}>
        <Text style={{ color: codeColor(change.code, theme), fontSize: small, fontWeight: "700", fontFamily: "monospace" }}>
          {codeLabel(change.code)}
        </Text>
      </View>
      <Text
        pointerEvents="none"
        numberOfLines={1}
        style={{
          flex: 1,
          color: change.code[0] === "D" ? theme.colors.foregroundMuted : theme.colors.foreground,
          fontSize: small,
          textDecorationLine: change.code[0] === "D" ? "line-through" : "none",
        }}
      >
        {label}
      </Text>
      <Icon name="ChevronRight" size={13} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

function CommitRow({
  commit,
  active,
  theme,
  onPress,
}: {
  commit: GitCommitSummary;
  active: boolean;
  theme: Theme;
  onPress: () => void;
}) {
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"查看提交 " + commit.shortHash}
      accessibilityState={{ selected: active }}
      onPressIn={fire}
      onPress={fire}
      style={{
        minHeight: 46,
        justifyContent: "center",
        gap: 2,
        paddingHorizontal: 10,
        paddingVertical: 5,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
      }}
    >
      <Text pointerEvents="none" numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: base, fontWeight: "600" }}>
        {commit.subject || "(无提交信息)"}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text pointerEvents="none" style={{ color: theme.colors.accent, fontSize: small, fontFamily: "monospace" }}>
          {commit.shortHash}
        </Text>
        <Text pointerEvents="none" numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: small, flexShrink: 1 }}>
          {commit.author + " · " + formatRelativeTime(commit.authoredAt)}
        </Text>
      </View>
    </Pressable>
  );
}

type DiffKind = "add" | "del" | "ctx" | "hunk" | "meta";

interface DiffRow {
  key: string;
  text: string;
  kind: DiffKind;
  oldNo: number | null;
  newNo: number | null;
}

const MAX_DIFF_LINES = 5000;

function parseDiffLines(diff: string): { rows: DiffRow[]; clipped: boolean } {
  const raw = diff.length > 0 ? diff.split("\n") : [];
  const clipped = raw.length > MAX_DIFF_LINES;
  const limit = clipped ? MAX_DIFF_LINES : raw.length;
  const rows: DiffRow[] = [];
  let oldNo: number | null = null;
  let newNo: number | null = null;
  let inHunk = false;
  for (let i = 0; i < limit; i++) {
    const line = raw[i]!;
    if (line.startsWith("diff --git ") || line.startsWith("diff --cc ") || line.startsWith("diff --combined ")) {
      inHunk = false;
      oldNo = null;
      newNo = null;
      rows.push({ key: "m" + i, text: line, kind: "meta", oldNo: null, newNo: null });
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      inHunk = true;
      rows.push({ key: "h" + i, text: line, kind: "hunk", oldNo: null, newNo: null });
      continue;
    }
    if (!inHunk || oldNo === null || newNo === null) {
      rows.push({ key: "m" + i, text: line, kind: "meta", oldNo: null, newNo: null });
      continue;
    }
    if (line.startsWith("\\ No newline at end of file")) {
      rows.push({ key: "m" + i, text: line, kind: "meta", oldNo: null, newNo: null });
    } else if (line.startsWith("+")) {
      rows.push({ key: "a" + i, text: line, kind: "add", oldNo: null, newNo });
      newNo++;
    } else if (line.startsWith("-")) {
      rows.push({ key: "d" + i, text: line, kind: "del", oldNo, newNo: null });
      oldNo++;
    } else if (line.startsWith(" ")) {
      rows.push({ key: "c" + i, text: line, kind: "ctx", oldNo, newNo });
      oldNo++;
      newNo++;
    } else {
      rows.push({ key: "m" + i, text: line, kind: "meta", oldNo: null, newNo: null });
    }
  }
  return { rows, clipped };
}

const DiffRowView = memo(function DiffRowView({
  row,
  theme,
  layout,
  palette,
}: {
  row: DiffRow;
  theme: Theme;
  layout: PluginScreenProps["layout"];
  palette: GithubCodePalette;
}) {
  const codeSize = theme.fontSize?.code ?? 12;
  const lineHeight = codeSize * 1.55;
  const mono = layout.platform === "ios" ? "Menlo" : "monospace";
  if (row.kind === "hunk") {
    return (
      <View style={{ backgroundColor: palette.hunkBg, paddingHorizontal: 10, paddingVertical: 3 }}>
        <Text style={{ color: palette.hunkText, fontSize: codeSize, lineHeight, fontFamily: mono, fontWeight: "600" }}>
          {row.text.length > 0 ? row.text : " "}
        </Text>
      </View>
    );
  }
  if (row.kind === "meta") {
    return (
      <View style={{ paddingHorizontal: 10, paddingVertical: 2 }}>
        <Text style={{ color: palette.muted, fontSize: codeSize, lineHeight, fontFamily: mono }}>
          {row.text.length > 0 ? row.text : " "}
        </Text>
      </View>
    );
  }
  const isAdd = row.kind === "add";
  const isDel = row.kind === "del";
  const rowBg = isAdd ? palette.addBg : isDel ? palette.delBg : palette.bg;
  const gutterBg = isAdd ? palette.addGutter : isDel ? palette.delGutter : palette.gutterBg;
  const signColor = isAdd ? palette.addSign : isDel ? palette.delSign : palette.lineNumber;
  const textColor = isAdd ? palette.addText : isDel ? palette.delText : palette.text;
  const gutterText = isAdd ? palette.addSign : isDel ? palette.delSign : palette.lineNumber;
  const first = row.text.slice(0, 1);
  const rest = row.text.slice(1);
  return (
    <View style={{ flexDirection: "row", alignItems: "stretch", backgroundColor: rowBg }}>
      <View style={{ flexDirection: "row", backgroundColor: gutterBg }}>
        <Text style={{ width: 46, textAlign: "right", paddingRight: 6, color: gutterText, fontSize: codeSize, lineHeight, fontFamily: mono }}>
          {row.oldNo ?? ""}
        </Text>
        <Text style={{ width: 46, textAlign: "right", paddingRight: 8, color: gutterText, fontSize: codeSize, lineHeight, fontFamily: mono }}>
          {row.newNo ?? ""}
        </Text>
      </View>
      <Text style={{ flex: 1, paddingLeft: 10, paddingRight: 10, color: textColor, fontSize: codeSize, lineHeight, fontFamily: mono }}>
        <Text style={{ color: signColor, fontWeight: "700" }}>{first.length > 0 ? first : " "}</Text>
        {rest}
      </Text>
    </View>
  );
});

function DiffLines({ diff, theme, layout }: { diff: string; theme: Theme; layout: PluginScreenProps["layout"] }) {
  const palette = getGithubCodePalette(theme);
  const parsed = useMemo(() => parseDiffLines(diff), [diff]);
  const base = theme.fontSize?.base ?? 14;
  if (diff.trim().length === 0) {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: palette.muted, fontSize: base }}>
          没有可显示的 diff（可能无差异、是二进制文件或仅权限变化）。
        </Text>
      </View>
    );
  }
  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        margin: 12,
        marginTop: 8,
        borderWidth: 1,
        borderColor: palette.border,
        borderRadius: 8,
        backgroundColor: palette.bg,
        overflow: "hidden",
      }}
    >
      <FlatList<DiffRow>
        data={parsed.rows}
        keyExtractor={(row) => row.key}
        initialNumToRender={60}
        maxToRenderPerBatch={60}
        windowSize={5}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingVertical: 6 }}
        ListFooterComponent={
          parsed.clipped ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: 12, paddingHorizontal: 10, paddingTop: 6 }}>
              diff 过长，仅显示前 {MAX_DIFF_LINES} 行
            </Text>
          ) : null
        }
        renderItem={({ item }) => <DiffRowView row={item} theme={theme} layout={layout} palette={palette} />}
      />
    </View>
  );
}

function PanelHeader({
  icon,
  title,
  theme,
  onBack,
  onViewFile,
  onClose,
}: {
  icon?: string;
  title: string;
  theme: Theme;
  onBack?: () => void;
  onViewFile?: () => void;
  onClose: () => void;
}) {
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const actionStyle = { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: theme.colors.surface2 } as const;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      }}
    >
      {icon ? <Icon name={icon} size={15} color={theme.colors.accent} /> : null}
      <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: base, fontWeight: "600", flexShrink: 1 }}>
        {title}
      </Text>
      {onViewFile ? <BackCloseButton label="查看完整文件" theme={theme} onPress={onViewFile} style={actionStyle} /> : null}
      {onBack ? <BackCloseButton label="返回" theme={theme} onPress={onBack} style={actionStyle} /> : null}
      <BackCloseButton label="关闭" theme={theme} onPress={onClose} style={actionStyle} />
    </View>
  );
}

function BackCloseButton({
  label,
  theme,
  onPress,
  style,
}: {
  label: string;
  theme: Theme;
  onPress: () => void;
  style: object;
}) {
  const fire = useImmediatePress(onPress);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPressIn={fire} onPress={fire} style={style}>
      <Text pointerEvents="none" style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }}>
        {label}
      </Text>
    </Pressable>
  );
}

function WorkingDiffPanel({
  projectKey,
  source,
  path,
  title,
  theme,
  layout,
  onViewFile,
  onClose,
}: {
  projectKey: string;
  source: DiffSource;
  path: string | null;
  title: string;
  theme: Theme;
  layout: PluginScreenProps["layout"];
  onViewFile?: () => void;
  onClose: () => void;
}) {
  const diffRpc = useRpc(gitDiffRpc);
  const query = useQuery({
    queryKey: ["session-hub", "git", "diff", projectKey, source, path ?? ""],
    queryFn: () =>
      diffRpc({
        projectKey,
        ...(path ? { path } : {}),
        ...(source === "untracked" ? { untracked: true } : { staged: source === "staged" }),
      }),
    staleTime: 5000,
    gcTime: 15000,
    retry: false,
  });
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const data = query.data;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <PanelHeader icon="FileText" title={title} theme={theme} onViewFile={onViewFile} onClose={onClose} />
      {query.isPending && !data ? (
        <Loading />
      ) : query.isError && !data ? (
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: base }}>
            {query.error instanceof Error ? query.error.message : "读取 diff 失败"}
          </Text>
        </View>
      ) : (
        <View style={{ flex: 1, minHeight: 0 }}>
          {data?.truncated ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: small, paddingHorizontal: 12, paddingTop: 8 }}>
              该 diff 较大，仅显示前 200 KB
            </Text>
          ) : null}
          <DiffLines diff={data?.diff ?? ""} theme={theme} layout={layout} />
        </View>
      )}
    </View>
  );
}

function CommitDetailPanel({
  projectKey,
  hash,
  theme,
  layout,
  onOpenFullDiff,
  onOpenFile,
  onClose,
}: {
  projectKey: string;
  hash: string;
  theme: Theme;
  layout: PluginScreenProps["layout"];
  onOpenFullDiff: (hash: string) => void;
  onOpenFile: (hash: string, change: GitChange) => void;
  onClose: () => void;
}) {
  const commitRpc = useRpc(gitCommitRpc);
  const query = useQuery({
    queryKey: ["session-hub", "git", "commit", projectKey, hash],
    queryFn: () => commitRpc({ projectKey, hash }),
    staleTime: 30000,
    gcTime: 30000,
    retry: false,
  });
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const data = query.data?.commit;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <PanelHeader
        icon="GitBranch"
        title={"提交 " + (data?.shortHash ?? hash.slice(0, 7))}
        theme={theme}
        onClose={onClose}
      />
      {query.isPending && !data ? (
        <Loading />
      ) : query.isError && !data ? (
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: base }}>
            {query.error instanceof Error ? query.error.message : "读取提交失败"}
          </Text>
        </View>
      ) : data ? (
        <View style={{ flex: 1, minHeight: 0 }}>
          <View style={{ padding: 12, gap: 6, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
            <Text selectable style={{ color: theme.colors.foreground, fontSize: base, fontWeight: "600" }}>
              {data.subject || "(无提交信息)"}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
              {data.author + " · " + formatRelativeTime(data.authoredAt) + " · " + data.hash.slice(0, 12)}
            </Text>
            {data.body ? (
              <Text numberOfLines={4} style={{ color: theme.colors.foregroundMuted, fontSize: small, lineHeight: small * 1.5 }}>
                {data.body}
              </Text>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <SmallButton label="查看完整 diff" icon="FileText" theme={theme} primary onPress={() => onOpenFullDiff(data.hash)} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
                {"更改的文件 " + data.files.length + (data.filesTruncated ? "（已截断）" : "")}
              </Text>
            </View>
          </View>
          <FlatList<GitChange>
            data={data.files}
            keyExtractor={(item) => item.code + ":" + item.path}
            initialNumToRender={30}
            maxToRenderPerBatch={30}
            windowSize={5}
            style={{ flex: 1 }}
            ListEmptyComponent={
              <View style={{ padding: 16 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: base }}>该提交没有文件变更。</Text>
              </View>
            }
            renderItem={({ item }) => (
              <ChangeRow change={item} active={false} theme={theme} onPress={() => onOpenFile(data.hash, item)} />
            )}
          />
        </View>
      ) : null}
    </View>
  );
}

function CommitDiffPanel({
  projectKey,
  hash,
  path,
  theme,
  layout,
  onBack,
  onViewFile,
  onClose,
}: {
  projectKey: string;
  hash: string;
  path: string | null;
  theme: Theme;
  layout: PluginScreenProps["layout"];
  onBack?: () => void;
  onViewFile?: () => void;
  onClose: () => void;
}) {
  const diffRpc = useRpc(gitCommitDiffRpc);
  const query = useQuery({
    queryKey: ["session-hub", "git", "commitDiff", projectKey, hash, path ?? ""],
    queryFn: () => diffRpc({ projectKey, hash, ...(path ? { path } : {}) }),
    staleTime: 5000,
    gcTime: 15000,
    retry: false,
  });
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const data = query.data;
  const title = (path ?? "完整 diff") + " · " + hash.slice(0, 7);
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <PanelHeader icon="FileText" title={title} theme={theme} onBack={onBack} onViewFile={onViewFile} onClose={onClose} />
      {query.isPending && !data ? (
        <Loading />
      ) : query.isError && !data ? (
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: base }}>
            {query.error instanceof Error ? query.error.message : "读取提交 diff 失败"}
          </Text>
        </View>
      ) : (
        <View style={{ flex: 1, minHeight: 0 }}>
          {data?.truncated ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: small, paddingHorizontal: 12, paddingTop: 8 }}>
              该 diff 较大，仅显示前 200 KB
            </Text>
          ) : null}
          <DiffLines diff={data?.diff ?? ""} theme={theme} layout={layout} />
        </View>
      )}
    </View>
  );
}

function BranchDiffPanel({
  projectKey,
  base,
  path,
  theme,
  layout,
  onViewFile,
  onClose,
}: {
  projectKey: string;
  base: string;
  path: string | null;
  theme: Theme;
  layout: PluginScreenProps["layout"];
  onViewFile?: () => void;
  onClose: () => void;
}) {
  const diffRpc = useRpc(gitBranchDiffRpc);
  const query = useQuery({
    queryKey: ["session-hub", "git", "branchDiff", projectKey, base, path ?? ""],
    queryFn: () => diffRpc({ projectKey, base, ...(path ? { path } : {}) }),
    staleTime: 5000,
    gcTime: 15000,
    retry: false,
  });
  const baseSize = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const data = query.data;
  const title = (path ?? "全部分支更改") + " · " + base + "...HEAD";
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <PanelHeader icon="GitBranch" title={title} theme={theme} onViewFile={onViewFile} onClose={onClose} />
      {query.isPending && !data ? (
        <Loading />
      ) : query.isError && !data ? (
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: baseSize }}>
            {query.error instanceof Error ? query.error.message : "读取分支 diff 失败"}
          </Text>
        </View>
      ) : (
        <View style={{ flex: 1, minHeight: 0 }}>
          {data?.truncated ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: small, paddingHorizontal: 12, paddingTop: 8 }}>
              该 diff 较大，仅显示前 200 KB
            </Text>
          ) : null}
          <DiffLines diff={data?.diff ?? ""} theme={theme} layout={layout} />
        </View>
      )}
    </View>
  );
}

function formatBytes(size: number): string {
  if (size < 1024) return size + " B";
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + " KB";
  return (size / (1024 * 1024)).toFixed(2) + " MB";
}

function GitFilePanel({
  projectKey,
  path,
  refName,
  theme,
  layout,
  onBack,
  onClose,
}: {
  projectKey: string;
  path: string;
  refName: string | null;
  theme: Theme;
  layout: PluginScreenProps["layout"];
  onBack: () => void;
  onClose: () => void;
}) {
  const fileRpc = useRpc(gitFileRpc);
  const query = useQuery({
    queryKey: ["session-hub", "git", "file", projectKey, path, refName ?? ""],
    queryFn: () => fileRpc({ projectKey, path, ...(refName ? { ref: refName } : {}) }),
    staleTime: 5000,
    gcTime: 15000,
    retry: false,
  });
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const data = query.data;
  const title = refName ? path + " @ " + refName.slice(0, 7) : path + "（工作区）";
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <PanelHeader icon="FileText" title={title} theme={theme} onBack={onBack} onClose={onClose} />
      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: small, paddingHorizontal: 12, paddingTop: 6 }}>
        {(refName ? "版本：" + refName.slice(0, 12) : "工作区文件") + (data ? " · " + formatBytes(data.size) : "")}
        {data?.truncated ? " · 仅显示前 64 KB" : ""}
      </Text>
      {query.isPending && !data ? (
        <Loading />
      ) : query.isError && !data ? (
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: base }}>
            {query.error instanceof Error ? query.error.message : "读取文件失败"}
          </Text>
        </View>
      ) : data?.binary ? (
        <View style={{ padding: 16 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: base }}>
            {"二进制文件，无法查看（" + formatBytes(data.size) + "）"}
          </Text>
        </View>
      ) : (
        <View style={{ flex: 1, minHeight: 0 }}>
          <CodeLines content={data?.content ?? ""} theme={theme} layout={layout} />
        </View>
      )}
    </View>
  );
}

function BranchOption({
  name,
  active,
  theme,
  onSelect,
}: {
  name: string;
  active: boolean;
  theme: Theme;
  onSelect: (name: string) => void;
}) {
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(() => onSelect(name));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"选择基线分支 " + name}
      accessibilityState={{ selected: active }}
      onPressIn={fire}
      onPress={fire}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 34,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
      }}
    >
      <Icon name="GitBranch" size={13} color={active ? theme.colors.accentForeground : theme.colors.foregroundMuted} />
      <Text
        pointerEvents="none"
        numberOfLines={1}
        style={{ flex: 1, color: active ? theme.colors.accentForeground : theme.colors.foreground, fontSize: small, fontWeight: active ? "600" : "500" }}
      >
        {name}
      </Text>
      {active ? <Icon name="Check" size={13} color={theme.colors.accentForeground} /> : null}
    </Pressable>
  );
}

function InfoCard({ title, lines, theme }: { title: string; lines: string[]; theme: Theme }) {
  const base = theme.fontSize?.base ?? 14;
  return (
    <View style={{ padding: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, gap: 8 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}>{title}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: base, lineHeight: base * 1.5 }}>{lines.join("\n")}</Text>
    </View>
  );
}

export function GitScreen({ theme, layout }: PluginScreenProps) {
  const projectsRpc = useRpc(gitProjectsRpc);
  const statusRpc = useRpc(gitStatusRpc);
  const commitsRpc = useRpc(gitCommitsRpc);
  const branchesRpc = useRpc(gitBranchesRpc);
  const branchChangesRpc = useRpc(gitBranchChangesRpc);
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const queryClient = useQueryClient();
  const [projectKey, setProjectKey] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [baseBranch, setBaseBranch] = useState("");
  const [basePickerOpen, setBasePickerOpen] = useState(false);

  const projectsQuery = useQuery({
    queryKey: ["session-hub", "git", "projects"],
    queryFn: () => projectsRpc({}),
    staleTime: 30000,
    gcTime: 60000,
    retry: false,
  });
  const projects: GitProject[] = projectsQuery.data?.projects ?? [];

  useEffect(() => {
    if (projects.length === 0) return;
    setProjectKey((current) => (current && projects.some((project) => project.key === current) ? current : projects[0]!.key));
  }, [projects]);

  useEffect(() => {
    setSelection(null);
    setBaseBranch("");
    setBasePickerOpen(false);
  }, [projectKey]);

  const statusQuery = useQuery({
    queryKey: ["session-hub", "git", "status", projectKey],
    queryFn: () => statusRpc({ projectKey }),
    enabled: projectKey.length > 0,
    staleTime: 5000,
    gcTime: 30000,
    retry: false,
  });
  const commitsQuery = useQuery({
    queryKey: ["session-hub", "git", "commits", projectKey],
    queryFn: () => commitsRpc({ projectKey, limit: 30 }),
    enabled: projectKey.length > 0,
    staleTime: 15000,
    gcTime: 30000,
    retry: false,
  });
  const branchesQuery = useQuery({
    queryKey: ["session-hub", "git", "branches", projectKey],
    queryFn: () => branchesRpc({ projectKey }),
    enabled: projectKey.length > 0,
    staleTime: 30000,
    gcTime: 60000,
    retry: false,
  });
  const branches = branchesQuery.data?.branches ?? [];
  const currentBranch = branchesQuery.data?.current ?? statusQuery.data?.branch ?? "";
  const branchOptions = branches.filter((name) => name !== currentBranch);

  useEffect(() => {
    if (!projectKey || branches.length === 0) {
      setBaseBranch("");
      return;
    }
    setBaseBranch((current) => {
      if (current && current !== currentBranch && branches.includes(current)) return current;
      const candidates = [statusQuery.data?.upstream, "main", "master", "origin/main", "origin/master", "develop", "dev"].filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      );
      for (const candidate of candidates) {
        if (candidate !== currentBranch && branches.includes(candidate)) return candidate;
      }
      return branches.find((name) => name !== currentBranch) ?? "";
    });
  }, [branchesQuery.data, currentBranch, projectKey, statusQuery.data?.upstream]);

  const branchChangesQuery = useQuery({
    queryKey: ["session-hub", "git", "branchChanges", projectKey, baseBranch],
    queryFn: () => branchChangesRpc({ projectKey, base: baseBranch }),
    enabled: projectKey.length > 0 && baseBranch.length > 0,
    staleTime: 10000,
    gcTime: 30000,
    retry: false,
  });

  const fireOpenBase = useImmediatePress(() => setBasePickerOpen(true));

  const selectProject = useCallback(
    (key: string) => {
      const project = projects.find((item) => item.key === key);
      setProjectKey(key);
      setSelection(null);
      setBaseBranch("");
      setBasePickerOpen(false);
      if (project) toastRef.current.show("已切换项目：" + project.name, { durationMs: 1500 });
    },
    [projects],
  );

  const refreshGit = useCallback(() => {
    toastRef.current.show("正在刷新 Git 状态…", { durationMs: 1200 });
    void queryClient
      .invalidateQueries({ predicate: (query) => query.queryKey[0] === "session-hub" && query.queryKey[1] === "git" })
      .then(() => toastRef.current.show("Git 状态已刷新", { durationMs: 1400 }))
      .catch(() => undefined);
  }, [queryClient]);

  const rows = useMemo(() => {
    const list: GitRow[] = [];
    if (baseBranch) {
      const branchData = branchChangesQuery.data;
      const files = branchData?.files ?? [];
      list.push({ kind: "section", key: "sec:branch", section: "branch", title: "分支更改 · " + baseBranch, count: files.length });
      if (!branchData) {
        list.push({
          kind: "hint",
          key: "hint:branch-loading",
          text: branchChangesQuery.isError
            ? branchChangesQuery.error instanceof Error
              ? branchChangesQuery.error.message
              : "读取分支更改失败"
            : "正在读取分支更改…",
        });
      } else if (files.length === 0) {
        list.push({ kind: "hint", key: "hint:branch-empty", text: "相对 " + baseBranch + " 没有更改" });
      } else {
        for (const change of files) list.push({ kind: "branch-change", key: "branch:" + change.path, base: baseBranch, change });
        if (branchData.filesTruncated) list.push({ kind: "hint", key: "hint:branch-truncated", text: "文件过多，仅显示前 500 个" });
      }
    }
    const status = statusQuery.data;
    if (status) {
      list.push({ kind: "section", key: "sec:staged", section: "staged", title: "暂存更改", count: status.staged.length });
      if (status.staged.length === 0) list.push({ kind: "hint", key: "hint:staged", text: "没有暂存更改" });
      for (const change of status.staged) list.push({ kind: "change", key: "staged:" + change.path, source: "staged", change });
      list.push({ kind: "section", key: "sec:unstaged", section: "unstaged", title: "更改", count: status.unstaged.length });
      if (status.unstaged.length === 0) list.push({ kind: "hint", key: "hint:unstaged", text: "没有未暂存的更改" });
      for (const change of status.unstaged) list.push({ kind: "change", key: "unstaged:" + change.path, source: "unstaged", change });
      if (status.untracked.length > 0) {
        list.push({ kind: "section", key: "sec:untracked", section: "untracked", title: "未跟踪", count: status.untracked.length });
        for (const change of status.untracked) list.push({ kind: "change", key: "untracked:" + change.path, source: "untracked", change });
      }
      if (status.truncated) list.push({ kind: "hint", key: "hint:truncated", text: "变更过多，仅显示前 300 项" });
    }
    const commits = commitsQuery.data?.commits ?? [];
    list.push({ kind: "section", key: "sec:commits", section: "commits", title: "最近提交", count: commits.length });
    if (commitsQuery.data && commits.length === 0) list.push({ kind: "hint", key: "hint:commits", text: "暂无提交记录" });
    for (const commit of commits) list.push({ kind: "commit", key: "commit:" + commit.hash, commit });
    return list;
  }, [branchChangesQuery.data, branchChangesQuery.error, branchChangesQuery.isError, baseBranch, statusQuery.data, commitsQuery.data]);

  const selectSection = useCallback(
    (section: "staged" | "unstaged" | "untracked" | "commits" | "branch") => {
      if (section === "staged") setSelection({ kind: "diff", source: "staged", path: null, title: "暂存更改（全部）" });
      else if (section === "unstaged") setSelection({ kind: "diff", source: "unstaged", path: null, title: "未提交更改（全部）" });
      else if (section === "branch") {
        if (baseBranch) setSelection({ kind: "branch-diff", base: baseBranch, path: null });
      } else if (section === "untracked") toastRef.current.show("未跟踪文件请逐个点击查看 diff", { durationMs: 1500 });
    },
    [baseBranch],
  );

  const selectChange = useCallback((source: DiffSource, change: GitChange) => {
    if (source === "untracked" && change.path.endsWith("/")) {
      toastRef.current.show("未跟踪目录可在文件浏览器中查看", { durationMs: 1500 });
      return;
    }
    const label = change.origPath ? change.origPath + " → " + change.path : change.path;
    setSelection({ kind: "diff", source, path: change.path, title: label });
  }, []);

  const padding = layout.compact ? 12 : 16;
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const status = statusQuery.data;

  function renderRow(row: GitRow) {
    if (row.kind === "section") {
      const clickable = (row.section === "staged" || row.section === "unstaged" || row.section === "branch") && row.count > 0;
      const active =
        row.section === "branch"
          ? selection?.kind === "branch-diff" && selection.path === null && selection.base === baseBranch
          : selection?.kind === "diff" && selection.path === null && selection.source === row.section;
      return (
        <SectionRow
          title={row.title}
          count={row.count}
          clickable={clickable}
          active={active}
          theme={theme}
          onPress={() => selectSection(row.section)}
        />
      );
    }
    if (row.kind === "hint") {
      return (
        <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>{row.text}</Text>
        </View>
      );
    }
    if (row.kind === "change") {
      const active = selection?.kind === "diff" && selection.source === row.source && selection.path === row.change.path;
      return <ChangeRow change={row.change} active={active} theme={theme} onPress={() => selectChange(row.source, row.change)} />;
    }
    if (row.kind === "branch-change") {
      const active = selection?.kind === "branch-diff" && selection.base === row.base && selection.path === row.change.path;
      return (
        <ChangeRow
          change={row.change}
          active={active}
          theme={theme}
          onPress={() => setSelection({ kind: "branch-diff", base: row.base, path: row.change.path })}
        />
      );
    }
    const active =
      (selection?.kind === "commit" || selection?.kind === "commit-diff") && selection.hash === row.commit.hash;
    return <CommitRow commit={row.commit} active={active} theme={theme} onPress={() => setSelection({ kind: "commit", hash: row.commit.hash })} />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={{ padding, gap: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>Git 项目</Text>
          {projects.map((project) => (
            <ProjectButton
              key={project.key}
              project={project}
              active={project.key === projectKey}
              theme={theme}
              onSelect={selectProject}
            />
          ))}
          {projects.length === 0 && !projectsQuery.isPending ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>暂无 Git 项目</Text>
          ) : null}
          <View style={{ flex: 1, minWidth: 8 }} />
          <SmallButton label="刷新" icon="RefreshCw" theme={theme} onPress={refreshGit} disabled={!projectKey} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          {status ? (
            <>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: theme.colors.surface2 }}>
                <Icon name="GitBranch" size={12} color={theme.colors.accent} />
                <Text style={{ color: theme.colors.foreground, fontSize: small, fontWeight: "600" }}>
                  {status.branch + (status.detached ? "（分离 HEAD）" : "")}
                </Text>
              </View>
              {status.upstream ? (
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
                  {"→ " + status.upstream}
                </Text>
              ) : null}
              {status.ahead > 0 ? <Text style={{ color: theme.colors.statusSuccess, fontSize: small }}>{"↑ " + status.ahead}</Text> : null}
              {status.behind > 0 ? <Text style={{ color: theme.colors.statusWarning, fontSize: small }}>{"↓ " + status.behind}</Text> : null}
              {status.noCommits ? <Text style={{ color: theme.colors.statusWarning, fontSize: small }}>尚无提交</Text> : null}
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
                {"暂存 " + status.staged.length + " · 更改 " + status.unstaged.length + " · 未跟踪 " + status.untracked.length}
              </Text>
              {status.truncated ? <Text style={{ color: theme.colors.statusWarning, fontSize: small }}>变更已截断</Text> : null}
            </>
          ) : projectKey && statusQuery.isPending ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>正在读取 Git 状态…</Text>
          ) : (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
              {projectsQuery.isPending ? "正在读取 Git 项目…" : projects.length === 0 ? "请先在 Paseo 中添加 Git 项目" : ""}
            </Text>
          )}
          {projectKey && (statusQuery.isFetching || commitsQuery.isFetching) ? <ActivityIndicator size="small" /> : null}
        </View>
      </View>

      <View style={{ flex: 1, minHeight: 0, flexDirection: layout.compact ? "column" : "row" }}>
        <View
          style={{
            width: layout.compact ? undefined : 330,
            maxHeight: layout.compact ? 280 : undefined,
            borderRightWidth: layout.compact ? 0 : 1,
            borderBottomWidth: layout.compact ? 1 : 0,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface0,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>变更与提交</Text>
            <View style={{ flex: 1 }} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="选择分支对比基线"
              disabled={branchOptions.length === 0}
              onPressIn={fireOpenBase}
              onPress={fireOpenBase}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                minHeight: 26,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
                opacity: branchOptions.length === 0 ? 0.55 : 1,
              }}
            >
              <Icon name="GitBranch" size={12} color={theme.colors.foregroundMuted} />
              <Text pointerEvents="none" numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: small }}>
                {baseBranch ? "对比 " + baseBranch : "选择基线"}
              </Text>
            </Pressable>
          </View>
          {!projectKey ? (
            <View style={{ padding: 16 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>请选择一个 Git 项目</Text>
            </View>
          ) : statusQuery.isPending && !statusQuery.data ? (
            <Loading />
          ) : statusQuery.isError && !statusQuery.data ? (
            <View style={{ padding: 12, gap: 8 }}>
              <Text style={{ color: theme.colors.statusDanger, fontSize: small }}>
                {statusQuery.error instanceof Error ? statusQuery.error.message : "读取 Git 状态失败"}
              </Text>
              <SmallButton
                label="重试"
                icon="RefreshCw"
                theme={theme}
                onPress={() => {
                  toast.show("正在重新加载…", { durationMs: 1200 });
                  void statusQuery.refetch();
                  void commitsQuery.refetch();
                }}
              />
            </View>
          ) : (
            <FlatList<GitRow>
              data={rows}
              keyExtractor={(row) => row.key}
              initialNumToRender={30}
              maxToRenderPerBatch={30}
              windowSize={5}
              keyboardShouldPersistTaps="handled"
              style={{ flex: 1 }}
              renderItem={({ item }) => renderRow(item)}
            />
          )}
        </View>

        <View style={{ flex: 1, minHeight: 0 }}>
          {projectKey && selection ? (
            selection.kind === "diff" ? (
              <WorkingDiffPanel
                projectKey={projectKey}
                source={selection.source}
                path={selection.path}
                title={selection.title}
                theme={theme}
                layout={layout}
                onViewFile={
                  selection.path
                    ? () => setSelection({ kind: "file", path: selection.path!, ref: null, back: selection })
                    : undefined
                }
                onClose={() => setSelection(null)}
              />
            ) : selection.kind === "commit" ? (
              <CommitDetailPanel
                projectKey={projectKey}
                hash={selection.hash}
                theme={theme}
                layout={layout}
                onClose={() => setSelection(null)}
                onOpenFullDiff={(hash) => setSelection({ kind: "commit-diff", hash, path: null })}
                onOpenFile={(hash, change) => setSelection({ kind: "commit-diff", hash, path: change.path })}
              />
            ) : selection.kind === "commit-diff" ? (
              <CommitDiffPanel
                projectKey={projectKey}
                hash={selection.hash}
                path={selection.path}
                theme={theme}
                layout={layout}
                onViewFile={
                  selection.path
                    ? () => setSelection({ kind: "file", path: selection.path!, ref: selection.hash, back: selection })
                    : undefined
                }
                onClose={() => setSelection(null)}
                onBack={() => setSelection({ kind: "commit", hash: selection.hash })}
              />
            ) : selection.kind === "branch-diff" ? (
              <BranchDiffPanel
                projectKey={projectKey}
                base={selection.base}
                path={selection.path}
                theme={theme}
                layout={layout}
                onViewFile={
                  selection.path
                    ? () => setSelection({ kind: "file", path: selection.path!, ref: "HEAD", back: selection })
                    : undefined
                }
                onClose={() => setSelection(null)}
              />
            ) : (
              <GitFilePanel
                projectKey={projectKey}
                path={selection.path}
                refName={selection.ref}
                theme={theme}
                layout={layout}
                onBack={() => setSelection(selection.back)}
                onClose={() => setSelection(null)}
              />
            )
          ) : (
            <ScrollView contentContainerStyle={{ padding }}>
              <InfoCard
                title="Git 状态"
                theme={theme}
                lines={[
                  "· 左侧选择 Git 项目查看分支、暂存、更改与未跟踪文件",
                  "· 点击左侧「选择基线」可与任意分支对比，查看该分支相对基线的变更文件和完整 diff",
                  "· 点击变更文件或分组标题查看未提交 / 分支 diff（暂存区 / 工作区 / 未跟踪）",
                  "· diff 面板右上角「查看完整文件」可查看工作区或对应提交/分支版本的完整文件（带行号）",
                  "· 点击最近提交查看提交信息与文件列表，再点击文件或「查看完整 diff」",
                  "· 只读查看，不会执行提交、暂存或修改文件",
                ]}
              />
            </ScrollView>
          )}
        </View>
      </View>
      <Modal open={basePickerOpen} onOpenChange={(open) => { if (!open) setBasePickerOpen(false); }} title="选择分支对比基线">
        <Modal.Content>
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
              {"当前分支：" + (currentBranch || "HEAD") + "。选择后显示该基线到当前 HEAD 的更改（merge-base..HEAD）。"}
            </Text>
            <FlatList<string>
              data={branchOptions}
              keyExtractor={(name) => name}
              style={{ maxHeight: 300 }}
              ListEmptyComponent={
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>暂无其他分支可对比</Text>
              }
              renderItem={({ item }) => (
                <BranchOption
                  name={item}
                  active={item === baseBranch}
                  theme={theme}
                  onSelect={(name) => {
                    setBaseBranch(name);
                    setBasePickerOpen(false);
                    setSelection(null);
                    toast.show("基线分支：" + name, { durationMs: 1500 });
                  }}
                />
              )}
            />
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
