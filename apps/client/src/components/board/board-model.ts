// Board elements and the editor reducer. Field names follow docs/spec.md §7 (the schema lives in
// @prism/shared); history keeps whole snapshots, one per user action.

import {
  type BoardElement,
  type ElementOp,
  type ElementType,
  mindChildren,
  mindDepth,
  mindDescendants,
  mindRoot,
  mindStyle,
  suggestName,
  TABLE_STYLE,
  tidyMindMap,
} from "@prism/shared";
import { isHandwriting } from "./fonts";
import { updateBindings } from "./geometry";
import { fitTextBox } from "./text-layout";

export type {
  BoardElement,
  ChartData,
  ChartKind,
  ElementType,
  FontFamily,
  FontSize,
  ListItem,
  StrokeStyle,
  TextAlign,
} from "@prism/shared";

export const STROKE_WIDTHS = { thin: 1, medium: 2, thick: 4 } as const;

// Palettes from the Miro frame: slate, bloom, coral, brand, blue, violet, pink, graphite.
export const STROKE_COLORS = [
  "#3d3b4f",
  "#ff6d6d",
  "#ff7f59",
  "#28e99f",
  "#5882ff",
  "#756cf5",
  "#f783a3",
  "#5f5f5f",
];
/** Seafoam, ice, lavender, peach, lime, sage: the fills, and the 6 sticky-note presets. */
export const FILL_COLORS = ["#c5ffd6", "#d1e5ff", "#ffcffe", "#ffbcb3", "#ecffa3", "#c8ead0"];
export const STICKY_DEFAULT = "#ecffa3";

/**
 * The palette's neutral inks are stored as plain hex (they are board data and sync as-is) but
 * drawn through the theme, so a slate outline turns light on the night board instead of
 * vanishing. Accent colors draw as stored. Apply it with `style`: SVG presentation attributes
 * don't resolve var().
 */
const THEMED_INKS: Record<string, string> = {
  "#3d3b4f": "var(--foreground)", // slate
  "#2a2a2a": "var(--ink)", // onyx
  "#5f5f5f": "var(--muted-foreground)", // graphite
};

export function displayColor(color: string) {
  return THEMED_INKS[color.toLowerCase()] ?? color;
}

/** "#abc", "abc", "#aabbcc" or "aabbcc" (any case) as "#aabbcc"; null if it isn't one. */
export function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(raw)) return `#${[...raw].map((ch) => ch + ch).join("")}`;
  if (/^[0-9a-f]{6}$/.test(raw)) return `#${raw}`;
  return null;
}

const BASE = {
  rotation: 0,
  stroke: "#3d3b4f",
  fill: null,
  strokeWidth: STROKE_WIDTHS.medium,
  strokeStyle: "solid",
  sketch: false,
  opacity: 1,
  updatedBy: "user",
  version: 1,
} satisfies Partial<BoardElement>;

/** Type-specific starting values for a new element. */
const DEFAULTS: Partial<Record<ElementType, Partial<BoardElement>>> = {
  text: { text: "", font: "sans", fontSize: "M", textAlign: "left", autoWidth: true },
  sticky: { text: "", fill: STICKY_DEFAULT, font: "sans", fontSize: "M", textAlign: "center" },
  list: {
    items: [{ text: "", indent: 0 }],
    font: "sans",
    fontSize: "M",
    textAlign: "left",
    autoWidth: true,
  },
  chart: {
    chart: {
      kind: "bar",
      rows: [
        { label: "Mon", value: 12 },
        { label: "Tue", value: 19 },
        { label: "Wed", value: 8 },
        { label: "Thu", value: 15 },
      ],
    },
  },
  table: {
    ...TABLE_STYLE,
    autoWidth: true,
    table: {
      name: "table",
      columns: [
        { name: "id", type: "uuid", pk: true },
        { name: "name", type: "text" },
        { name: "createdAt", type: "timestamp" },
      ],
    },
  },
};

/** A new element of `type` on top of `elements`, with a fresh id. */
export function newElement(
  type: ElementType,
  elements: BoardElement[],
  fields: Pick<BoardElement, "x" | "y" | "width" | "height"> & Partial<BoardElement>,
): BoardElement {
  return {
    ...BASE,
    ...DEFAULTS[type],
    id: crypto.randomUUID(),
    type,
    z: topZ(elements) + 1,
    ...fields,
  };
}

export const topZ = (elements: BoardElement[]) =>
  elements.reduce((max, el) => Math.max(max, el.z), -1);

export const byZ = (elements: BoardElement[]) => [...elements].sort((a, b) => a.z - b.z);

/** The text being edited, and the board its edit is committed against (one undo step). */
export interface Editing {
  id: string;
  before: BoardElement[];
}

export interface BoardState {
  past: BoardElement[][];
  elements: BoardElement[];
  future: BoardElement[][];
  selectedIds: string[];
  /** The element open in the text editor (also one the reducer just made to be typed into). */
  editing?: Editing | undefined;
  /**
   * Ids this tab's user removed (deleted, erased, undid). Only these may be deleted on the server:
   * an element that goes missing from the board any other way is left alone there.
   */
  removed: ReadonlySet<string>;
  /** The batch of ops saved elsewhere whose undo step is the last one, which its later parts join. */
  batch?: string | undefined;
}

export type LayerMove = "back" | "down" | "up" | "front";

export type BoardAction =
  | { type: "select"; ids: string[] }
  /**
   * A live step of a gesture (drag, draw): shown, but not yet in history. `cancel` puts back the
   * board the gesture started from, and what it added counts as removed.
   */
  | { type: "preview"; elements: BoardElement[]; select?: string[]; cancel?: boolean }
  /** A live change to one element (typing in the text editor). */
  | { type: "previewElement"; element: BoardElement }
  /** Ends a gesture: one history step from `before`, if anything changed. */
  | { type: "commit"; before: BoardElement[] }
  /** A one-shot change with its own history step. */
  | { type: "apply"; elements: BoardElement[]; select?: string[] }
  /** Puts new elements on top of the current board (uploads and pastes finish at any time). */
  | { type: "add"; elements: BoardElement[]; select?: boolean }
  /** Changes some fields of some elements. Locked ones only accept `locked` itself. */
  | { type: "patch"; patches: Record<string, Partial<BoardElement>> }
  /** Opens the text editor on `id`; its edit is committed against `before`. */
  | { type: "startEdit"; id: string; before: BoardElement[] }
  /** Ends text editing: drops the element if it's left empty, then commits the edit. */
  | { type: "finishEdit" }
  | { type: "delete"; ids: string[] }
  | { type: "layer"; ids: string[]; move: LayerMove }
  /**
   * Ops saved by another tab or an AI editor: one history step per batch. A `batch` revealed
   * piece by piece stays one undo step: its later parts join the step its first part made, as
   * long as nothing else made one since.
   */
  | { type: "remote"; ops: ElementOp[]; batch?: string }
  /** Adds a mind map node under `from` (or beside it) and asks for it to be typed into. */
  | { type: "mindAdd"; from: string; sibling: boolean }
  /** Folds a mind map branch away, or opens it again. */
  | { type: "mindToggle"; id: string }
  /** Lays out the mind map that `id` belongs to again. */
  | { type: "mindTidy"; id: string }
  | { type: "undo" }
  | { type: "redo" };

const HISTORY_LIMIT = 100;

const NONE_REMOVED: ReadonlySet<string> = new Set();

export function initialBoardState(elements: BoardElement[]): BoardState {
  return { past: [], elements, future: [], selectedIds: [], removed: NONE_REMOVED };
}

/** Same elements in the same order (every change replaces the element object). */
export function sameElements(a: BoardElement[], b: BoardElement[]) {
  return a.length === b.length && a.every((el, i) => el === b[i]);
}

function commit(state: BoardState, before: BoardElement[], elements: BoardElement[]): BoardState {
  if (sameElements(before, elements)) return { ...state, elements };
  return {
    ...state,
    past: [...state.past, before].slice(-HISTORY_LIMIT),
    elements,
    future: [],
    // A step of this tab's own comes after the remote batch's: the batch's later parts can't join.
    batch: undefined,
  };
}

/** `removed` plus the ids in `before` that `after` no longer has. */
function withRemoved(
  removed: ReadonlySet<string>,
  before: BoardElement[],
  after: BoardElement[],
): ReadonlySet<string> {
  if (before === after) return removed;
  const ids = new Set(after.map((el) => el.id));
  let next: Set<string> | null = null;
  for (const el of before) {
    if (!ids.has(el.id) && !removed.has(el.id)) (next ??= new Set(removed)).add(el.id);
  }
  return next ?? removed;
}

/** `removed` less the ids of `elements`, which are back on the board. */
function withRestored(removed: ReadonlySet<string>, elements: BoardElement[]): ReadonlySet<string> {
  if (removed.size === 0) return removed;
  let next: Set<string> | null = null;
  for (const el of elements) {
    if (removed.has(el.id)) (next ??= new Set(removed)).delete(el.id);
  }
  return next ?? removed;
}

/**
 * `elements` with ops saved elsewhere applied, as the board shows them: text an AI editor wrote
 * is measured here, like typed text, and arrows follow the shapes they're attached to.
 */
export function withRemoteOps(elements: BoardElement[], ops: ElementOp[]) {
  const touched = new Set(ops.filter((op) => op.op !== "delete").map(opId));
  const next = applyOps(elements, ops).map((el) => (touched.has(el.id) ? fitTextBox(el) : el));
  return updateBindings(next);
}

function keepSelection(state: BoardState): BoardState {
  const ids = new Set(state.elements.map((el) => el.id));
  const selectedIds = state.selectedIds.filter((id) => ids.has(id));
  return selectedIds.length === state.selectedIds.length ? state : { ...state, selectedIds };
}

/**
 * The mind maps that `ids` belong to, laid out tidy again (each central topic stays put). Arrows
 * attached to nodes that moved follow them.
 */
export function tidyMindMaps(elements: BoardElement[], ids: Iterable<string>) {
  const roots = new Set<string>();
  const byId = new Map(elements.map((el) => [el.id, el]));
  for (const id of ids) {
    if (byId.get(id)?.type === "mindnode") roots.add(mindRoot(elements, id));
  }
  if (roots.size === 0) return elements;
  let next = elements;
  for (const root of roots) {
    const moves = tidyMindMap(next, root);
    if (moves.size === 0) continue;
    next = next.map((el) => {
      const to = moves.get(el.id);
      return to && (to.x !== el.x || to.y !== el.y) ? { ...el, ...to } : el;
    });
  }
  return next === elements ? elements : updateBindings(next);
}

/** Removes `ids` (unlocked ones), the mind map branches under them and attached arrows. */
export function deleteElements(elements: BoardElement[], ids: Iterable<string>) {
  const doomed = new Set<string>();
  for (const id of ids) {
    const el = elements.find((e) => e.id === id);
    if (el && !el.locked) doomed.add(id);
  }
  if (doomed.size === 0) return elements;
  for (const id of mindDescendants(elements, doomed)) doomed.add(id);
  return elements.filter(
    (el) =>
      !doomed.has(el.id) &&
      !(el.startBinding && doomed.has(el.startBinding)) &&
      !(el.endBinding && doomed.has(el.endBinding)),
  );
}

/**
 * Arrows attached to a table column that was renamed follow the new name; ends at a removed
 * column move to the table's header. A column counts as renamed when the table kept its column
 * count and the old name is gone from that position.
 */
function followColumns(before: BoardElement[], after: BoardElement[]) {
  const previous = new Map(before.map((el) => [el.id, el]));
  const renames = new Map<string, Map<string, string | null>>();
  for (const el of after) {
    const old = previous.get(el.id)?.table;
    if (el.type !== "table" || !el.table || !old || old === el.table) continue;
    const oldNames = old.columns.map((c) => c.name);
    const newNames = el.table.columns.map((c) => c.name);
    const moved = new Map<string, string | null>();
    oldNames.forEach((name, i) => {
      if (newNames.includes(name)) return;
      const renamed = oldNames.length === newNames.length ? newNames[i] : undefined;
      moved.set(name, renamed !== undefined && !oldNames.includes(renamed) ? renamed : null);
    });
    if (moved.size > 0) renames.set(el.id, moved);
  }
  if (renames.size === 0) return after;
  const follow = (table: string | null | undefined, column: string | null | undefined) =>
    table && column ? renames.get(table)?.get(column) : undefined;
  return after.map((el) => {
    if (el.type !== "arrow") return el;
    const start = follow(el.startBinding, el.startColumn);
    const end = follow(el.endBinding, el.endColumn);
    if (start === undefined && end === undefined) return el;
    const next = { ...el };
    if (start !== undefined) {
      if (start) next.startColumn = start;
      else delete next.startColumn;
    }
    if (end !== undefined) {
      if (end) next.endColumn = end;
      else delete next.endColumn;
    }
    return next;
  });
}

/** Whether a text-like element has no text left. */
function isEmpty(el: BoardElement) {
  if (el.type === "text") return !el.text?.trim();
  if (el.type === "list") return !el.items?.some((item) => item.text.trim());
  if (el.type === "mindnode") return !el.text?.trim();
  return false;
}

const opId = (op: ElementOp) => (op.op === "create" ? op.element.id : op.id);

/**
 * `elements` with sync ops applied: a create adds (or replaces) the element, an update merges its
 * changes (null clears a field, except `fill`, where null means no fill) and a delete removes it.
 * Ops for elements that aren't there are skipped. Versions are the caller's to check.
 */
export function applyOps(elements: BoardElement[], ops: ElementOp[]): BoardElement[] {
  if (ops.length === 0) return elements;
  const byId = new Map(elements.map((el) => [el.id, el]));
  for (const op of ops) {
    if (op.op === "create") {
      byId.set(op.element.id, op.element);
    } else if (op.op === "update") {
      const el = byId.get(op.id);
      if (!el) continue;
      const next: Record<string, unknown> = { ...el, version: op.version };
      for (const [key, value] of Object.entries(op.changes)) {
        if (value === undefined) continue;
        if (value === null && key !== "fill") delete next[key];
        else next[key] = value;
      }
      byId.set(op.id, next as BoardElement);
    } else {
      byId.delete(op.id);
    }
  }
  return [...byId.values()];
}

/**
 * A new mind map node under `parent`, styled for its level, roughly placed (the tidy layout puts
 * it exactly): after `after` among its siblings, else last. A main branch goes to the emptier side.
 */
function newMindNode(elements: BoardElement[], parent: BoardElement, after?: BoardElement) {
  const siblings = mindChildren(elements).get(parent.id) ?? [];
  const depth = mindDepth(elements, parent.id) + 1;
  const parentCenter = parent.x + parent.width / 2;
  const onRight = (el: BoardElement) => el.x + el.width / 2 >= parentCenter;
  let side: 1 | -1;
  if (after) side = onRight(after) ? 1 : -1;
  else if (depth === 1) {
    const right = siblings.filter(onRight).length;
    side = right <= siblings.length - right ? 1 : -1;
  } else {
    const grand = elements.find((el) => el.id === parent.parentId);
    side = !grand || parent.x + parent.width / 2 >= grand.x + grand.width / 2 ? 1 : -1;
  }
  const style = mindStyle(depth, siblings.length, parent.stroke);
  const bottom = Math.max(parent.y, ...siblings.map((el) => el.y + el.height));
  const node = fitTextBox(
    newElement("mindnode", elements, {
      x: side === 1 ? parent.x + parent.width + 1 : parent.x - 200,
      // Just below `after`, so it sorts right after it.
      y: after ? after.y + after.height / 2 + 0.5 : bottom + 1,
      width: 0,
      height: 0,
      text: "",
      font: parent.font ?? "sans",
      parentId: parent.id,
      ...style,
      // A sub-topic shares its branch's color.
      ...(depth > 1 && { stroke: parent.stroke }),
      strokeWidth: 2,
    }),
  );
  return { ...node, y: after ? after.y + after.height / 2 + 0.5 - node.height / 2 : node.y };
}

export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case "select":
      return { ...state, selectedIds: action.ids };

    case "preview":
      return {
        ...state,
        elements: action.elements,
        selectedIds: action.select ?? state.selectedIds,
        // A gesture only adds and changes elements; one called off takes back what it added.
        ...(action.cancel && {
          removed: withRemoved(state.removed, state.elements, action.elements),
        }),
      };

    case "previewElement": {
      const elements = state.elements.map((el) =>
        el.id === action.element.id ? action.element : el,
      );
      // A mind map node growing as it's typed into makes room for itself.
      return {
        ...state,
        elements:
          action.element.type === "mindnode"
            ? tidyMindMaps(elements, [action.element.id])
            : elements,
      };
    }

    case "commit":
      return commit(state, action.before, state.elements);

    case "apply":
      return {
        ...commit(state, state.elements, action.elements),
        selectedIds: action.select ?? state.selectedIds,
        removed: withRemoved(state.removed, state.elements, action.elements),
      };

    case "add": {
      if (action.elements.length === 0) return state;
      const z = topZ(state.elements) + 1;
      const added = action.elements.map((el, i) => ({ ...el, z: z + i }));
      return {
        ...commit(state, state.elements, updateBindings([...state.elements, ...added])),
        selectedIds: action.select ? added.map((el) => el.id) : state.selectedIds,
      };
    }

    case "patch": {
      let changed = false;
      // A few frames or cards edited without a name get the one they would be shown with.
      const naming = Object.keys(action.patches).length <= 20;
      const next = state.elements.map((el) => {
        const changes = action.patches[el.id];
        if (!changes) return el;
        // Locked elements only accept the unlock itself.
        if (el.locked && !("locked" in changes)) return el;
        changed = true;
        const edited = fitTextBox({ ...el, ...changes });
        if (!naming || edited.name || "name" in changes) return edited;
        const name = suggestName(edited, state.elements);
        return name ? { ...edited, name } : edited;
      });
      if (!changed) return state;
      // A mind map node whose text size changed makes room for itself; relations follow a
      // table's renamed columns.
      return commit(
        state,
        state.elements,
        tidyMindMaps(
          updateBindings(followColumns(state.elements, next)),
          Object.keys(action.patches),
        ),
      );
    }

    case "startEdit":
      return { ...state, editing: { id: action.id, before: action.before } };

    case "finishEdit": {
      const edit = state.editing;
      if (!edit) return state;
      const el = state.elements.find((e) => e.id === edit.id);
      let elements =
        el && isEmpty(el) ? state.elements.filter((e) => e.id !== edit.id) : state.elements;
      // A mind map node left empty closes the gap it opened.
      if (el?.type === "mindnode" && el.parentId) elements = tidyMindMaps(elements, [el.parentId]);
      return keepSelection({
        ...commit({ ...state, elements }, edit.before, elements),
        editing: undefined,
        removed: withRemoved(state.removed, state.elements, elements),
      });
    }

    case "delete": {
      const next = deleteElements(state.elements, action.ids);
      if (next === state.elements) return state;
      // Branches that lost a node close up.
      const parents = state.elements
        .filter((el) => action.ids.includes(el.id) && el.parentId)
        .map((el) => el.parentId ?? "");
      return keepSelection({
        ...commit(state, state.elements, tidyMindMaps(next, parents)),
        removed: withRemoved(state.removed, state.elements, next),
      });
    }

    case "mindAdd": {
      const from = state.elements.find((el) => el.id === action.from);
      if (from?.type !== "mindnode") return state;
      const parentId = action.sibling && from.parentId ? from.parentId : from.id;
      const parent = state.elements.find((el) => el.id === parentId);
      if (!parent) return state;
      const node = newMindNode(state.elements, parent, parentId === from.id ? undefined : from);
      // Adding under a folded branch opens it.
      const opened = state.elements.map((el) =>
        el.id === parent.id && el.collapsed ? { ...el, collapsed: false } : el,
      );
      return {
        ...state,
        elements: tidyMindMaps([...opened, node], [node.id]),
        selectedIds: [node.id],
        // Tab or Enter while typing in a node: the nodes typed one after another are one step.
        editing: { id: node.id, before: state.editing?.before ?? state.elements },
      };
    }

    case "mindToggle": {
      const node = state.elements.find((el) => el.id === action.id);
      if (node?.type !== "mindnode") return state;
      const next = state.elements.map((el) =>
        el.id === node.id ? { ...el, collapsed: !el.collapsed } : el,
      );
      // Selected nodes inside a branch being folded can't stay selected.
      const hidden = node.collapsed ? new Set<string>() : mindDescendants(next, [node.id]);
      return {
        ...commit(state, state.elements, tidyMindMaps(next, [node.id])),
        selectedIds: state.selectedIds.filter((id) => !hidden.has(id)),
      };
    }

    case "mindTidy": {
      const next = tidyMindMaps(state.elements, [action.id]);
      return next === state.elements ? state : commit(state, state.elements, next);
    }

    case "layer": {
      const ordered = byZ(state.elements);
      const moving = new Set(
        action.ids.filter((id) => !state.elements.find((el) => el.id === id)?.locked),
      );
      if (moving.size === 0) return state;
      let next: BoardElement[];
      if (action.move === "front" || action.move === "back") {
        const picked = ordered.filter((el) => moving.has(el.id));
        const rest = ordered.filter((el) => !moving.has(el.id));
        next = action.move === "front" ? [...rest, ...picked] : [...picked, ...rest];
      } else {
        // One step: swap each moving element with its neighbor, unless that one moves too.
        next = [...ordered];
        const up = action.move === "up";
        const indexes = next.map((_, i) => i);
        for (const i of up ? indexes.reverse() : indexes) {
          const j = up ? i + 1 : i - 1;
          const a = next[i];
          const b = next[j];
          if (!a || !b || !moving.has(a.id) || moving.has(b.id)) continue;
          next[i] = b;
          next[j] = a;
        }
      }
      const renumbered = next.map((el, z) => (el.z === z ? el : { ...el, z }));
      return commit(state, state.elements, renumbered);
    }

    case "remote": {
      if (action.ops.length === 0) return state;
      const elements = withRemoteOps(state.elements, action.ops);
      // An element brought back elsewhere (another tab's undo) is no longer this tab's to delete.
      const removed = withRestored(
        state.removed,
        action.ops.flatMap((op) => (op.op === "create" ? [op.element] : [])),
      );
      // Text being edited: the change goes in history before the edit, which then commits
      // against the board with the change in it, so undoing the edit doesn't undo the change too.
      const edit = state.editing;
      const editing = edit && { ...edit, before: withRemoteOps(edit.before, action.ops) };
      if (action.batch !== undefined && action.batch === state.batch) {
        return keepSelection({ ...state, elements, removed, editing });
      }
      const before = edit?.before ?? state.elements;
      if (sameElements(before, elements)) {
        return keepSelection({ ...state, elements, removed, editing });
      }
      return keepSelection({
        ...state,
        past: [...state.past, before].slice(-HISTORY_LIMIT),
        elements,
        future: [],
        removed,
        editing,
        batch: action.batch,
      });
    }

    case "undo": {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return keepSelection({
        ...state,
        past: state.past.slice(0, -1),
        elements: previous,
        future: [state.elements, ...state.future],
        removed: withRestored(withRemoved(state.removed, state.elements, previous), previous),
        editing: undefined,
        batch: undefined,
      });
    }

    case "redo": {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return keepSelection({
        ...state,
        past: [...state.past, state.elements],
        elements: next,
        future: rest,
        removed: withRestored(withRemoved(state.removed, state.elements, next), next),
        editing: undefined,
        batch: undefined,
      });
    }
  }
}

const LABELS: Record<ElementType, string> = {
  text: "Text",
  sticky: "Sticky note",
  list: "Bullet list",
  rect: "Rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  line: "Line",
  arrow: "Arrow",
  freehand: "Drawing",
  emoji: "Emoji",
  image: "Image",
  svg: "SVG",
  chart: "Chart",
  frame: "Frame",
  icon: "Icon",
  mindnode: "Mind map node",
  table: "Table",
};

/** The display name the properties panel uses as its title. */
export function elementLabel(el: BoardElement) {
  if (el.type === "text" && isHandwriting(el.font)) return "Handwriting";
  if (el.type === "arrow" && (el.startHead || el.endHead)) return "Relation";
  return LABELS[el.type];
}
