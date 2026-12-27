Session Hub adds session search with bookmarks and notes, prompt snippets, context forks, and a read-only file browser to Paseo.

Open the plugin from three rows at the top of the sidebar: Session search (会话搜索), File browser (文件浏览器), and Quick snippets (快捷文案). The Command Center also opens these screens, and Mod+Alt+F opens session search.

Session search searches session titles, notes, and the text of user and assistant messages. With no search text it lists sessions in descending order of their latest assistant reply, with a preview of that reply. Filters cover time (1, 3, 7, or 30 days, or all time; default last 3 days by latest message time), projects, working directories, and bookmarks only; a reset control restores defaults. Search results show up to three matching message snippets with highlights, and clicking opens the session. Every open agent tab also shows three pills above the composer: bookmark (with note editing and removal), Fork, and Quick snippets. Quick snippets insert saved prompt text into the composer without sending; they are managed from their own sidebar screen with add, edit, and delete, seeded with one starter snippet on first run. Fork creates a new session in the same workspace seeded with a chat_history text attachment built from indexed user and assistant messages (up to 60,000 characters), keeping provider, model, and thinking but not the source permission mode, and starts one short wait-for-instruction turn.

The file browser lists the user's registered Paseo projects, shows each project's directory tree with lazily expanded folders (hidden dotfiles are hidden by default with a toggle to show them), previews a file's text (up to 64 KB, binary detection), and searches file contents case-insensitively with optional multi-select project and file-suffix filters. Content search skips common generated or dependency directories (.git, node_modules, dist, build, Library and similar), binary files, and files over 1 MB, caps results at 80 files / 5000 scanned files / 4 seconds, and never writes files. All paths are confined to project roots.

The daemon-side part indexes session metadata and timelines through the Paseo SDK, stores the rebuildable index as one gzipped shard per session under plugin-data/session-hub/agents (rewriting only changed sessions), and keeps favorites.json (bookmarks and notes) and templates.json (prompt snippets) beside it. Indexing runs while a Paseo client with the plugin enabled is open. Nothing is sent off the machine.

Setup: none beyond enabling the plugin on the daemon and allowing it in the client. Requires Paseo 0.22.4 or later on daemon and client.

Capabilities and limits:
- Indexed: session titles, project, directory and provider metadata, archived state, and user and assistant message text. Not indexed: reasoning, tool calls, subagents, non-text attachments.
- Quick snippets only edit the composer draft; the plugin never sends them. Fork starts one model turn with the chat history attachment.
- File browser is read-only, previews at most 64 KB per file, searches only text files up to 1 MB, skips common ignored directories, and enforces result, scan, and time limits.
- Storage stays on the daemon host: per-session gzip index shards under agents/ plus favorites.json and templates.json in plugin-data/session-hub.
- If no Paseo client is open, indexing pauses; new messages are indexed on the next heartbeat after a client connects.
