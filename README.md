# Uplink

An Obsidian plugin that puts a **refresh button** on headings you mark. Depending on the marker, the button

- resets every checkbox in the section (recurring checklists in daily or weekly notes), or
- pulls your **Azure DevOps tickets** or your **GitHub pull requests** into the section as a task list, and keeps that list up to date.

> Status: in development (v0.1.0). Not on Community Plugins; install with [BRAT](https://github.com/TfTHacker/obsidian42-brat) from this repository. Needs Obsidian 1.11.4 or newer.

## Markers

Add an invisible comment marker to a heading line:

| Marker | Button |
|--------|--------|
| `%%reset%%` | Unticks every checkbox in the section, subsections included. The token is configurable. |
| `%%tickets%%` | Fills the section with your tickets from Azure DevOps. |
| `%%prs%%` | Fills the section with your pull requests from GitHub. |
| `%%sync%%` | Refreshes every `%%tickets%%` and `%%prs%%` list inside the section, for example on the heading above both. |

A marker is hidden in reading mode, and in Live Preview until the cursor enters the line, like the `#` of the heading. The button sits at the right end of the heading.

For `%%reset%%` you can also right-click a heading (or use the command) to add or remove the marker.

## Tickets and pull requests

```markdown
#### Tickets %%tickets%%
- [ ] #planned [US 104](https://dev.azure.com/acme/Shop/_workitems/edit/104) · Checkout - Save cart between visits
- [ ] #implementation [Bug 101](https://dev.azure.com/acme/Shop/_workitems/edit/101) · Cart - Total ignores discount · 9d
	- [ ] ask about rounding
- [x] #review [US 98](https://dev.azure.com/acme/Shop/_workitems/edit/98) · Search - Filter by brand

#### PR’s %%prs%%
- [ ] #test [PR 38](https://github.com/acme/shop/pull/38) · feat(cart): save cart between visits ❌
- [ ] #review [PR 32](https://github.com/acme/shop/pull/32) · fix(search): brand filter · octocat ✅
- [ ] #waiting [PR 29](https://github.com/acme/shop/pull/29) · fix(cart): discount in total ⏳ · 8d
- [x] #merged [PR 15](https://github.com/acme/shop/pull/15) · chore: update dependencies
```

**Tickets** are the work items assigned to you, of the configured types, that sit between the first and the last configured board column in the team's current iteration (optionally also the previous and the next one). The tag is the ticket's real **board column**, not its state. When a ticket moves past the last column, its line is ticked and shows the new column.

**Pull requests** come from the configured repositories:

| Tag | Meaning |
|-----|---------|
| `#test` | Your draft. |
| `#review` | Someone else's ready pull request that asks for your review, directly or through a team. Shows the author. |
| `#waiting` | Your ready pull request, waiting for others. |
| `#reviewed` | Ticked. Still open, no longer asks for your review. |
| `#merged`, `#closed` | Ticked. |

Open pull requests show the state of their checks (✅ ❌ ⏳). An open line that was not updated for more than seven days shows its age (`· 9d`); the number of days is a setting.

Lines are sorted the way the work moves: tickets by board column, pull requests in the order of the table above.

### What the plugin changes, and what it leaves alone

- The line of a ticket or pull request belongs to the plugin, checkbox included: it is rewritten on every refresh. A line counts as such when its first link points to a work item of the configured organisation, or to a pull request of a configured repository. A line with any other link is yours.
- Everything indented under such a line is yours and stays exactly as it is. It moves with its line.
- Your own lines in the section stay, below the synced ones.
- The list ends at the first sub-heading or horizontal rule (`---`) inside the section. Everything from there on is left untouched.
- No line with content is ever deleted. Only empty list items (a `- [ ] ` placeholder from a template) and blank lines between list items are removed. A finished item is ticked and stays in this note; next period's note starts without it.
- When nothing changed, the note is not written.

### Refreshing

- The button on a `%%tickets%%` or `%%prs%%` heading refreshes that list.
- The button on a `%%sync%%` heading refreshes all lists in its section at once.
- The command **Sync tickets and pull requests in this note** refreshes every list of the note.
- The current note refreshes on its own when you open it, at most every 30 minutes. "Current" means: the note's name is today's date in the *note name format* setting. When that refresh fails (offline, for example) it stays silent and tries again the next time you open the note.

### A new week

When an item appears in a note for the first time, the plugin looks at the previous note (the latest earlier one in the same folder, by the note name format) and takes over the item's **unticked checkbox sub-items**, with what is nested under them. Ticked sub-items and plain bullets stay behind.

## Setup

1. Fill the settings: Azure DevOps organisation URL, project, team, board; GitHub repositories as `owner/name`. A repository that does not exist, or that the token cannot read, is named in a notice instead of showing an empty list.
2. Create two read-only tokens and paste them in the settings:
   - **Azure DevOps:** a personal access token with the scope *Work Items (Read)*.
   - **GitHub:** a personal access token that can read the pull requests of the repositories — a classic token with the `repo` scope, or a fine-grained token with read access to *Pull requests* and *Commit statuses*. If the organisation uses single sign-on, authorise the token for it. A token that cannot read the checks still works; the lines then have no ✅ ❌ ⏳.
3. Set the *note name format* to the format of your periodic notes (for weekly notes for example `[W]ww - gggg`). Without it there is no automatic refresh and no take-over from the previous note; button and command work either way.
4. Put the markers into your note or template:

```markdown
# Development %%sync%%
#### Tickets %%tickets%%

#### PR’s %%prs%%
```

### Tokens

The tokens are kept in Obsidian's secret storage on the device. They are **not** written into the vault or into the plugin's `data.json` (that file only holds the names of the secrets), so they are not synced: paste them once on every device that should refresh. A device without tokens shows the lists as they are and does not refresh them.

The plugin only reads from Azure DevOps and GitHub. It sends requests to your Azure DevOps organisation URL and to `api.github.com`, nowhere else.

## Commands

Assignable to a hotkey in Settings → Hotkeys (no default is shipped):

- **Reset section under cursor**
- **Toggle reset marker on heading under cursor**
- **Sync tickets and pull requests in this note**

## Development

```bash
npm install      # install deps
npm run dev      # esbuild watch
npm run build    # type-check + production bundle
npm test         # run unit tests (vitest)
```

## License

MIT
