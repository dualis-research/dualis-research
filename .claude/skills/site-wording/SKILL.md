---
name: site-wording
description: Change the words on the Dualis Research website (dualisresearch.com) for Thierry - page titles, lines, cards, his bio, FAQ, plans, footer, legal. Load whenever Thierry asks to edit, rewrite, shorten or fix any text on the site.
---

# Editing the website's words

Thierry owns the site's wording since 2026-11-09. You change TEXT only: the words inside quotes or between tags. Layout, colours, images, new sections or removed blocks are Kevin's job: tell Thierry to ask Kevin.

## Where each text lives (all under `site/src/`)
| Page | File | What |
|---|---|---|
| Home | `app/page.tsx` | title, line under it, link |
| Investment Process (was Company) | `app/investment-process/page.tsx` | hero title + line, statement, `PILLARS` (3 columns), `LOOK_FOR` (4 carousel cards), `CORE_SETUP` (Inflections) + `SETUPS` (3 smaller cards), the three lines beside the figures, the quote, closing band |
| Research | `app/research/page.tsx` | page line, section titles, closing band |
| Research, four kinds of research | `lib/model.ts` `CATEGORIES` | title and text of Deep Dives, Primers, Updates, Other (also the portal's tabs) |
| Research, line under a report | `lib/summaries.ts` `SUMMARIES` | his line for one report, keyed by the slug of its Substack URL; without one the site shows the subtitle (140 characters or less) or Claude's short summary |
| Research, FAQ | `components/blocks.tsx` `FAQ` | questions and answers |
| Team | `app/team/page.tsx` | his name, role, bio paragraphs, the line under his card |
| Contact | `app/contact/page.tsx` | `TOPICS`, lines, link labels |
| Line under the band of Team, Contact, Subscribe | `lib/winnable.ts` `WINNABLE` | one short line per page (none on Home, Research, Company) |
| Plans and prices | `lib/model.ts` `PLANS`, `app/subscribe/page.tsx` | |
| Track record figures | `lib/model.ts` `TRACK_RECORD`, `BEST_CALLS` | only figures he published |
| Footer | `components/chrome.tsx` | brand line, link labels |
| Legal | `lib/legal.ts`, `app/disclaimer/page.tsx` | Terms, Privacy, Disclaimer |

Not found in this table: search the words he quotes (`grep -rn "<his words>" site/src`).

## Rules (a test fails the change otherwise)
- English. Short sentences. No em dash or en dash.
- His name (Thierry, Matin) appears on Team and the legal pages only; everywhere else the site speaks as « we » / Dualis Research.
- Never: Duality, fund manager, « own capital », where he lives, the number of names he holds, « X, never Y » sentences, « coming soon ».
- Change only what he asks.

## Publish each approved change at once
A change Thierry approved goes to GitHub main as a pull request at once. Never leave it in the chat or in a local file:
if it is not on GitHub main, it does not exist.

**Claude Code (Thierry in the Code tab of Claude Desktop, Kevin in Conductor), on `dualis-research/dualis-research`:** show him each line before -> after, then branch from `main`, edit, `cd site && pnpm test && pnpm typecheck`, open a PR to
`main` with each line before -> after, merge once green; the site redeploys by itself (https://dualisresearch.com,
preview login: user `dualis`, the password Kevin gave him). A plain Claude Desktop chat cannot publish: tell him to ask in the Code tab.
