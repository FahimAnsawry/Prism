// Saving a board while changes arrive from elsewhere. Each test is one case: a drag, a drawing or a
// reload in this tab while an AI editor or a teammate saves to the same board. The board runs as
// BoardEditor runs it (the reducer and useEditorSync); the server is a fake with the real server's
// version rules (applyOps).

import {
  type BoardElement,
  EDITED_AT_HEADER,
  type ElementOp,
  type Peer,
  SOCKET_ID_HEADER,
} from "@prism/shared";
import { act, renderHook, type RenderHookResult } from "@testing-library/react";
import { useReducer } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "@/lib/api";
import type * as Api from "@/lib/api";
import { boardReducer, initialBoardState } from "./board-model";
import { useEditorSync } from "./editor-sync";
import type { Point } from "./geometry";
import { type Gesture, type GestureContext, startGesture } from "./gestures";
import type { ToolId } from "./tools";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  apiFetch: vi.fn(),
}));

/** The socket id the next save sends: which tab is saving (the server doesn't echo it back). */
let socketId = "tab-1";
vi.mock("@/lib/realtime", () => ({
  getSocket: () => ({
    get id() {
      return socketId;
    },
    connected: false,
    on: () => {},
    off: () => {},
    emit: () => {},
    volatile: { emit: () => {} },
  }),
}));

const BOARD = "8d2f4f3a-1111-4c56-9a10-0123456789ab";
const AI: Peer = { id: "ai-1", name: "Claude Code", kind: "ai", color: "#5882ff" };

// ── A fake server with applyOps's rules ────────────────────────────────────

interface Row {
  el: BoardElement;
  deleted: boolean;
  /** The board's `editedAt` when the row last changed. */
  at: number;
}

interface Save {
  tab: string;
  ops: ElementOp[];
  resolve: (reply: { applied: number; stale: string[] }) => void;
}

class FakeServer {
  rows = new Map<string, Row>();
  editedAt = 1;
  /** Every save a tab sent, in order. */
  saves: { tab: string; ops: ElementOp[] }[] = [];
  /** Tabs on the board, by socket id: they get each other's saved ops, as over Socket.IO. */
  tabs = new Map<string, (ops: ElementOp[]) => void>();
  /** While set, saves wait in `queue` until process(): saves "at the same moment". */
  holdSaves = false;
  queue: Save[] = [];
  /** Answers every save with all its ops stale (a board that keeps changing elsewhere). */
  alwaysStale = false;

  live() {
    return [...this.rows.values()].filter((row) => !row.deleted).map((row) => row.el);
  }

  element(id: string) {
    const row = this.rows.get(id);
    return row && !row.deleted ? row.el : undefined;
  }

  /** Applies ops as applyOps does: each must carry a version above the stored one. */
  apply(ops: ElementOp[]) {
    const applied: ElementOp[] = [];
    const stale: string[] = [];
    const at = this.editedAt + 1;
    for (const op of ops) {
      const id = op.op === "create" ? op.element.id : op.id;
      const row = this.rows.get(id);
      if (this.alwaysStale) {
        stale.push(id);
        continue;
      }
      if (op.op === "create") {
        if (row && op.element.version <= row.el.version) {
          stale.push(id);
          continue;
        }
        this.rows.set(id, { el: JSON.parse(JSON.stringify(op.element)), deleted: false, at });
      } else if (op.op === "update") {
        if (!row || row.deleted || op.version <= row.el.version) {
          stale.push(id);
          continue;
        }
        const next: Record<string, unknown> = { ...row.el, version: op.version };
        for (const [key, value] of Object.entries(op.changes)) {
          if (value === null && key !== "fill") delete next[key];
          else if (value !== undefined) next[key] = value;
        }
        this.rows.set(id, { el: next as BoardElement, deleted: false, at });
      } else {
        if (!row || row.deleted || op.version <= row.el.version) {
          stale.push(id);
          continue;
        }
        this.rows.set(id, { el: { ...row.el, version: op.version }, deleted: true, at });
      }
      applied.push(op);
    }
    if (applied.length > 0) this.editedAt = at;
    return { applied, stale };
  }

  /** An AI editor's save: applied here, then delivered to the tabs by the test (as the socket). */
  saveAsAi(ops: ElementOp[]) {
    return this.apply(ops).applied;
  }

  private answer(save: Save) {
    const { applied, stale } = this.apply(save.ops);
    for (const [tab, deliver] of this.tabs)
      if (tab !== save.tab && applied.length) deliver(applied);
    save.resolve({ applied: applied.length, stale });
  }

  /** Answers the saves that waited, in the order they came. */
  process() {
    const queue = this.queue;
    this.queue = [];
    for (const save of queue) this.answer(save);
  }

  fetch = async (
    path: string,
    schema: { parse: (data: unknown) => unknown },
    options: {
      method?: string;
      body?: unknown;
      headers?: Record<string, string>;
      onHeaders?: (headers: Headers) => void;
    } = {},
  ) => {
    const url = new URL(path, "http://server");
    if (options.method === "POST") {
      const { ops } = options.body as { ops: ElementOp[] };
      const tab = options.headers?.[SOCKET_ID_HEADER] ?? "unknown";
      this.saves.push({ tab, ops });
      const reply = new Promise<{ applied: number; stale: string[] }>((resolve) => {
        const save = { tab, ops, resolve };
        if (this.holdSaves) this.queue.push(save);
        else this.answer(save);
      });
      return schema.parse(await reply);
    }
    const since = url.searchParams.get("since");
    if (since !== null) {
      const changed = [...this.rows.values()].filter((row) => row.at > Number(since));
      return schema.parse({
        full: false,
        editedAt: this.editedAt,
        elements: changed.filter((row) => !row.deleted).map((row) => row.el),
        deleted: changed
          .filter((row) => row.deleted)
          .map((row) => ({ id: row.el.id, version: row.el.version })),
      });
    }
    options.onHeaders?.(new Headers({ [EDITED_AT_HEADER]: String(this.editedAt) }));
    return schema.parse({ elements: this.live() });
  };

  /** Ops the tabs sent that delete something. */
  deletes() {
    return this.saves.flatMap((save) => save.ops).filter((op) => op.op === "delete");
  }
}

let server: FakeServer;

// ── Elements ───────────────────────────────────────────────────────────────

let nextZ = 0;
function rect(fields: Partial<BoardElement> = {}): BoardElement {
  return {
    id: crypto.randomUUID(),
    type: "rect",
    x: 0,
    y: 0,
    width: 100,
    height: 80,
    rotation: 0,
    z: nextZ++,
    stroke: "#3d3b4f",
    fill: "#c5ffd6",
    strokeWidth: 2,
    strokeStyle: "solid",
    sketch: false,
    opacity: 1,
    updatedBy: "user",
    version: 1,
    ...fields,
  };
}

/** `count` new shapes, in rows far from everything else: an AI editor's, or a teammate's. */
function shapes(count: number, by: BoardElement["updatedBy"] = "ai_agent"): ElementOp[] {
  return Array.from({ length: count }, (_, i) => ({
    op: "create" as const,
    element: rect({
      x: 2_000 + (i % 10) * 120,
      y: 2_000 + Math.floor(i / 10) * 100,
      updatedBy: by,
    }),
  }));
}

const idsOf = (ops: ElementOp[]) => ops.map((op) => (op.op === "create" ? op.element.id : op.id));

// ── A board tab ────────────────────────────────────────────────────────────

function useTab(initial: BoardElement[], editedAt: number) {
  const [state, dispatch] = useReducer(boardReducer, initial, initialBoardState);
  const sync = useEditorSync({ boardId: BOARD, initial, editedAt, state, dispatch });
  return { state, dispatch, ...sync };
}

type Tab = RenderHookResult<ReturnType<typeof useTab>, unknown>;

/** Opens the board in a tab with what the server has now. `id` is its socket's. */
function openTab(id = "tab-1"): Tab {
  const initial = server.live();
  const editedAt = server.editedAt;
  const tab = renderHook(() => useTab(initial, editedAt));
  server.tabs.set(id, (ops) => tab.result.current.applyRemote(ops));
  return tab;
}

const screen = (tab: Tab) => tab.result.current.state.elements;
const onScreen = (tab: Tab, id: string) => screen(tab).find((el) => el.id === id);

/** Ops from elsewhere arriving over the socket (`staged`: an AI editor's big batch). */
function arrive(tab: Tab, ops: ElementOp[], staged?: Peer) {
  act(() => tab.result.current.applyRemote(ops, staged));
}

/** Lets time pass: debounced saves go out and reveals take their steps. */
async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Long enough for any reveal to end and the save after it to go out and come back. */
const settle = () => wait(5_000);

const keys = {
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  getCoalescedEvents: () => [],
} as unknown as PointerEvent;

/** A pointer gesture as the canvas runs it: started on the board as shown, holding changes. */
function press(tab: Tab, tool: ToolId, at: Point) {
  let gesture = null as Gesture | null;
  act(() => {
    const current = tab.result.current;
    const context: GestureContext = {
      state: current.state,
      zoom: 1,
      dispatch: current.dispatch,
      setOverlay: () => {},
      startEditing: (id, before) => current.dispatch({ type: "startEdit", id, before }),
      finishTool: () => {},
      toWorld: (event) => ({ x: event.clientX, y: event.clientY }),
      emoji: null,
      icon: null,
      hidden: new Set(),
      toggles: [],
    };
    gesture = startGesture(tool, context, at, keys);
    if (gesture) current.hold.start();
  });
  const running = gesture;
  if (!running) throw new Error(`The ${tool} tool started no gesture at ${at.x}, ${at.y}`);
  return {
    move: (to: Point) => act(() => running.move(to, keys)),
    release: (to: Point) =>
      act(() => {
        running.up(to, keys);
        tab.result.current.hold.end();
      }),
  };
}

/** Drags the element at `from` by (dx, dy), with `during` happening halfway. */
function drag(tab: Tab, from: Point, dx: number, dy: number, during?: () => void) {
  const gesture = press(tab, "select", from);
  gesture.move({ x: from.x + dx / 2, y: from.y + dy / 2 });
  during?.();
  gesture.move({ x: from.x + dx, y: from.y + dy });
  gesture.release({ x: from.x + dx, y: from.y + dy });
}

const center = (el: BoardElement): Point => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });

beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeServer();
  socketId = "tab-1";
  vi.mocked(apiFetch).mockImplementation(server.fetch as typeof apiFetch);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ── Work done elsewhere must survive what this tab does meanwhile ──────────

describe("saving while an AI editor or a teammate works on the board", () => {
  it("keeps an AI editor's shapes added during a drag (3 drags)", async () => {
    const shape = rect({ x: 0, y: 0 });
    server.apply([{ op: "create", element: shape }]);
    const tab = openTab();
    const added: string[] = [];

    for (let round = 0; round < 3; round++) {
      const before = onScreen(tab, shape.id)!;
      drag(tab, center(before), 40, 10, () => {
        const ops = server.saveAsAi(shapes(5));
        added.push(...idsOf(ops));
        arrive(tab, ops);
      });
      await settle();
    }

    expect(server.deletes()).toEqual([]);
    for (const id of added) {
      expect(onScreen(tab, id)).toBeDefined();
      expect(server.element(id)).toBeDefined();
    }
    expect(server.element(shape.id)).toMatchObject({ x: 120, y: 30 });
    expect(onScreen(tab, shape.id)).toMatchObject({ x: 120, y: 30 });
  });

  it("keeps a 60-shape AI screen that's being revealed during a drag", async () => {
    const shape = rect();
    server.apply([{ op: "create", element: shape }]);
    const tab = openTab();

    const ops = server.saveAsAi(shapes(60));
    arrive(tab, ops, AI);
    // The reveal has started: the drag runs while the rest of it comes in.
    await wait(200);
    drag(tab, center(shape), 30, 30, () => void vi.advanceTimersByTime(700));
    await settle();

    expect(server.deletes()).toEqual([]);
    for (const id of idsOf(ops)) expect(onScreen(tab, id)).toBeDefined();
    expect(server.live()).toHaveLength(61);
    expect(onScreen(tab, shape.id)).toMatchObject({ x: 30, y: 30 });
  });

  it("keeps a teammate's shapes added during a drag", async () => {
    const shape = rect();
    server.apply([{ op: "create", element: shape }]);
    const tab = openTab();
    const ops = server.apply(shapes(5, "user")).applied;

    drag(tab, center(shape), 50, 0, () => arrive(tab, ops));
    await settle();

    expect(server.deletes()).toEqual([]);
    for (const id of idsOf(ops)) expect(onScreen(tab, id)).toBeDefined();
    expect(server.live()).toHaveLength(6);
  });

  it("keeps an AI editor's shapes added while a rectangle is drawn", async () => {
    const tab = openTab();
    const ops = server.saveAsAi(shapes(5));

    const gesture = press(tab, "rect", { x: 100, y: 100 });
    gesture.move({ x: 160, y: 140 });
    arrive(tab, ops);
    gesture.move({ x: 220, y: 180 });
    gesture.release({ x: 220, y: 180 });
    await settle();

    expect(server.deletes()).toEqual([]);
    for (const id of idsOf(ops)) expect(onScreen(tab, id)).toBeDefined();
    expect(server.live()).toHaveLength(6);
    expect(screen(tab)).toHaveLength(6);
    const drawn = screen(tab).find((el) => !idsOf(ops).includes(el.id))!;
    expect(drawn).toMatchObject({ type: "rect", x: 100, y: 100, width: 120, height: 80 });
    expect(server.element(drawn.id)).toMatchObject({ width: 120, height: 80 });
  });

  it("doesn't move back a shape an AI editor moved during a drag of another", async () => {
    const dragged = rect({ x: 0, y: 0 });
    const other = rect({ x: 600, y: 0 });
    server.apply([
      { op: "create", element: dragged },
      { op: "create", element: other },
    ]);
    const tab = openTab();
    const move: ElementOp = {
      op: "update",
      id: other.id,
      version: 2,
      changes: { x: 900, y: 300, updatedBy: "ai_agent" },
    };

    drag(tab, center(dragged), 40, 0, () => arrive(tab, server.saveAsAi([move])));
    await settle();

    expect(onScreen(tab, other.id)).toMatchObject({ x: 900, y: 300 });
    expect(server.element(other.id)).toMatchObject({ x: 900, y: 300, version: 2 });
    expect(
      server.saves
        .flatMap((save) => save.ops)
        .every((op) => op.op !== "update" || op.id !== other.id),
    ).toBe(true);
  });

  it("doesn't delete the rest of an AI screen when the page reloads during its reveal", async () => {
    const tab = openTab();
    const ops = server.saveAsAi(shapes(60));
    arrive(tab, ops, AI);
    await wait(400);

    act(() => void window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
    tab.unmount();
    await settle();

    expect(server.deletes()).toEqual([]);
    expect(server.live()).toHaveLength(60);
  });

  it("doesn't delete the rest of an AI screen when the board is left during its reveal", async () => {
    const tab = openTab();
    const ops = server.saveAsAi(shapes(60));
    arrive(tab, ops, AI);
    await wait(400);

    tab.unmount();
    await settle();

    expect(server.deletes()).toEqual([]);
    expect(server.live()).toHaveLength(60);
  });

  it("keeps an AI editor's shapes when nothing else happens (5, then 60)", async () => {
    const tab = openTab();
    const few = server.saveAsAi(shapes(5));
    arrive(tab, few);
    const many = server.saveAsAi(shapes(60));
    arrive(tab, many, AI);
    await settle();

    expect(screen(tab)).toHaveLength(65);
    expect(server.live()).toHaveLength(65);
    // Nothing changed here, so nothing was saved.
    expect(server.saves).toEqual([]);
  });

  it("undoes the AI editor's change and the drag as one step each", async () => {
    const shape = rect({ x: 0, y: 0 });
    server.apply([{ op: "create", element: shape }]);
    const tab = openTab();
    const ops = server.saveAsAi(shapes(5));

    drag(tab, center(shape), 40, 0, () => arrive(tab, ops));
    await settle();
    expect(screen(tab)).toHaveLength(6);

    // The AI editor's shapes went on the board after the drag: the first undo takes them back.
    act(() => tab.result.current.dispatch({ type: "undo" }));
    expect(screen(tab).map((el) => el.id)).toEqual([shape.id]);
    expect(onScreen(tab, shape.id)).toMatchObject({ x: 40 });
    act(() => tab.result.current.dispatch({ type: "undo" }));
    expect(onScreen(tab, shape.id)).toMatchObject({ x: 0 });
    act(() => tab.result.current.dispatch({ type: "redo" }));
    act(() => tab.result.current.dispatch({ type: "redo" }));
    expect(screen(tab)).toHaveLength(6);
    await settle();
    expect(server.live()).toHaveLength(6);
  });

  it("deletes only what the user removed, never what went missing another way", async () => {
    const kept = rect();
    const deleted = rect({ x: 400 });
    server.apply([
      { op: "create", element: kept },
      { op: "create", element: deleted },
    ]);
    const tab = openTab();

    // A step that redraws the board without `kept` (what a stale drag did): not a delete.
    act(() =>
      tab.result.current.dispatch({
        type: "preview",
        elements: screen(tab).filter((el) => el.id !== kept.id),
      }),
    );
    act(() => tab.result.current.dispatch({ type: "delete", ids: [deleted.id] }));
    await settle();

    expect(idsOf(server.deletes())).toEqual([deleted.id]);
    expect(server.element(kept.id)).toBeDefined();
    expect(server.element(deleted.id)).toBeUndefined();
  });
});

// ── Saves at the same moment ───────────────────────────────────────────────

describe("two tabs saving one element at the same moment", () => {
  it("keeps both drags: one tab's move across, the other's move down", async () => {
    const shape = rect({ x: 0, y: 0 });
    server.apply([{ op: "create", element: shape }]);
    const first = openTab("tab-1");
    const second = openTab("tab-2");
    server.holdSaves = true;

    // Both tabs drag the shape; their saves go out before either hears of the other's. Each
    // tab's save is due 600 ms after its drag, so each goes out with its own socket id.
    drag(first, center(shape), 50, 0);
    await wait(10);
    drag(second, center(shape), 0, 70);
    socketId = "tab-1";
    await wait(595);
    socketId = "tab-2";
    await wait(10);
    expect(server.queue.map((save) => save.tab)).toEqual(["tab-1", "tab-2"]);

    // The first one wins; the second is stale, catches up and saves its change again.
    server.holdSaves = false;
    await act(async () => server.process());
    await settle();

    const both = { x: 50, y: 70 };
    expect(server.element(shape.id)).toMatchObject(both);
    expect(onScreen(first, shape.id)).toMatchObject(both);
    expect(onScreen(second, shape.id)).toMatchObject(both);
    expect(first.result.current.status).toBe("saved");
    expect(second.result.current.status).toBe("saved");
  });

  it("catches up from the server when the other tab's ops never arrived", async () => {
    const shape = rect({ x: 0, y: 0 });
    server.apply([{ op: "create", element: shape }]);
    const tab = openTab();
    // Saved elsewhere, but this tab missed the socket event.
    server.apply([
      { op: "update", id: shape.id, version: 2, changes: { fill: "#ffbcb3", updatedBy: "user" } },
    ]);

    drag(tab, center(shape), 0, 40);
    await settle();

    expect(server.element(shape.id)).toMatchObject({ y: 40, fill: "#ffbcb3", version: 3 });
    expect(onScreen(tab, shape.id)).toMatchObject({ y: 40, fill: "#ffbcb3" });
    expect(tab.result.current.status).toBe("saved");
  });

  it("stops after a few refused saves and says so", async () => {
    const shape = rect();
    server.apply([{ op: "create", element: shape }]);
    const tab = openTab();
    server.alwaysStale = true;
    vi.spyOn(console, "error").mockImplementation(() => {});

    drag(tab, center(shape), 20, 0);
    await settle();
    await settle();

    expect(tab.result.current.status).toBe("conflict");
    expect(server.saves).toHaveLength(3);
  });
});
