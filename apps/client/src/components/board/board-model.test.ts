// The editor reducer's history around text editing and changes saved elsewhere: one undo step
// per action, and an undo never takes back someone else's work along with the user's own.

import type { BoardElement, ElementOp } from "@prism/shared";
import { describe, expect, it } from "vitest";
import { type BoardAction, boardReducer, type BoardState, initialBoardState } from "./board-model";

function rect(fields: Partial<BoardElement> = {}): BoardElement {
  return {
    id: crypto.randomUUID(),
    type: "rect",
    x: 0,
    y: 0,
    width: 100,
    height: 80,
    rotation: 0,
    z: 0,
    stroke: "#3d3b4f",
    fill: null,
    strokeWidth: 2,
    strokeStyle: "solid",
    sketch: false,
    opacity: 1,
    updatedBy: "user",
    version: 1,
    ...fields,
  };
}

const sticky = (text: string) => rect({ type: "sticky", text, x: 300 });
const run = (state: BoardState, ...actions: BoardAction[]) => actions.reduce(boardReducer, state);
const ids = (state: BoardState) => state.elements.map((el) => el.id);
const textOf = (state: BoardState, id: string) => state.elements.find((el) => el.id === id)?.text;

describe("text editing", () => {
  it("is one undo step from the board it started on", () => {
    const note = sticky("Hi");
    const start = initialBoardState([note]);
    const edited = run(
      start,
      { type: "startEdit", id: note.id, before: start.elements },
      { type: "previewElement", element: { ...note, text: "Hello" } },
      { type: "previewElement", element: { ...note, text: "Hello there" } },
      { type: "finishEdit" },
    );
    expect(textOf(edited, note.id)).toBe("Hello there");
    expect(edited.editing).toBeUndefined();
    expect(edited.past).toHaveLength(1);
    expect(textOf(run(edited, { type: "undo" }), note.id)).toBe("Hi");
  });

  it("drops a new text left empty, as removed by the user", () => {
    const start = initialBoardState([]);
    const draft = rect({ type: "text", text: "" });
    const finished = run(
      start,
      { type: "preview", elements: [draft], select: [draft.id] },
      { type: "startEdit", id: draft.id, before: start.elements },
      { type: "finishEdit" },
    );
    expect(finished.elements).toEqual([]);
    expect(finished.removed.has(draft.id)).toBe(true);
  });

  it("puts a change saved elsewhere before the edit in history", () => {
    const note = sticky("Hi");
    const start = initialBoardState([note]);
    const shape = rect();
    const fromAi: ElementOp[] = [{ op: "create", element: shape }];
    const edited = run(
      start,
      { type: "startEdit", id: note.id, before: start.elements },
      { type: "previewElement", element: { ...note, text: "Hel" } },
      { type: "remote", ops: fromAi },
      { type: "previewElement", element: { ...note, text: "Hello" } },
      { type: "finishEdit" },
    );
    expect(ids(edited)).toContain(shape.id);

    // Undoing the edit keeps the AI editor's shape; the next undo takes the shape back.
    const editUndone = run(edited, { type: "undo" });
    expect(textOf(editUndone, note.id)).toBe("Hi");
    expect(ids(editUndone)).toContain(shape.id);
    const shapeUndone = run(editUndone, { type: "undo" });
    expect(ids(shapeUndone)).toEqual([note.id]);
    expect(textOf(shapeUndone, note.id)).toBe("Hi");
    expect(shapeUndone.removed.has(shape.id)).toBe(true);
  });
});

describe("changes saved elsewhere", () => {
  it("make one undo step per batch, however many parts it arrives in", () => {
    const start = initialBoardState([]);
    const [a, b, c] = [rect(), rect({ x: 200 }), rect({ x: 400 })];
    const revealed = run(
      start,
      { type: "remote", ops: [{ op: "create", element: a! }], batch: "screen" },
      { type: "remote", ops: [{ op: "create", element: b! }], batch: "screen" },
      { type: "remote", ops: [{ op: "create", element: c! }], batch: "screen" },
    );
    expect(revealed.past).toHaveLength(1);
    expect(run(revealed, { type: "undo" }).elements).toEqual([]);
  });

  it("start a new step for the rest of a batch once the user made one in between", () => {
    const own = rect({ x: -300 });
    const start = initialBoardState([own]);
    const [a, b] = [rect(), rect({ x: 200 })];
    const mixed = run(
      start,
      { type: "remote", ops: [{ op: "create", element: a! }], batch: "screen" },
      { type: "delete", ids: [own.id] },
      { type: "remote", ops: [{ op: "create", element: b! }], batch: "screen" },
    );
    expect(mixed.past).toHaveLength(3);
    // Undoing the batch's second part doesn't bring the deleted shape back or drop the first.
    expect(ids(run(mixed, { type: "undo" }))).toEqual([a!.id]);
  });

  it("are no longer the user's to delete once another tab brings them back", () => {
    const shape = rect();
    const deleted = run(initialBoardState([shape]), { type: "delete", ids: [shape.id] });
    expect(deleted.removed.has(shape.id)).toBe(true);
    const back = run(deleted, {
      type: "remote",
      ops: [{ op: "create", element: { ...shape, version: 3 } }],
    });
    expect(back.removed.has(shape.id)).toBe(false);
  });
});

describe("what counts as removed", () => {
  it("counts deletes, the eraser and undos, but not a step that redraws the board", () => {
    const [a, b] = [rect(), rect({ x: 200 })];
    const start = initialBoardState([a!, b!]);
    // A stale redraw (what a gesture did before the fix) isn't the user deleting b.
    const redrawn = run(start, { type: "preview", elements: [a!] });
    expect(redrawn.removed.size).toBe(0);
    // A drawing called off (a second finger) takes back what it added.
    const drawn = rect({ x: 600 });
    const cancelled = run(
      start,
      { type: "preview", elements: [a!, b!, drawn] },
      { type: "preview", elements: [a!, b!], cancel: true },
    );
    expect([...cancelled.removed]).toEqual([drawn.id]);
    // Undoing an add removes what it added.
    const added = run(start, { type: "add", elements: [drawn] });
    expect([...run(added, { type: "undo" }).removed]).toEqual([drawn.id]);
  });
});
