import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { FavoritePill } from "./client/favorite-pill";
import { FileBrowserScreen } from "./client/file-browser-screen";
import { ForkPill } from "./client/fork-pill";
import { GitScreen } from "./client/git-screen";
import { useHubSync } from "./client/favorites";
import { HubScreen } from "./client/hub-screen";
import { useImmediatePress } from "./client/press";
import { TemplatePill } from "./client/template-pill";
import { TemplatesScreen } from "./client/templates-screen";

function HubSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  useHubSync();
  const fire = useImmediatePress(() => openScreen({ screenId: "hub" }));
  return (
    <SidebarRow
      icon="Bookmark"
      label="会话搜索"
      active={currentScreen?.screenId === "hub"}
      onPress={fire}
    />
  );
}

function FilesSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const fire = useImmediatePress(() => openScreen({ screenId: "files" }));
  return (
    <SidebarRow
      icon="FolderTree"
      label="文件浏览器"
      active={currentScreen?.screenId === "files"}
      onPress={fire}
    />
  );
}

function GitSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const fire = useImmediatePress(() => openScreen({ screenId: "git" }));
  return (
    <SidebarRow
      icon="GitBranch"
      label="Git 状态"
      active={currentScreen?.screenId === "git"}
      onPress={fire}
    />
  );
}

function TemplatesSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const fire = useImmediatePress(() => openScreen({ screenId: "templates" }));
  return (
    <SidebarRow
      icon="FileText"
      label="快捷文案"
      active={currentScreen?.screenId === "templates"}
      onPress={fire}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const stopScreen = client.addScreen({ id: "hub", title: "会话搜索", Component: HubScreen });
  const stopHeader = client.addSidebarHeaderItem({ id: "hub", title: "会话搜索", Component: HubSidebarItem });
  const stopFilesScreen = client.addScreen({ id: "files", title: "文件浏览器", Component: FileBrowserScreen });
  const stopFilesHeader = client.addSidebarHeaderItem({ id: "files", title: "文件浏览器", Component: FilesSidebarItem });
  const stopGitScreen = client.addScreen({ id: "git", title: "Git 状态", Component: GitScreen });
  const stopGitHeader = client.addSidebarHeaderItem({ id: "git", title: "Git 状态", Component: GitSidebarItem });
  const stopTemplatesScreen = client.addScreen({ id: "templates", title: "快捷文案", Component: TemplatesScreen });
  const stopTemplatesHeader = client.addSidebarHeaderItem({ id: "templates", title: "快捷文案", Component: TemplatesSidebarItem });
  const stopPill = client.addComposerPillItem({ id: "favorite", title: "会话收藏", Component: FavoritePill });
  const stopForkPill = client.addComposerPillItem({ id: "fork", title: "Fork 会话", Component: ForkPill });
  const stopTemplatePill = client.addComposerPillItem({ id: "templates", title: "快捷文案", Component: TemplatePill });
  const stopTemplatesAction = client.addAction({
    id: "open.templates",
    title: "打开快捷文案",
    icon: "FileText",
    context: "global",
    run: ({ openScreen }) => openScreen({ screenId: "templates" }),
  });
  const stopTemplatesCommand = client.addCommandCenterItem({
    id: "open-templates",
    action: "open.templates",
    keywords: ["快捷文案", "常见文案", "提示词", "prompt", "template", "templates", "文案"],
  });
  const stopAction = client.addAction({
    id: "open.hub",
    title: "打开会话搜索",
    icon: "Bookmark",
    context: "global",
    run: ({ openScreen }) => openScreen({ screenId: "hub" }),
  });
  const stopKeybinding = client.addKeybinding({ action: "open.hub", combo: "Mod+Alt+F" });
  const stopCommand = client.addCommandCenterItem({
    id: "open-hub",
    action: "open.hub",
    keywords: ["会话搜索", "收藏", "搜索", "会话", "备注", "favorite", "search", "bookmark", "sessions"],
  });
  const stopFilesAction = client.addAction({
    id: "open.files",
    title: "打开文件浏览器",
    icon: "FolderTree",
    context: "global",
    run: ({ openScreen }) => openScreen({ screenId: "files" }),
  });
  const stopFilesCommand = client.addCommandCenterItem({
    id: "open-files",
    action: "open.files",
    keywords: ["文件浏览器", "文件", "目录", "files", "browser"],
  });
  const stopGitAction = client.addAction({
    id: "open.git",
    title: "打开 Git 状态",
    icon: "GitBranch",
    context: "global",
    run: ({ openScreen }) => openScreen({ screenId: "git" }),
  });
  const stopGitCommand = client.addCommandCenterItem({
    id: "open-git",
    action: "open.git",
    keywords: ["Git 状态", "git", "status", "diff", "commit", "提交", "变更"],
  });
  return () => {
    stopGitCommand();
    stopGitAction();
    stopFilesCommand();
    stopFilesAction();
    stopCommand();
    stopKeybinding();
    stopAction();
    stopTemplatesCommand();
    stopTemplatesAction();
    stopTemplatePill();
    stopForkPill();
    stopPill();
    stopTemplatesHeader();
    stopTemplatesScreen();
    stopGitHeader();
    stopGitScreen();
    stopFilesHeader();
    stopFilesScreen();
    stopHeader();
    stopScreen();
  };
}
