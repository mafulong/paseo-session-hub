Session Hub adds bookmarks, notes, and full-text search to Paseo.

Open it from the bookmark row at the top of the sidebar, from the Command Center (default shortcut Mod+Alt+F), or from the bookmark icon in the sidebar. With no search text the screen lists bookmarked sessions and their notes. Typing searches session titles, notes, and the text of user and assistant messages. Matching is case-insensitive, terms separated by spaces must all match, and Chinese text works without spaces. Each result shows up to three matching messages with highlighted snippets, and clicking a result opens that session.

Search results are filtered by time and project. The time filter offers 1, 3, 7, and 30 days, plus all time, and defaults to the last 3 days. The project filter shows every project that has indexed sessions and supports selecting one or several projects; selecting none means all projects. Sessions are filtered by their latest message time, not by agent metadata updates.

Every open agent tab shows a star pill above the message composer. Pressing it once bookmarks the session; pressing the bookmark pill again opens a small panel to edit the note or remove the bookmark. Notes are also searchable.

The daemon-side part keeps its own index. It reads session metadata and timelines through the Paseo SDK, stores a rebuildable index and the bookmarks with their notes under the daemon home in plugin-data/session-hub, and updates them incrementally when sessions change. Indexing starts when a Paseo client with the plugin enabled is open: new turns and sessions are picked up by a short heartbeat, and older conversations are backfilled once. Nothing is sent off the machine and no network service is contacted.

Setup: none beyond enabling the plugin on the daemon and allowing it in the client. It needs Paseo 0.22.4 or later on the daemon and in the client app.

Capabilities and limits:

- Indexed: session titles, project and provider metadata, archived state, and the text of user and assistant messages.
- Not indexed: reasoning, tool call arguments and outputs, subagent sessions, and the content of non-text attachments.
- Storage: index.json (a rebuildable cache) and favorites.json (bookmarks and notes) in plugin-data/session-hub under the daemon home. Both stay on the daemon host.
- Project and time filters apply to search results; the bookmarks list always shows every bookmarked session.
- Background agents are included in search results.
- If no Paseo client is open, indexing pauses; new messages are added on the next heartbeat after a client connects.
