// Who may do what to a board, through the HTTP API. Every check goes through
// routes/board-access.ts; these pin the answers a visitor sees.

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  call,
  createUser,
  DB_TESTS,
  deleteUsers,
  rect,
  signedInUser,
  signIn,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

describe.skipIf(!DB_TESTS)("board access", () => {
  let app: TestApp;
  let owner: TestUser;
  let viewer: TestUser;
  let stranger: TestUser;
  let boardId: string;
  let elementId: string;
  let strangersBoardId: string;

  beforeAll(async () => {
    app = await startApp();
    [owner, viewer, stranger] = await Promise.all([
      signedInUser(app, "owner"),
      signedInUser(app, "viewer"),
      signedInUser(app, "stranger"),
    ]);

    const created = await call(app, owner, "POST", "/api/boards", { name: "Access" });
    expect(created.status).toBe(201);
    boardId = String(created.body["id"]);
    const element = rect();
    elementId = element.id;
    const saved = await call(app, owner, "POST", `/api/boards/${boardId}/elements`, {
      ops: [{ op: "create", element }],
    });
    expect(saved.status).toBe(200);

    // The viewer's membership as the Share dialog would make it.
    const { prisma } = await import("../src/db/client.js");
    await prisma.boardMember.create({
      data: { boardId, userId: viewer.id, role: "viewer", invitedById: owner.id },
    });

    const theirs = await call(app, stranger, "POST", "/api/boards", { name: "Theirs" });
    strangersBoardId = String(theirs.body["id"]);
  });

  afterAll(async () => {
    await deleteUsers([owner, viewer, stranger]);
    await app?.close();
  });

  const elements = () => `/api/boards/${boardId}/elements`;

  it("refuses a signed-out visitor (401)", async () => {
    expect((await call(app, null, "GET", elements())).status).toBe(401);
  });

  it("doesn't show a stranger the board, to read or to edit (404)", async () => {
    expect((await call(app, stranger, "GET", elements())).status).toBe(404);
    const edit = await call(app, stranger, "POST", elements(), {
      ops: [{ op: "update", id: elementId, version: 2, changes: { x: 5, updatedBy: "user" } }],
    });
    expect(edit.status).toBe(404);
  });

  it("lets a viewer read the board (200)", async () => {
    const read = await call(app, viewer, "GET", elements());
    expect(read.status).toBe(200);
    expect(read.body["elements"]).toHaveLength(1);
  });

  it("doesn't let a viewer edit the board (403)", async () => {
    const edit = await call(app, viewer, "POST", elements(), {
      ops: [{ op: "update", id: elementId, version: 2, changes: { x: 5, updatedBy: "user" } }],
    });
    expect(edit.status).toBe(403);
  });

  it("doesn't let a viewer delete the board (404)", async () => {
    expect((await call(app, viewer, "DELETE", `/api/boards/${boardId}`)).status).toBe(404);
  });

  it("doesn't let a viewer turn on the public link (403)", async () => {
    const link = await call(app, viewer, "POST", `/api/boards/${boardId}/share/link`, {});
    expect(link.status).toBe(403);
  });

  it("doesn't change another board's element through one's own board (200, nothing applied)", async () => {
    const write = await call(app, stranger, "POST", `/api/boards/${strangersBoardId}/elements`, {
      ops: [{ op: "update", id: elementId, version: 9, changes: { x: 999, updatedBy: "user" } }],
    });
    expect(write.status).toBe(200);
    expect(write.body["applied"]).toBe(0);
    const read = await call(app, owner, "GET", elements());
    const [element] = read.body["elements"] as { x: number }[];
    expect(element?.x).toBe(0);
  });

  it("refuses a malformed element (400)", async () => {
    const bad = await call(app, owner, "POST", elements(), {
      ops: [{ op: "create", element: { id: randomUUID(), type: "rect" } }],
    });
    expect(bad.status).toBe(400);
  });

  it("answers a board id that isn't a UUID with 404", async () => {
    expect((await call(app, owner, "GET", "/api/boards/not-a-uuid/elements")).status).toBe(404);
  });

  it("refuses a sign-in from another site (403)", async () => {
    const user = await createUser("other-site");
    try {
      const { status } = await signIn(app, user, "https://evil.example");
      expect(status).toBe(403);
    } finally {
      await deleteUsers([user]);
    }
  });

  it("refuses an AI editor without a token (401)", async () => {
    const res = await fetch(`${app.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        },
      }),
    });
    expect(res.status).toBe(401);
  });
});
