// The demo (guest) account's boards: copies of the boards DEMO_BOARD_IDS names, put back every
// day since any visitor can change or delete them.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// Types only: the modules load in beforeAll, once the env below is set.
import type * as Db from "../src/db/client.js";
import type * as DemoBoards from "../src/demo-boards.js";
import { createUser, DB_TESTS, deleteUsers, type TestUser } from "./helpers.js";

// Read when demo.ts and demo-boards.ts load, so set before anything imports them.
const DEMO_EMAIL = `demo-${randomUUID()}@test.prism.invalid`;
process.env["DEMO_EMAIL"] = DEMO_EMAIL;

describe.skipIf(!DB_TESTS)("demo boards", () => {
  let prisma: typeof Db.prisma;
  let restoreDemoBoards: typeof DemoBoards.restoreDemoBoards;
  let restoreDemoBoardsIfDue: typeof DemoBoards.restoreDemoBoardsIfDue;
  let owner: TestUser;
  let demo: TestUser;
  /** The source boards: UI screens in a project with a theme, and an ER diagram on its own. */
  const sources = { screens: "", diagram: "" };
  const theme = { name: "Test theme" };

  beforeAll(async () => {
    ({ prisma } = await import("../src/db/client.js"));
    owner = await createUser("demo-owner");
    demo = await createUser("demo", DEMO_EMAIL);

    const project = await prisma.project.create({
      data: { ownerId: owner.id, name: "Shop", theme },
    });
    const screens = await prisma.board.create({
      data: { ownerId: owner.id, projectId: project.id, name: "Shop screens", elementCount: 2 },
    });
    const diagram = await prisma.board.create({
      data: { ownerId: owner.id, name: "Shop database", elementCount: 1 },
    });
    sources.screens = screens.id;
    sources.diagram = diagram.id;
    /** A stored rectangle, edited a few times (version 3). */
    const element = (boardId: string, x: number) => ({
      boardId,
      id: randomUUID(),
      type: "rect" as const,
      x,
      y: 0,
      width: 100,
      height: 80,
      z: 0,
      stroke: "#3d3b4f",
      strokeWidth: 2,
      updatedBy: "user" as const,
      version: 3,
    });
    await prisma.element.createMany({
      data: [element(screens.id, 0), element(screens.id, 200), element(diagram.id, 0)],
    });
    // A deleted element isn't copied.
    await prisma.element.create({
      data: { ...element(diagram.id, 400), deletedAt: new Date() },
    });

    process.env["DEMO_BOARD_IDS"] = `${sources.screens},${sources.diagram}`;
    ({ restoreDemoBoards, restoreDemoBoardsIfDue } = await import("../src/demo-boards.js"));
  });

  afterAll(async () => {
    await deleteUsers([owner, demo]);
  });

  const demoBoards = () =>
    prisma.board.findMany({
      where: { ownerId: demo.id },
      orderBy: { editedAt: "desc" },
      include: { project: true, elements: true },
    });

  it("copies the source boards, their live elements and their project", async () => {
    expect(await restoreDemoBoards()).toBe(2);
    const boards = await demoBoards();
    // Listed in DEMO_BOARD_IDS's order: the dashboard shows the most recently edited first.
    expect(boards.map((b) => b.name)).toEqual(["Shop screens", "Shop database"]);
    const [screens, diagram] = boards;
    expect(screens?.elements).toHaveLength(2);
    expect(screens?.elementCount).toBe(2);
    expect(screens?.elements.every((el) => el.version === 1)).toBe(true);
    expect(screens?.project).toMatchObject({ name: "Shop", ownerId: demo.id, theme });
    expect(diagram?.elements).toHaveLength(1);
    expect(diagram?.projectId).toBeNull();
    // The sources are untouched.
    expect(await prisma.board.count({ where: { ownerId: owner.id } })).toBe(2);
  });

  it("isn't due again until a day has passed", async () => {
    expect(await restoreDemoBoardsIfDue()).toBe(0);
  });

  it("puts back what visitors changed, and drops what they added", async () => {
    const [first] = await demoBoards();
    await prisma.board.delete({ where: { id: first!.id } });
    await prisma.board.create({ data: { ownerId: demo.id, name: "A visitor's board" } });
    // Pretend the copies were made two days ago.
    await prisma.board.updateMany({
      where: { ownerId: demo.id },
      data: { createdAt: new Date(Date.now() - 2 * 24 * 60 * 60_000) },
    });

    expect(await restoreDemoBoardsIfDue()).toBe(2);
    expect((await demoBoards()).map((b) => b.name)).toEqual(["Shop screens", "Shop database"]);
    expect(await prisma.project.count({ where: { ownerId: demo.id } })).toBe(1);
  });

  it("restores at once when visitors leave the demo with no board", async () => {
    await prisma.board.deleteMany({ where: { ownerId: demo.id } });
    expect(await restoreDemoBoardsIfDue()).toBe(2);
    expect(await demoBoards()).toHaveLength(2);
  });

  it("leaves the demo as it is when none of the sources is left", async () => {
    await prisma.board.updateMany({
      where: { ownerId: owner.id },
      data: { archivedAt: new Date() },
    });
    try {
      expect(await restoreDemoBoards()).toBe(0);
      expect(await demoBoards()).toHaveLength(2);
    } finally {
      await prisma.board.updateMany({ where: { ownerId: owner.id }, data: { archivedAt: null } });
    }
  });
});
