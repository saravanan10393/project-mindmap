# Mindmap

Project management where the mind map is the project. Break work into branches and tasks; every branch shows how far along it is, worked out from the tasks inside it. Zoom into any branch and all seven views, and the progress header, re-centre on it.

## Views

| View | What it answers |
| --- | --- |
| Map | What is the shape of the work? Edit here: keyboard-first, drag to re-parent. |
| Outline | The same tree as a table, with status, progress, effort and due dates. |
| Board | Which tasks are to do, in progress, blocked, done? Drag between columns. |
| Sunburst | Where is the effort, level by level, and how much of each part is done? |
| Treemap | Which tasks are biggest, and what state are they in? |
| Timeline | When does it all happen? Branch bars span the dates inside them. |
| Trends | Burn-up chart, projected finish at the recent pace, overdue and blocked items. |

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

Local development runs the real Worker and a local D1 database through the Cloudflare Vite plugin. No access key is needed on localhost.

## Deploy to Cloudflare

One-time setup:

```bash
npx wrangler login
npx wrangler d1 create project-mindmap      # only for a new account: put the database_id it prints into wrangler.jsonc
npm run db:migrate                          # apply migrations to the remote database
npx wrangler secret put AUTH_TOKEN          # the access key you will type to unlock the app
```

Then, for every release:

```bash
npm run deploy
```

Until `AUTH_TOKEN` is set, a deployed API refuses every request, so the app is never open to the internet by accident. Choose a long random value (for example `openssl rand -base64 32`). For single sign-on instead of a shared key, put the Worker behind Cloudflare Access.

## How saving works

- Edits apply instantly and are saved about a second later. The status in the top bar always says whether what you see is stored.
- Each save carries the version it started from. If another tab or device saved in between, nothing is overwritten: you are asked which version to keep.
- If the server cannot be reached, edits are kept in the browser and sent when the connection returns, including after a reload.
- Export downloads a project as JSON; Import on the home screen reads it back as a new project.

## Layout

```
shared/     document model, rollups, validation (used by client and Worker) + tests
worker/     Cloudflare Worker API (Hono) over D1
migrations/ D1 schema
src/lib/    sync engine, store, routing, trend maths
src/views/  the seven views
```

Limits: 5,000 items and 1.5 MB per project.
