import { describe, expect, it } from "vitest";

import { type ListItemKind, planNestedLists } from "./nestedLists";

const ul = (level: number): ListItemKind => ({ level, tagName: "ul" });
const ol = (level: number): ListItemKind => ({ level, tagName: "ol" });

const plan = (items: ListItemKind[]) =>
  planNestedLists(items, (item) => item).map(({ close, open }) => ({ close, open }));

describe("planNestedLists", () => {
  it("opens one list for a flat run of the same kind", () => {
    expect(plan([ul(0), ul(0), ul(0)])).toEqual([
      { close: 0, open: ul(0) },
      { close: 0, open: null },
      { close: 0, open: null },
    ]);
  });

  it("nests a deeper item in a new list and comes back out to the outer list", () => {
    expect(plan([ul(0), ul(1), ul(1), ul(0)])).toEqual([
      { close: 0, open: ul(0) },
      { close: 0, open: ul(1) },
      { close: 0, open: null },
      { close: 1, open: null },
    ]);
  });

  it("closes every deeper list when the depth drops more than one step", () => {
    expect(plan([ul(0), ul(1), ul(2), ul(0)])).toEqual([
      { close: 0, open: ul(0) },
      { close: 0, open: ul(1) },
      { close: 0, open: ul(2) },
      { close: 2, open: null },
    ]);
  });

  it("starts a new list when the kind changes at the same depth", () => {
    expect(plan([ul(0), ol(0), ol(0)])).toEqual([
      { close: 0, open: ul(0) },
      { close: 1, open: ol(0) },
      { close: 0, open: null },
    ]);
  });

  it("replaces a nested list of the other kind without closing its parent", () => {
    expect(plan([ul(0), ul(1), ol(1)])).toEqual([
      { close: 0, open: ul(0) },
      { close: 0, open: ul(1) },
      { close: 1, open: ol(1) },
    ]);
  });

  it("copes with a run that starts indented or skips a depth", () => {
    expect(plan([ol(1), ol(1), ol(3), ol(2)])).toEqual([
      { close: 0, open: ol(1) },
      { close: 0, open: null },
      { close: 0, open: ol(3) },
      { close: 1, open: ol(2) },
    ]);
  });

  it("returns nothing for no items", () => {
    expect(plan([])).toEqual([]);
  });
});

describe("planNestedLists items", () => {
  it("hands every item back with its step, in order", () => {
    const steps = planNestedLists(["a", "b"], () => ul(0));

    expect(steps.map(({ item }) => item)).toEqual(["a", "b"]);
  });
});
