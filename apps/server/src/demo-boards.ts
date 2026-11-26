import { randomUUID } from "node:crypto";
import type { Prisma } from "./db/generated/client.js";
import { prisma } from "./db/client.js";
import { DEMO_EMAIL } from "./demo.js";
import { revokeBoardTabs } from "./realtime.js";
import { liveBoardWhere } from "./routes/board-access.js";

// The demo account's boards: copies of the boards DEMO_BOARD_IDS names (in any account, usually
// the owner's own), so a visitor who opens the demo finds finished work to look at. Visitors can
// change or delete them, so once a day the demo account's boards and projects are replaced with
// fresh copies (the hourly purge job runs restoreDemoBoardsIfDue in tombstones.ts), and sooner
// when it has no live board left. `pnpm seed:demo` restores them at once.
//
// A copy keeps the element ids (they're unique per board) and the image keys (uploaded files are
// served by key and never deleted, so the copies show the source's files). A source board in a
// project is copied into a copy of that project, with its theme and components.

/** The source boards, in the order the dashboard should list them. */
export const DEMO_BOARD_IDS = (process.env["DEMO_BOARD_IDS"] ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

/** How long visitors' changes to the demo boards last. */
const RESTORE_EVERY_MS = 24 * 60 * 60_000;

/** The demo account's user id, or null when there's no demo account or nothing to copy. */
async function demoUserId() {
  if (!DEMO_EMAIL || DEMO_BOARD_IDS.length === 0) return null;
  const user = await prisma.user.findUnique({ where: { email: DEMO_EMAIL }, select: { id: true } });
  return user?.id ?? null;
}

/**
 * Replaces the demo account's boards and projects with fresh copies of the source boards.
 * Returns how many boards it copied (0 when there's no demo account, no DEMO_BOARD_IDS, or none of
 * them exists: then the demo account is left as it is).
 */
export async function restoreDemoBoards() {
  const userId = await demoUserId();
  if (!userId) return 0;

  const found = await prisma.board.findMany({
    where: { id: { in: DEMO_BOARD_IDS }, archivedAt: null },
    select: {
      id: true,
      name: true,
      description: true,
      customColors: true,
      customFonts: true,
      project: {
        select: { id: true, name: true, description: true, theme: true, components: true },
      },
      elements: { where: { deletedAt: null }, orderBy: { z: "asc" } },
    },
  });
  const byId = new Map(found.map((board) => [board.id, board]));
  const sources = DEMO_BOARD_IDS.flatMap((id) => byId.get(id) ?? []);
  if (sources.length === 0) {
    console.warn(
      "[Prism] None of DEMO_BOARD_IDS is a live board; the demo boards stay as they are.",
    );
    return 0;
  }

  const gone = await prisma.board.findMany({ where: { ownerId: userId }, select: { id: true } });
  const now = Date.now();
  await prisma.$transaction(
    async (tx) => {
      // Boards first: their elements, Ask AI requests and shares go with them (onDelete: Cascade).
      await tx.board.deleteMany({ where: { ownerId: userId } });
      await tx.project.deleteMany({ where: { ownerId: userId } });

      const projects = new Map<string, string>();
      for (const [index, source] of sources.entries()) {
        let projectId: string | null = null;
        if (source.project) {
          projectId = projects.get(source.project.id) ?? null;
          if (!projectId) {
            projectId = randomUUID();
            const { name, description, theme, components } = source.project;
            await tx.project.create({
              data: {
                id: projectId,
                ownerId: userId,
                name,
                description,
                ...(theme !== null && { theme: theme as Prisma.InputJsonValue }),
                ...(components !== null && { components: components as Prisma.InputJsonValue }),
                editedAt: new Date(now - index * 1_000),
              },
            });
            projects.set(source.project.id, projectId);
          }
        }

        const boardId = randomUUID();
        await tx.board.create({
          data: {
            id: boardId,
            ownerId: userId,
            projectId,
            name: source.name,
            description: source.description,
            customColors: source.customColors,
            customFonts: source.customFonts,
            // The dashboard lists the most recently edited first: the first source on top.
            editedAt: new Date(now - index * 1_000),
            elementCount: source.elements.length,
          },
        });
        if (source.elements.length > 0) {
          await tx.element.createMany({
            data: source.elements.map(
              ({ boardId: _board, props, createdAt: _c, updatedAt: _u, deletedAt: _d, ...el }) => ({
                ...el,
                props: props as Prisma.InputJsonValue,
                boardId,
                version: 1,
              }),
            ),
          });
        }
      }
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  // Visitors with an old copy open: their tab says the board is gone instead of failing to save.
  revokeBoardTabs(
    gone.map((board) => board.id),
    { userId },
  );
  return sources.length;
}

/**
 * Restores the demo boards (restoreDemoBoards) when the last restore was over a day ago, or when
 * the demo account has no live board left. Returns how many boards it copied.
 */
export async function restoreDemoBoardsIfDue() {
  const userId = await demoUserId();
  if (!userId) return 0;
  const [oldest, live] = await Promise.all([
    prisma.board.findFirst({
      where: { ownerId: userId },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.board.count({ where: liveBoardWhere(userId) }),
  ]);
  // A restore replaces every board, so the oldest one left is from the last restore (or newer).
  const due = live === 0 || !oldest || oldest.createdAt.getTime() < Date.now() - RESTORE_EVERY_MS;
  return due ? restoreDemoBoards() : 0;
}
