/*******************************************************************************
 * NFL Confidence Pool FE - the frontend implementation of an NFL confidence pool.
 * Copyright (C) 2015-present Brian Duffey
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see {http://www.gnu.org/licenses/}.
 * Home: https://asitewithnoname.com/
 */

export type ListItemKind = {
  level: number;
  tagName: "ol" | "ul";
};

type ListStep<TItem> = {
  /** How many of the lists still open are finished before this item */
  close: number;
  item: TItem;
  /** The list to start for this item, inside the last item of the innermost list left open */
  open: ListItemKind | null;
};

/**
 * Turns a flat run of list items, each with a depth and a kind, into the steps that build properly nested lists.
 * An item joins the innermost open list when that list has its depth and kind; otherwise deeper lists (and a list
 * of the other kind at the same depth) are closed and a new list is opened for it.
 */
export const planNestedLists = <TItem>(items: TItem[], getKind: (item: TItem) => ListItemKind): ListStep<TItem>[] => {
  const openLists: ListItemKind[] = [];

  return items.map((item) => {
    const kind = getKind(item);
    const keep = openLists.findLastIndex((list) => list.level <= kind.level) + 1;
    const innermost = openLists[keep - 1];
    const isSameList = innermost?.level === kind.level && innermost.tagName === kind.tagName;
    const isOtherKindAtSameLevel = innermost?.level === kind.level && !isSameList;
    const kept = isOtherKindAtSameLevel ? keep - 1 : keep;
    const close = openLists.length - kept;

    openLists.length = kept;

    if (isSameList) {
      return { close, item, open: null };
    }

    openLists.push(kind);

    return { close, item, open: kind };
  });
};
