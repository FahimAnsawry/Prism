import { describe, expect, it } from "vitest";
import { ER_GAP_X, layoutErDiagram, type ErLayoutNode } from "../src/index.js";

const table = (id: string, height = 120): ErLayoutNode => ({ id, width: 200, height });

/** Whether two placed tables overlap. */
function overlap(
  a: { x: number; y: number },
  b: { x: number; y: number },
  size: (n: { x: number; y: number }) => ErLayoutNode,
) {
  const sa = size(a);
  const sb = size(b);
  return (
    a.x < b.x + sb.width && b.x < a.x + sa.width && a.y < b.y + sb.height && b.y < a.y + sa.height
  );
}

describe("layoutErDiagram", () => {
  // Post and Comment point at User; Comment points at Post too.
  const nodes = [table("User"), table("Post", 160), table("Comment", 100), table("Tag", 80)];
  const edges = [
    { from: "Post", to: "User", fromY: 50, toY: 30 },
    { from: "Comment", to: "Post", fromY: 40, toY: 30 },
    { from: "Comment", to: "User", fromY: 70, toY: 30 },
  ];

  it("places every table, referenced tables to the left of the ones pointing at them", () => {
    const { positions } = layoutErDiagram(nodes, edges);
    expect([...positions.keys()].sort()).toEqual(["Comment", "Post", "Tag", "User"]);
    const x = (id: string) => positions.get(id)!.x;
    expect(x("User")).toBeLessThan(x("Post"));
    expect(x("Post")).toBeLessThan(x("Comment"));
    // A column gap wide enough for the relation ends.
    expect(x("Post") - (x("User") + 200)).toBeGreaterThanOrEqual(ER_GAP_X);
  });

  it("never stacks two tables on top of each other", () => {
    const { positions } = layoutErDiagram(nodes, edges);
    const byPosition = new Map(
      [...positions].map(([id, p]) => [p, nodes.find((n) => n.id === id)!]),
    );
    const placed = [...positions.values()];
    const size = (p: { x: number; y: number }) => byPosition.get(p)!;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        expect(overlap(placed[i]!, placed[j]!, size)).toBe(false);
      }
    }
  });

  it("routes each relation from the foreign key's row to the referenced row", () => {
    const { positions, routes } = layoutErDiagram(nodes, edges);
    expect(routes).toHaveLength(edges.length);
    edges.forEach((edge, i) => {
      const route = routes[i];
      expect(route).not.toBeNull();
      const from = positions.get(edge.from)!;
      const to = positions.get(edge.to)!;
      expect(route!.start.y).toBeCloseTo(from.y + edge.fromY);
      expect(route!.end.y).toBeCloseTo(to.y + edge.toY);
    });
  });

  it("gives no route to a relation with a missing table", () => {
    const { routes } = layoutErDiagram(nodes, [
      { from: "Post", to: "Nowhere", fromY: 10, toY: 10 },
    ]);
    expect(routes).toEqual([null]);
  });

  it("is deterministic", () => {
    const a = layoutErDiagram(nodes, edges);
    const b = layoutErDiagram(nodes, edges);
    expect([...a.positions]).toEqual([...b.positions]);
    expect(a.routes).toEqual(b.routes);
  });
});
