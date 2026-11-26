import { describe, expect, it } from "vitest";
import { type BoardElement, type CodeNode, screenTree } from "../src/index.js";

let z = 0;
function el(type: BoardElement["type"], box: Partial<BoardElement>): BoardElement {
  return {
    id: `${type}-${z}`,
    type,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    rotation: 0,
    z: z++,
    stroke: "#000000",
    fill: null,
    strokeWidth: 0,
    strokeStyle: "solid",
    sketch: false,
    opacity: 1,
    updatedBy: "user",
    version: 1,
    ...box,
  };
}

/** get_board's view of an element, as the tool passes it: its fields as they are. */
const describeAll = (element: BoardElement) => ({ ...element }) as Record<string, unknown>;

describe("screenTree", () => {
  // A 400×300 screen: a card holding a title and a line under it, and a button below the card.
  const frame = el("frame", { x: 0, y: 0, width: 400, height: 300, fill: "#ffffff" });
  const card = el("rect", { x: 20, y: 20, width: 360, height: 100, fill: "#f4f4f5" });
  const title = el("text", {
    x: 40,
    y: 40,
    width: 120,
    height: 24,
    text: "Title",
    autoWidth: true,
  });
  const body = el("text", { x: 40, y: 76, width: 200, height: 20, text: "Body", autoWidth: true });
  const button = el("rect", { x: 20, y: 150, width: 140, height: 44, fill: "#18181b" });
  const note = el("sticky", { x: 500, y: 0, width: 200, height: 200, text: "not in the frame" });
  const elements = [frame, card, title, body, button, note];

  const tree = screenTree(frame, elements, describeAll);
  const children = (node: CodeNode | undefined) => node?.children ?? [];

  it("starts at the frame, sized as drawn", () => {
    expect(tree.kind).toBe("frame");
    expect(tree.width).toBe(400);
    expect(tree.height).toBe(300);
  });

  it("nests what lies inside a container under it", () => {
    const [first, second] = children(tree);
    expect(children(tree)).toHaveLength(2);
    expect(first?.id).toBe(card.id);
    expect(first?.kind).toBe("box");
    expect(children(first).map((n) => n.id)).toEqual([title.id, body.id]);
    expect(children(first).every((n) => n.kind === "text")).toBe(true);
    expect(second?.id).toBe(button.id);
  });

  it("reads stacked children as a column", () => {
    expect(tree.layout?.direction).toBe("column");
    expect(children(tree)[0]?.layout?.direction).toBe("column");
  });

  it("lets text hug its content and keeps geometry out of style", () => {
    const text = children(children(tree)[0])[0];
    expect(text?.height).toBe("hug");
    expect(text?.style?.["text"]).toBe("Title");
    expect(text?.style).not.toHaveProperty("x");
    expect(text?.style).not.toHaveProperty("width");
  });

  it("leaves out what isn't part of the screen", () => {
    const ids = JSON.stringify(tree);
    expect(ids).not.toContain(note.id);
  });
});
