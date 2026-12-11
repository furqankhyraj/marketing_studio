# Contributing to Social MCP Studio

Thanks for helping. This guide covers how to run the project, how changes are checked, and what a good change looks like.

## Run it locally

You need Node.js 24 or newer.

```bash
npm run setup   # installs every package
npm start       # API on :4300, dashboard on :5173
```

Open http://localhost:5173. Add `?mock=1` to the URL to use sample data without the API (`?mock=0` turns it off).

## Project layout

| Folder | What it is |
|---|---|
| `server/` | API, agents, publishing and the database (Express, SQLite) |
| `web/` | The dashboard (React, Vite, Tailwind) |
| `shared/` | Types used by both |
| `mcp/` | The MCP server that lets Claude drive Studio |
| `renderer/`, `hyperframes/`, `voice/` | Video rendering and voice |

## Before you push

Run the checks for each package you changed. CI runs the same ones on every push and pull request.

```bash
cd server && npm run typecheck && npm test
cd web && npm run typecheck && npm test
```

## Guidelines

- **Settings over code.** Anything an owner may want to change (wording, offers, limits, schedules) belongs in Settings, with today's value as the default. See `server/src/core/limits.ts` and `server/src/company/catalog.ts`.
- **Lists page on the server.** New list endpoints take `page` and `pageSize` and return `{ items, total, page, pageSize, pages }` (`server/src/core/paging.ts`). In the dashboard, use `useListParams` and `<Pagination>` so filters live in the URL.
- **Navigation.** Every page is one entry in `NAV` (`web/src/components/Layout.tsx`). The breadcrumb and the Ctrl/Cmd+K search come from it.
- **Nothing posts or sends without approval.** Keep that true in any change.
- **Tests.** Add or update a test with each behaviour change. Never skip a test to make CI pass.
- **Small commits** with a message that says what changed and why.

## Reporting a bug

Open an issue with what you did, what you expected, and any red error text from the terminal.
