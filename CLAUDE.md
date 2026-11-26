# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**Prism**: _One idea broken into many views._

A custom real-time whiteboard and wireframing tool. AI editors (Claude Code, Codex, …) drive it through the remote MCP endpoint at `<server>/mcp`. `docs/spec.md` is the original product spec: the tools (§1), core engine pieces (§2), element data model (§7) and dependency rules (§8). Code comments cite its sections. Where the code has moved on, the code is right.

## Commands

Run from the repo root (pnpm 12, Node ≥ 22.12):

```sh
pnpm install
pnpm dev                 # client (Vite :5173) + server (tsx watch :4000) in parallel
pnpm build               # topological: shared → client, server
pnpm typecheck           # every package
pnpm lint                # one ESLint flat config at the root (eslint.config.js)
pnpm format              # Prettier; format:check to verify

pnpm test                # Vitest: shared, client and server tests (see Tests)
pnpm test:e2e            # Playwright: the browser test in e2e/

pnpm --filter @prism/client <script>   # dev | build | preview | typecheck | test
pnpm --filter @prism/server <script>   # dev | build | start | typecheck | test | db:generate | db:validate | db:migrate | db:deploy | db:studio | seed:demo
pnpm --filter @prism/shared <script>   # build | typecheck | test

pnpm --filter @prism/client exec shadcn add <component>   # adds to apps/client/src/components/ui/
```

### Tests

- Vitest, one project per package (`vitest.config.ts` at the root lists them). Client tests sit next to the code (`src/**/*.test.ts`); shared and server tests are in each package's `test/`, which their builds leave out (`packages/shared/tsconfig.test.json` type-checks them).
- Client tests run in jsdom. `src/components/board/sync.test.ts` covers saving while changes arrive from elsewhere (drags, drawings and AI batches at the same time).
- Server tests under `apps/server/test/` need a Postgres database with the migrations applied: set `TEST_DATABASE_URL` (CI uses a Postgres service). Without it they're skipped. They start the app in-process (`src/app.ts`) and sign in real users.
- `e2e/` (Playwright) starts the server and the client itself and needs the same `TEST_DATABASE_URL`.
- CI (`.github/workflows/ci.yml`) runs install, `db:generate`, typecheck, lint, format:check, the tests, the browser test and the build.

## Architecture

pnpm workspaces: `apps/client` (React SPA, static build), `apps/server` (Express + Socket.IO, long-running Node process), `packages/shared` (Zod schemas and types used by both).

### AI editors (remote MCP endpoint)

- `apps/server/src/mcp/` serves MCP (Streamable HTTP, `@modelcontextprotocol/server` v2) at `/mcp`, mounted before `express.json()`. Setup for users is one line: `claude mcp add --transport http prism <server>/mcp` (or `codex mcp add prism --url …`), then the editor signs in through the browser.
- Sign-in is OAuth 2.1 from Better Auth's `jwt` + `mcp` + `cimd` plugins (`src/auth.ts`): discovery at `/.well-known/*` (routed to Better Auth), login on the web app's `/login` (the `oauthProviderClient` plugin continues the flow after sign-in) and consent on `/oauth/consent`. A `prism_…` personal access token in `Authorization: Bearer` also works (dashboard → Connect AI); only its SHA-256 is stored.
- Tools (`mcp/tools.ts`) call server functions directly (`ai-actions.ts`, `routes/elements.ts`, `routes/workspace.ts`) as the signed-in user. `get_design_guide` (`mcp/design-guide.ts`) is the design bar editors read before their first screen, and `create_screen` returns warnings from `mcp/screen-lint.ts` (wrapping, overflow, contrast, tiny text, too many sizes or accent colors; on a long marketing page also banned copy, overused fonts, formula headings and mock-heavy pages). So sites don't all come out as one page, the guide deals its landing type scales, grounds, hero forms and structures from lists, leaving out what the user's other sites already use (`mcp/site-context.ts` reads each site's headline size, ground and first viewport; `takenBy`), and `sameAsOtherSites` warns when a new site's first page opens like another of them. `create_screen` also takes `html` (HTML + Tailwind): the board tab renders it in a sandboxed iframe with the project theme and reads it back as elements (`apps/client/src/components/board/html-screen.ts`, Tailwind compiled in the browser); images come back as `pending:<n>` asset keys the server stores. For coding boards, `get_screen_code` returns each frame as a nested tree (containment, groups, inferred row/column/grid/overlay layout, sizes, `$tokens`, component instances; `packages/shared/src/code-tree.ts`), and `get_theme` takes `format` css, css-vars, json or dart (`packages/shared/src/theme-code.ts`); the `build_pages` prompt detects the app's framework and styling from them. ER diagrams: `create_er_diagram` takes tables and foreign key relations as JSON (the editor parses the schema itself), lays them out and sizes them (`packages/shared/src/er.ts`, `er-layout.ts`; `layout:er` in an open tab), and `get_schema_code` reads `table` elements and the relation arrows between them back as Prisma, Postgres SQL or Drizzle (`packages/shared/src/schema-code.ts`). Prompts `watch_edits`, `design_screen` and `build_pages` show up as slash commands (`/mcp__prism__watch_edits`).
- Project themes (`packages/shared/src/theme.ts`, `Project.theme`): shadcn/ui color variables (light and dark), radius and fonts. Boards without a project, or projects without a saved theme, use `DEFAULT_THEME`. Tools resolve `$tokens` to values and store the token names in the element's `tokens` prop; reads show `$token` only while the value still matches, so a hand edit falls back to the raw value. A saved theme is strict by default (plain UI colors, radius, fonts, text sizes and off-grid spacing are refused).
- Project components (`packages/shared/src/components.ts`, `Project.components`): layout trees with `{{prop}}` placeholders, variants and slots. `create_screen` expands `use` nodes before resolving tokens; elements an instance draws carry `component`.
- The OAuth tables' Prisma models were written by hand from `getAuthTables()` (Better Auth's CLI can't generate them: the plugin queries its tables at startup). Better Auth stores `json` fields as text and passes `null` for unset optional lists, so those lists are `Json?` columns and `src/db/auth-prisma.ts` maps `null` to a database NULL.
- Element writes from any source go through `applyOps` in `apps/server/src/routes/elements.ts`, which the save route follows with `broadcastOps` (`apps/server/src/realtime.ts`): one `element:ops` Socket.IO event per save, skipping the tab that saved (`x-prism-socket` header). `applyOps` locks the board's row first, so saves to one board run one after another. The browser applies a batch as one undo step (`remote` action in `board-model.ts`).
- Saving in the browser (`components/board/board-sync.ts`): changes saved elsewhere wait while a drag or drawing runs (`RemoteHold`, `remote-ops.ts`), since a gesture redraws the board from where it started; an AI batch revealed step by step is recorded as saved one step at a time; a save deletes only ids the user removed (`BoardState.removed`); ops the server refuses as stale stay unsaved, the tab catches up and saves again.
- Sharing (`board_member`, `project_member`, `share_invite`, `shareToken` on board and project): every access check goes through `apps/server/src/routes/board-access.ts` (`boardFor`/`projectFor` with `"view"` or `"edit"`, `accessibleBoardWhere`). Owner does everything; editors change content; viewers read only; only the owner shares, moves or deletes. A board in a project always belongs to the project's owner, even when an editor creates it. Share routes, invite links and the public `/api/share/:token` endpoints are in `routes/share.ts`; signed-out sockets join boards only through `share:join`, and `revokeBoardTabs` kicks tabs that lost access. Client: `components/share/` (Share dialog), `components/board/board-viewer.tsx` (read-only board for viewers and `/s/$token`), `/invite/$token`.
- Names and presence: elements have an optional `name` prop (frames, sections, cards; `packages/shared/src/names.ts` works one out from role, group name and heading text, and the create tools store it; reads fill in missing ones). The board shows it as a label above a selected or hovered element (`element-labels.tsx`, double-click to rename). Cursors and AI-editor activity are Socket.IO presence events relayed in `apps/server/src/realtime.ts` (`cursor:move`, `presence:*`, `announceAiEdit`; `editorContext` carries the MCP client's or token's name into `save()` in `mcp/tools.ts`) and drawn by `presence-layer.tsx`. Alignment guides and snapping live in `snapping.ts` (used by `gestures.ts`), Align / Distribute in `align.ts`.
- "Ask AI" requests (`edit_request` table): the browser creates them (`routes/ai.ts`); the `wait_for_edits` tool waits for and claims them and `complete_edit` finishes them (`ai-actions.ts`).
- Security guards to keep when changing these paths: per-user limits in `apps/server/src/rate-limit.ts` (`LIMITS`; uploads, saves, invites, MCP calls, image downloads) and `BOARD_ELEMENTS_MAX` in `applyOps`; OAuth MCP tokens are refused once the grant is gone (`mcp/grants.ts`); personal access tokens can expire (`expiresAt`); server-side URL fetches go through `downloadImage` (`image-import.ts`), whose `safeLookup` checks the address at connect time (DNS rebinding); board text reaches AI editors with `CONTENT_NOTE` (untrusted content); public-link sockets sit in `guests:<boardId>` and get no names or Ask AI prompts; sockets are origin-checked and dropped when their session ends (`sweepEndedSessions`); the demo account (the "guest" account every visitor shares through the web app's guest buttons, `apps/client/src/lib/guest.ts`) can't share, create tokens or change its sign-in (`demo.ts`), and its editor grants expire after a day.

### How `@prism/shared` resolves (spans several files)

`packages/shared/package.json` exports a custom **`source`** condition that points at `src/index.ts`, with `dist/` as the fallback. The source condition is used by:

- `tsconfig.base.json` → `customConditions: ["source"]` (editor and `typecheck`)
- `apps/client/vite.config.ts` → `resolve.conditions`
- the server `dev` script → `tsx --conditions=source`

`apps/server/tsconfig.build.json` sets `customConditions: []`, so the production server compiles against and runs from `packages/shared/dist`. That's why `pnpm build` builds shared first. Shared code must therefore compile with plain `tsc` (NodeNext, `.js` import extensions).

### Database (Prisma 7 + Neon)

- The CLI config is **`apps/server/prisma7.config.ts`**, not `prisma.config.ts`: Prisma 7.10 loads `prisma7.config.*` first. The CLI uses **`DIRECT_URL`** (non-pooled; migrations need it).
- At runtime the app must use the **pooled `DATABASE_URL`** through `@prisma/adapter-pg` (`new PrismaClient({ adapter: new PrismaPg({ connectionString }) })`).
- The client is generated by the `prisma-client` generator (ESM, `.js` import extensions) into `apps/server/src/db/generated/`. That folder is gitignored and rebuilt by `db:generate`/`build`. Import from `src/db/generated/client.js` (`./db/generated/client.js` from `src/`), not from `@prisma/client`; the app's one client is `prisma` in `src/db/client.ts`.

### Client

- **TanStack Router**, file-based. `@tanstack/router-plugin` generates `src/routeTree.gen.ts` (generated, so don't edit it; ESLint and Prettier ignore it) from `src/routes/`. In `vite.config.ts` the plugin **must stay before `react()`**. The dev server errors if `src/routes/` doesn't exist.
- **shadcn/ui**: `components.json` uses style `base-nova`, CSS variables, Lucide icons, theme CSS in `src/index.css`. The `@/*` alias points to `src/*` and is defined in `tsconfig.json`, `tsconfig.app.json` and `vite.config.ts`.
- ESLint lets route files export `Route` and exempts `src/components/ui/` from `react-refresh/only-export-components`.
- Server state goes through TanStack Query, real-time through `socket.io-client`, auth through `better-auth/react` (`createAuthClient({ baseURL: VITE_SERVER_URL })`).

### Server and env

- Better Auth is served by the Express server under `/api/auth`. OAuth callbacks are `<BETTER_AUTH_URL>/api/auth/callback/{google,github}`.
- Images go to S3-compatible object storage through `@aws-sdk/client-s3`, configured only by the provider-neutral `S3_*` env vars (endpoint, region, force-path-style, keys, bucket). Never hard-code a provider.
  - The default provider is **Neon Object Storage** (beta, AWS `us-east-2` projects only). It needs `forcePathStyle: true`. The endpoint and credentials are **per database branch** (credentials also work on descendant branches), so a Neon branch has its own files, separate from production's.
  - Cloudflare R2 works by changing env values only (`S3_REGION=auto`, `S3_FORCE_PATH_STYLE=false`).
- The server loads `apps/server/.env` via `node/tsx --env-file-if-exists=.env`. The Prisma CLI loads it via `dotenv`.
- Client env vars must start with `VITE_`. They get baked into the static build, so never put secrets there.
- Only `.env.example` files are committed.

## Rules (from docs/spec.md §8)

- **No drawing libraries** (Excalidraw, tldraw, Konva, Fabric.js). Everything is React + plain SVG + browser APIs.
- Also excluded: `zustand` (use `useReducer` + context), `nanoid` (use `crypto.randomUUID()`), `perfect-freehand`, `roughjs`, `emoji-picker-react` and chart libraries. Each has a hand-written replacement described in docs/spec.md.
- Sync: a save is one batch of create/update/delete ops, each carrying the element's next `version`; the server sends the applied ones to the board's other tabs as one `element:ops` event. The higher `version` wins.

## Git

- Remote: `origin` → https://github.com/FahimAnsawry/Prism.git
- **Never credit Claude in git history.** Commits are authored only by the repo owner's git identity. Don't add `Co-Authored-By: Claude …` trailers, "Generated with Claude Code" lines, or Claude session links to commit messages or PR descriptions. This applies whenever you commit, push or open a PR. `.claude/settings.json` (`attribution`) enforces it too.

## Version pins (don't bump blindly)

- **TypeScript ~6.0**: typescript-eslint only supports TS < 6.1. TS 6 deprecates `baseUrl`, so use `paths` without it.
- **Prisma 7.10.0**, with `@prisma/client` and `@prisma/adapter-pg` pinned to match: npm's `latest` tag is an 8.0 RC, and better-auth peer-requires Prisma ^7.
- pnpm 12 blocks dependency install scripts unless they're listed in `allowBuilds` in `pnpm-workspace.yaml`. Add new packages that need install scripts there.
