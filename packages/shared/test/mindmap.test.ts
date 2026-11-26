import { describe, expect, it } from "vitest";
import { tidyMindMap } from "../src/index.js";

interface Node {
  id: string;
  type: "mindnode";
  parentId: string | null;
  collapsed?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

const node = (id: string, parentId: string | null, x: number, y: number, extra = {}): Node => ({
  id,
  type: "mindnode",
  parentId,
  x,
  y,
  width: 120,
  height: 40,
  ...extra,
});

describe("tidyMindMap", () => {
  const root = node("root", null, 0, 0);
  // Two branches on the right (b above c), one on the left; b has two children, given unsorted.
  const elements = [
    root,
    node("b", "root", 300, -200),
    node("c", "root", 300, 200),
    node("l", "root", -300, 0),
    node("b2", "b", 600, -100),
    node("b1", "b", 600, -300),
  ];

  it("leaves the central topic where it is", () => {
    const moves = tidyMindMap(elements, "root");
    expect(moves.has("root")).toBe(false);
  });

  it("keeps each branch on its side, children beside their parent", () => {
    const moves = tidyMindMap(elements, "root");
    const at = (id: string) => moves.get(id)!;
    expect(at("b").x).toBeGreaterThan(root.x + root.width);
    expect(at("c").x).toBeGreaterThan(root.x + root.width);
    expect(at("l").x + 120).toBeLessThan(root.x);
    expect(at("b1").x).toBeGreaterThan(at("b").x + 120);
  });

  it("stacks siblings in their current top-to-bottom order, without overlap", () => {
    const moves = tidyMindMap(elements, "root");
    const at = (id: string) => moves.get(id)!;
    expect(at("b").y).toBeLessThan(at("c").y);
    expect(at("b1").y).toBeLessThan(at("b2").y);
    expect(at("b2").y - at("b1").y).toBeGreaterThanOrEqual(40);
  });

  it("centers a parent's children around it", () => {
    const moves = tidyMindMap(elements, "root");
    const at = (id: string) => moves.get(id)!;
    const middle = (at("b1").y + at("b2").y + 40) / 2;
    expect(middle).toBeCloseTo(at("b").y + 20);
  });

  it("moves a folded branch's hidden nodes along with it", () => {
    const folded = elements.map((el) => (el.id === "b" ? { ...el, collapsed: true } : el));
    const moves = tidyMindMap(folded, "root");
    const b = folded.find((el) => el.id === "b")!;
    const dx = moves.get("b")!.x - b.x;
    const dy = moves.get("b")!.y - b.y;
    expect(moves.get("b1")).toEqual({ x: 600 + dx, y: -300 + dy });
  });

  it("does nothing for a node that isn't on the board", () => {
    expect(tidyMindMap(elements, "missing").size).toBe(0);
  });
});
