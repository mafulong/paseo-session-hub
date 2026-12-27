import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { FavoritePill } from "./client/favorite-pill";
import { useHubSync } from "./client/favorites";
import { HubScreen } from "./client/hub-screen";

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
    stopPill();
    stopHeader();
    stopScreen();
  };
}
