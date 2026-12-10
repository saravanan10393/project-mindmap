# Mindmap

Project management where the mind map is the project. Break work into branches and tasks; every branch shows how far along it is, worked out from the tasks inside it. Zoom into any branch and all five views, and the progress header, re-centre on it.

## Views

| View | What it answers |
| --- | --- |
| Map | What is the shape of the work? Edit here: keyboard-first, drag to re-parent. |
| Outline | The same tree as a table, with status, progress, effort and due dates. |
| Board | Which tasks are to do, in progress, blocked, done? Drag between columns. |
| Timeline | When does it all happen? Branch bars span the dates inside them. |
| Trends | Burn-up chart, projected finish at the recent pace, overdue and blocked items. |

## Tags and filtering

Add tags to any item in the details panel (type and press Enter, or pick one already used in the project). Up to 10 per item; "Urgent" and "urgent" are the same tag.

The filter bar beside the view tabs narrows every view at once:

- **Search** (press `/`) matches words in a task's title or in a branch above it.
- **Assignee**, **Tags**, **Status** and **Due** each open a menu. Choices inside one menu are alternatives; the menus combine. "Ravi or Mira" + "backend" + "Overdue" shows overdue backend tasks belonging to either of them. Tags can be switched from any to all.
- **Mine** is a one-click filter for your own work.
- Each option shows how many tasks it would show given the other filters, and the bar says how many tasks match.
- A tag or an assignee on a branch covers every task inside it (an assignee only where the task has none of its own). Status and due date are judged per task. Branches stay visible as the path to a match.
- While a filter is on, the progress header and every figure describe only the matching work.
- The filter is part of the address, so a filtered view can be bookmarked or sent to a teammate.
- The item you are working on stays in view, dimmed, if an edit stops it matching; it leaves when you select something else. An item created under a filter takes the filter's tags and person.

## How progress is calculated

There is one rule, implemented once in `shared/model.ts` and used by the browser and the server:

> Progress of any item = completed effort ÷ total effort of the tasks beneath it.

- Only tasks (items with nothing inside them) carry a status and a progress percentage. Branches never store their own; they are always derived.
- A task's effort is its relative size (default 1). A branch's effort is the sum of its tasks.
- Status and progress cannot disagree: done is always 100%, to do is always 0%.
- A branch shows 100% only when every task in it is done, and 0% only when nothing has moved. Rounding never produces either.
- The server re-validates every save against the same rules and refuses anything inconsistent.

## Keyboard (Map and Outline)

Click a task's circle to step it through to do → in progress → done. `Tab` add inside · `Enter` add below · `F2` or double-click rename · `Space` done / fold · `1`–`4` to do, in progress, blocked, done · `⌘/Ctrl Enter` zoom into item · `Esc` up a level · `⌥ ↑/↓` reorder · `⌫` delete · `⌘/Ctrl Z` undo · `⇧⌘Z` redo

## Run it locally

```bash
npm install
npm run db:migrate:local   # creates the local D1 database
npm run dev                # http://localhost:5173
npm test                   # domain and trend tests
```

Local development runs the real Worker and a local D1 database through the Cloudflare Vite plugin.

## Sign-in

People sign in with Google, and only accounts managed by one Google Workspace domain are let in (`ALLOWED_DOMAIN` in `wrangler.jsonc`, currently `kissflow.com`). Each person sees the projects they created and the ones shared with them.

## Teams and assignees

- **Share** (top bar of a project) lists who has access. The owner adds teammates by email; they must be in the allowed domain and need not have signed in before.
- Members can open and edit the project. Only the owner can delete it or change who is on it; a member can leave.
- People appear with their Google name and photo once they have signed in at least once; until then, by initials.
- Any item can be given an assignee from the team. Assignees show as initials in the map, outline and board, and Trends has a per-person breakdown of the work.
- An open project checks every few seconds for saves by teammates and picks them up when you have nothing unsaved. If two people do change it at once, the second is asked which version to keep; edits are not merged.

The Worker runs the standard OAuth code flow itself: `/api/auth/login` sends the browser to Google, `/api/auth/callback` exchanges the code, checks the account's domain, and sets a signed, HTTP-only session cookie that lasts seven days. Nothing from Google is loaded into the page.

On localhost, with no Google credentials configured, you are signed in as a local developer so `npm run dev` needs no setup.

## Deploy to Cloudflare

One-time setup:

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), create an OAuth client of type **Web application** with this authorised redirect URI:
   `https://<your-worker-host>/api/auth/callback`
   Set the consent screen's user type to **Internal** so only your organisation can use it.
2. Store the credentials and a session-signing secret on the Worker:

```bash
npx wrangler login
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
npm run db:migrate                          # apply migrations to the remote database
```

Then, for every release:

```bash
npm run deploy
```

Until all three secrets are set, a deployed API refuses every request, so the app is never open to the internet by accident. Changing `SESSION_SECRET` signs everyone out.

For a new Cloudflare account, first run `npx wrangler d1 create project-mindmap` and put the `database_id` it prints into `wrangler.jsonc`.

## How saving works

- Edits apply instantly and are saved about a second later. The status in the top bar always says whether what you see is stored.
- Each save carries the version it started from. If another tab or device saved in between, nothing is overwritten: you are asked which version to keep.
- If the server cannot be reached, edits are kept in the browser and sent when the connection returns, including after a reload.
- Export downloads a project as JSON; Import on the home screen reads it back as a new project.

## Layout

```
shared/     document model, rollups, validation (used by client and Worker) + tests
worker/     Cloudflare Worker: Google sign-in and the project API (Hono) over D1
migrations/ D1 schema
src/lib/    sync engine, store, routing, trend maths
src/views/  the five views
```

Limits: 5,000 items and 1.5 MB per project.
