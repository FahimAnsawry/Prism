// Saves that reach the server at the same moment. applyOps locks the board's row first, so each
// save reads the versions the one before it wrote.

import { randomUUID } from "node:crypto";
import type { ElementOp } from "@prism/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// Types only: the modules themselves load in beforeAll, when there's a database.
import type * as Db from "../src/db/client.js";
import type * as Elements from "../src/routes/elements.js";
import { createUser, DB_TESTS, deleteUsers, rect, type TestUser } from "./helpers.js";

describe.skipIf(!DB_TESTS)("applyOps with saves at the same moment", () => {
  let applyOps: typeof Elements.applyOps;
  let prisma: typeof Db.prisma;
  let owner: TestUser;
  let board: { id: string };

  beforeAll(async () => {
    ({ applyOps } = await import("../src/routes/elements.js"));
    ({ prisma } = await import("../src/db/client.js"));
    owner = await createUser("apply-ops");
    board = await prisma.board.create({
      data: { ownerId: owner.id, name: "Concurrent saves" },
      select: { id: true },
    });
  });

  afterAll(async () => {
    await deleteUsers([owner]);
  });

  /** A new rectangle on the board, saved at version 1. */
  async function created() {
    const element = rect();
    await applyOps(board, [{ op: "create", element }]);
    return element;
  }

  const update = (id: string, version: number, x: number): ElementOp => ({
    op: "update",
    id,
    version,
    changes: { x, updatedBy: "user" },
  });

  const stored = (id: string) =>
    prisma.element.findUniqueOrThrow({ where: { boardId_id: { boardId: board.id, id } } });

  it("applies one of two saves with the same version and reports the other as stale", async () => {
    const element = await created();
    for (let round = 0; round < 40; round++) {
      const version = round + 2;
      const results = await Promise.all([
        applyOps(board, [update(element.id, version, 1)]),
        applyOps(board, [update(element.id, version, 2)]),
      ]);
      expect(results.map((r) => r.applied.length).sort()).toEqual([0, 1]);
      expect(results.map((r) => r.stale.length).sort()).toEqual([0, 1]);
      expect((await stored(element.id)).version).toBe(version);
    }
  });

  it("keeps the higher version, whichever save comes first", async () => {
    for (let round = 0; round < 40; round++) {
      const element = await created();
      const saves = [
        applyOps(board, [update(element.id, 2, 200)]),
        applyOps(board, [update(element.id, 5, 500)]),
      ];
      // Half the rounds start the higher version first.
      if (round % 2) saves.reverse();
      await Promise.all(saves);
      const row = await stored(element.id);
      expect(row.version).toBe(5);
      expect(row.x).toBe(500);
    }
  });

  it("creates a new id once when two saves create it at the same moment", async () => {
    for (let round = 0; round < 20; round++) {
      const element = rect({ id: randomUUID() });
      const results = await Promise.all([
        applyOps(board, [{ op: "create", element }]),
        applyOps(board, [{ op: "create", element: { ...element, x: 50 } }]),
      ]);
      expect(results.map((r) => r.applied.length).sort()).toEqual([0, 1]);
      const live = await prisma.element.count({
        where: { boardId: board.id, id: element.id, deletedAt: null },
      });
      expect(live).toBe(1);
    }
  });

  it("keeps the board's element count right through it all", async () => {
    const live = await prisma.element.count({ where: { boardId: board.id, deletedAt: null } });
    const { elementCount } = await prisma.board.findUniqueOrThrow({
      where: { id: board.id },
      select: { elementCount: true },
    });
    expect(elementCount).toBe(live);
  });
});
