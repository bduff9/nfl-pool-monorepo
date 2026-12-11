import { describe, expect, it } from "vitest";

import { getHeadToHeadAccess } from "./headToHeadAccess";

describe("getHeadToHeadAccess", () => {
  it("shows the not-ready state when the week has no rankings, even for a user who has submitted", () => {
    expect(getHeadToHeadAccess(true, 0, 3)).toEqual({ type: "not-ready" });
  });

  it("checks rankings before submission", () => {
    expect(getHeadToHeadAccess(false, 0, 3)).toEqual({ type: "not-ready" });
  });

  it("sends users who have not submitted to the picks page", () => {
    expect(getHeadToHeadAccess(false, 5, 3)).toEqual({ to: "/picks/set?week=3", type: "redirect" });
  });

  it("allows submitted users when the week has rankings", () => {
    expect(getHeadToHeadAccess(true, 2, 3)).toEqual({ type: "allowed" });
  });
});
