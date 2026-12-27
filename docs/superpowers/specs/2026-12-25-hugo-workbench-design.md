# Hugo Workbench: design

**Intent.** Replace a patchwork of Dataview, Buttons, QuickAdd and Templater with one dependable Hugo tool in Obsidian, later shareable. (The "why" is our reading; the user approved the design without correcting it.)

## Approaches
1. **New plugin borrowing Front Matter's ideas and logic (picked).** Small and native. Costs a rewrite of the screens.
2. Port Front Matter. About 55k lines, nearly half React screens wired to VS Code messaging; duplicates what Obsidian has.
3. Extend the current Dataview/QuickAdd setup. Cheapest, but stays fragile and cannot be shared.

## Version 1
- **Home page:** every page; filter by folder, language, draft state, tag, date, text and missing language. Missing translations are flagged; one click creates the counterpart (same front matter, `draft: true`, empty body) and opens it.
- **Post sidebar:** draft toggle, slug, live URL, translation links, checks for title, description and required fields.
- **New post:** folder, language, title. Runs `hugo new content`, so the site's archetypes apply.
- **Preview:** start/stop the Hugo server, current post beside the editor, build errors shown plainly.

## Rules
- URLs and settings come from Hugo (`hugo config`, `hugo list all`), never guessed.
- No bulk edits without showing changes first. v1 has no bulk edits.
- A front matter edit changes only the target value. Comments, order, quoting and line endings survive. This rules out Obsidian's `processFrontMatter`, which rewrites the block.
- Never overwrite an existing file. Without Hugo, the home page still works, minus URLs, and says why.

## Constraints
Desktop only. TypeScript, Obsidian DOM API, no UI framework. MIT with Front Matter's notice kept.

## Our calls
- JSON front matter is read-only.
- Translations by filename suffix (`x.zh.md`) and by per-language content dir. Unsuffixed files belong to the default language, as in Hugo.
- Limits from Front Matter: title 60, description 160. CJK characters count as 2, as they take double width in search results.
- Required fields default to title and date. Description is a warning.

## Added after v1
- **Main sections.** The list opens on Hugo's `mainSections`, and only expects translations there (`translatedFolders`). Diaries and the like stay one filter away. The folder list stops at two levels.
- **Publishing.** Shows all changes, test-builds, commits only what is ticked, merges new remote commits, pushes. Drafts and non-content files start unticked: a pushed draft is readable in a public repository. A conflicting merge is undone; the commit stays. No force push, no branch or remote setup.

- **Any vault layout.** The site can be the vault, around it or inside it. Pages use vault paths everywhere; Hugo and Git get site paths, translated at the edges.

- **Collections.** `_index` files are the pages of folders, not posts; an `index` file makes its folder one post. The list uses Hugo's titles and weights. A missing page is pointed out only beside folders that have one, or in the main sections, so folders per month stay quiet.
- **Moving.** Every translation moves or none does. Redirects are written after the move from the addresses Hugo reports, as relative aliases: the meaning of `/x` changed in Hugo 0.155. Existing relative aliases are adjusted, and any that name the new address are dropped, or the page would redirect to itself.
- **Home and post types.** Replaces a homepage note and QuickAdd for a Hugo site, not in general: no macros, no scripts. A type is one path pattern, an archetype and a language. A type without a title opens today's page in whatever language it exists, so a second diary is never started.
- **A folder for a post.** Uses the same steps as moving. Refused if the folder already holds other pages, because they would stop being pages.

- **Obsidian syntax.** Reported, not blocked, because themes and scripts can handle more than we can see. Notes are the site's source, so nothing is converted without being shown first, and never while publishing. Images are copied, not moved: other notes may use them. A link becomes `[b](b.md)` where Hugo resolves it, because that also works in Obsidian, and `relref` elsewhere.
- **Scheduled and expired.** Taken from `hugo list all`, which knows the site's timezone and date settings; the front matter fills in until it answers.
- **Hugo path.** Stored per computer. The old shared value is taken over only where it works, and stays in the file for other computers.

- **Settings.** The first page answers "does it work?" and holds what people come back for. A setting has to be a real choice: what the plugin can find out or decide itself has no field. Site folder and Hugo path appear when they are needed, and a check is turned off at its warning. Rare settings live in `data.json`, and are listed with a reset button once they differ from the default, so nothing changed is hidden. What depends on a switch is hidden while it is off. A value that cannot be used is never saved, and the field says why. Obsidian 1.13 and later draw the pages; older versions get the same ones from us.
- **One page.** The home page and the list of posts (the dashboard, until 0.4) were two pages that showed the same posts. Now the list has the buttons above it and the activity chart in the left column, and its status tabs replace the lists of drafts and scheduled posts. The upper part scrolls away; the filters stay. The chart is a calendar of one month, colored by the number of posts: a year of squares pushed the list down and said little more. When there is no room for the column it is a strip of weeks above the list, as wide as fits, with half a year at most. The offer to translate a post shows on the row in use, and on all of them while the list is about missing translations. With the details open, the site's own Preview and Publish are icons, since the post's look the same.
- **Categories, series, tags.** In a column of their own: always in sight and combined with one click each, which a menu cannot do. Which ones there are comes from the site's `taxonomies`. They are those of the collection, so they stay in place while filtering, and the ones that lead nowhere are faded. Without room, or when the column is hidden, they are with the other filters, whose button counts them.
- **Collections.** A picker above the list, not a tree: the file explorer next to it already is one. The picker adds what the explorer does not know, which is titles, Hugo's order and the number of posts. What people do to a folder is in the explorer's own menu. Dragging was tried and left out, because it repeats the explorer too.
- **Details on the home page.** The same panel as in the sidebar, for the post that is selected in the list. A click on the title still opens the post, because that is what most clicks are for.
- **Moving a collection.** One rename per content folder, then the same steps as moving a post, for every page in it. Drafts get no redirect. Merging into an existing folder is refused. Hugo's settings are not edited: a section name can be in menus, permalinks, layouts and archetypes, so the window says what does not follow.
- **Filters.** Status is always in view, with counts, because it is the question asked most. The others are behind one button that shows how many are on, and open by themselves when one is.
- **Shortcodes.** Offered where people type, because that is faster than any panel; the sidebar is for finding one whose name is forgotten. Where they come from is asked with `hugo config mounts`, which knows about modules outside the site. Whether there is a closing tag follows from `.Inner` in the template, since Hugo stops the build when the two do not match. Formatting that Obsidian already has is left to Obsidian.
- **Post details.** What needs a look comes first; checks that passed take one line. The rest is one line each, with the name on the left as in Obsidian's properties, so that the shortcodes below stay in sight.

## Not yet
Media library, tag cleanup, preview of a single shortcode, installing or updating Hugo modules. **Never:** AI features, other site generators.
