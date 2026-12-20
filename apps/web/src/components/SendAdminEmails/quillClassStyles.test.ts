import { describe, expect, it } from "vitest";

import { getIndentLevel, getQuillClassStyles } from "./quillClassStyles";

describe("getIndentLevel", () => {
  it("reads the depth from the indent class and defaults to zero", () => {
    expect(getIndentLevel(["ql-align-center", "ql-indent-3"])).toBe(3);
    expect(getIndentLevel(["ql-align-center"])).toBe(0);
    expect(getIndentLevel([])).toBe(0);
  });
});

describe("getQuillClassStyles", () => {
  it("gives every formatting class the inline style Quill's stylesheet gives it", () => {
    expect(getQuillClassStyles(["ql-align-center"], false)).toEqual(["text-align: center"]);
    expect(getQuillClassStyles(["ql-align-right", "ql-direction-rtl"], false)).toEqual([
      "text-align: right",
      "direction: rtl",
    ]);
    expect(getQuillClassStyles(["ql-size-small"], false)).toEqual(["font-size: 0.75em"]);
    expect(getQuillClassStyles(["ql-size-large"], false)).toEqual(["font-size: 1.5em"]);
    expect(getQuillClassStyles(["ql-size-huge"], false)).toEqual(["font-size: 2.5em"]);
    expect(getQuillClassStyles(["ql-font-serif"], false)).toEqual(["font-family: Georgia, Times New Roman, serif"]);
    expect(getQuillClassStyles(["ql-font-monospace"], false)).toEqual(["font-family: Monaco, Courier New, monospace"]);
  });

  it("indents a paragraph with padding but leaves a list item to its nested list", () => {
    expect(getQuillClassStyles(["ql-indent-2"], false)).toEqual(["padding-left: 6em"]);
    expect(getQuillClassStyles(["ql-indent-2", "ql-align-center"], true)).toEqual(["text-align: center"]);
  });

  it("ignores class names and values it does not know", () => {
    expect(getQuillClassStyles(["ql-align-sideways", "ql-size-gigantic", "ql-font-comic", "other"], false)).toEqual([]);
  });

  it("never emits a double quote, which would end the style attribute early", () => {
    const everything = ["center", "justify", "right"]
      .map((value) => `ql-align-${value}`)
      .concat(["ql-font-serif", "ql-font-monospace", "ql-size-small", "ql-size-large", "ql-size-huge", "ql-indent-9"]);

    expect(getQuillClassStyles(everything, false).join("; ")).not.toContain('"');
  });
});
