import { describe, expect, it } from "vitest";

import { getPreviewAvailability, getVisiblePreview } from "./previewAvailability";

// Characterization of the original rule: canPreview = html || subject || text
const legacy = (body: string, preview: string, subject: string): boolean =>
  Boolean(body && subject && preview) || Boolean(subject) || Boolean(body);

describe("getPreviewAvailability", () => {
  it("matches the original rule for every combination of filled fields", () => {
    for (const body of ["", "b"]) {
      for (const preview of ["", "p"]) {
        for (const subject of ["", "s"]) {
          const result = getPreviewAvailability({ body, preview, subject });

          expect(result.canPreview).toBe(legacy(body, preview, subject));
          expect(result.canPreviewHtml).toBe(Boolean(body && subject && preview));
          expect(result.canPreviewSubject).toBe(Boolean(subject));
          expect(result.canPreviewText).toBe(Boolean(body));
        }
      }
    }
  });

  it("cannot preview when everything is empty or only the preview text is set", () => {
    expect(getPreviewAvailability({ body: "", preview: "", subject: "" }).canPreview).toBe(false);
    expect(getPreviewAvailability({ body: "", preview: "p", subject: "" }).canPreview).toBe(false);
  });
});

describe("getVisiblePreview", () => {
  const content = { html: "<p>h</p>", recipientNote: "note", subject: "s", text: "t" };

  it("shows everything when every field is filled", () => {
    expect(getVisiblePreview(content, { body: "b", preview: "p", subject: "s" })).toEqual(content);
  });

  it("hides the email and its recipient note once a field it needs is emptied", () => {
    expect(getVisiblePreview(content, { body: "b", preview: "", subject: "s" })).toEqual({
      ...content,
      html: "",
      recipientNote: "",
    });
  });

  it("hides the subject without a subject and the text without a body", () => {
    expect(getVisiblePreview(content, { body: "", preview: "p", subject: "" })).toEqual({
      html: "",
      recipientNote: "",
      subject: "",
      text: "",
    });
  });
});
