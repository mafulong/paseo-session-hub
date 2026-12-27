import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { FavoritePill } from "./client/favorite-pill";
import { ForkPill } from "./client/fork-pill";
import { useHubSync } from "./client/favorites";
import { HubScreen } from "./client/hub-screen";
import { TemplatePill } from "./client/template-pill";
import { TemplatesScreen } from "./client/templates-screen";

function HubSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  useHubSync();
  return (
    <SidebarRow
      icon="Bookmark"
      label="收藏与搜索"
      active={currentScreen?.screenId === "hub"}
      onPress={() => openScreen({ screenId: "hub" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const stopScreen = client.addScreen({ id: "hub", title: "会话收藏与搜索", Component: HubScreen });
  const stopHeader = client.addSidebarHeaderItem({ id: "hub", title: "收藏与搜索", Component: HubSidebarItem });
  const stopPill = client.addComposerPillItem({ id: "favorite", title: "会话收藏", Component: FavoritePill });
  const stopForkPill = client.addComposerPillItem({ id: "fork", title: "Fork 会话", Component: ForkPill });
  const stopTemplatesScreen = client.addScreen({ id: "templates", title: "常见文案", Component: TemplatesScreen });
  const stopTemplatePill = client.addComposerPillItem({ id: "templates", title: "常见文案", Component: TemplatePill });
  const stopTemplatesAction = client.addAction({
    id: "open.templates",
    title: "打开常见文案管理",
    icon: "FileText",
    context: "global",
    run: ({ openScreen }) => openScreen({ screenId: "templates" }),
  });
  const stopTemplatesCommand = client.addCommandCenterItem({
    id: "open-templates",
    action: "open.templates",
    keywords: ["常见文案", "提示词", "prompt", "template", "templates", "文案"],
  });
  const stopAction = client.addAction({
    id: "open.hub",
    title: "打开会话收藏与搜索",
    icon: "Bookmark",
    context: "global",
    run: ({ openScreen }) => openScreen({ screenId: "hub" }),
  });
  const stopKeybinding = client.addKeybinding({ action: "open.hub", combo: "Mod+Alt+F" });
  const stopCommand = client.addCommandCenterItem({
    id: "open-hub",
    action: "open.hub",
    keywords: ["收藏", "搜索", "会话", "备注", "favorite", "search", "bookmark", "sessions"],
  });
  return () => {
    stopCommand();
    stopKeybinding();
    stopAction();
    stopTemplatesCommand();
    stopTemplatesAction();
    stopTemplatePill();
    stopTemplatesScreen();
    stopForkPill();
    stopPill();
    stopHeader();
    stopScreen();
  };
}
