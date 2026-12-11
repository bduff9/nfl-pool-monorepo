import type { Route } from "next";

import { withWeek } from "@/lib/weekSearchParams";

type HeadToHeadAccess = { type: "allowed" } | { type: "not-ready" } | { to: Route; type: "redirect" };

// Same rule as View All Picks: other players' picks stay hidden until the week has results and the viewer has
// submitted their own. Rankings come first so a week with no results never exposes picks, whatever the URL says.
export const getHeadToHeadAccess = (hasSubmitted: boolean, rankingsCount: number, week: number): HeadToHeadAccess => {
  if (rankingsCount === 0) {
    return { type: "not-ready" };
  }

  if (!hasSubmitted) {
    return { to: withWeek("/picks/set", week), type: "redirect" };
  }

  return { type: "allowed" };
};
