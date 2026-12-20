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

// The editor marks up formatting with Quill class names that only mean something next to Quill's stylesheet.
// An email client never has that stylesheet, so everything here is rewritten to plain tags and inline styles.

import { type ListItemKind, planNestedLists } from "./nestedLists";
import { getIndentLevel, getQuillClassStyles } from "./quillClassStyles";

const ORDERED_LIST_STYLES = ["decimal", "lower-alpha", "lower-roman"];

const BLOCKQUOTE_STYLE = "border-left: 4px solid #ccc; margin: 5px 0; padding-left: 16px";
const CODE_BLOCK_STYLE =
  "background-color: #23241f; border-radius: 3px; color: #f8f8f2; margin: 5px 0; padding: 5px 10px; white-space: pre-wrap";
const INLINE_CODE_STYLE = "background-color: #f0f0f0; border-radius: 3px; font-size: 85%; padding: 2px 4px";

const forEachMatch = (root: Element, selector: string, action: (element: Element) => void): void => {
  for (const element of root.querySelectorAll(selector)) {
    action(element);
  }
};

const addStyles = (element: Element, styles: string[]): void => {
  if (styles.length === 0) {
    return;
  }

  const existing = element.getAttribute("style")?.trim().replace(/;$/, "");

  element.setAttribute("style", [existing, ...styles].filter(Boolean).join("; "));
};

const getListItemKind = (item: Element): ListItemKind => ({
  level: getIndentLevel(Array.from(item.classList)),
  tagName: item.getAttribute("data-list") === "ordered" ? "ol" : "ul",
});

const createList = (document: Document, { level, tagName }: ListItemKind): HTMLElement => {
  const list = document.createElement(tagName);

  if (tagName === "ol") {
    list.setAttribute("style", `list-style-type: ${ORDERED_LIST_STYLES[level % ORDERED_LIST_STYLES.length]}`);
  }

  return list;
};

// Quill keeps every list item flat in one <ol>, with the kind in data-list and the depth in a class
const rebuildList = (flatList: Element): void => {
  const fragment = flatList.ownerDocument.createDocumentFragment();
  const openLists: HTMLElement[] = [];

  const openList = (kind: ListItemKind): void => {
    const list = createList(flatList.ownerDocument, kind);

    (openLists.at(-1)?.lastElementChild ?? fragment).append(list);
    openLists.push(list);
  };

  for (const { close, item, open } of planNestedLists(Array.from(flatList.children), getListItemKind)) {
    openLists.splice(openLists.length - close);

    if (open) {
      openList(open);
    }

    item.removeAttribute("data-list");
    openLists.at(-1)?.append(item);
  }

  flatList.replaceWith(fragment);
};

const rebuildCodeBlock = (container: Element): void => {
  const pre = container.ownerDocument.createElement("pre");

  pre.setAttribute("style", CODE_BLOCK_STYLE);
  pre.textContent = Array.from(container.children, (line) => line.textContent ?? "").join("\n");
  container.replaceWith(pre);
};

const inlineClassStyles = (element: Element): void =>
  addStyles(element, getQuillClassStyles(Array.from(element.classList), element.localName === "li"));

const hasNothingToSend = (editorRoot: HTMLElement): boolean =>
  !editorRoot.textContent?.trim() && !editorRoot.querySelector("img, iframe");

/**
 * The editor's content as HTML an email client shows the same way the editor does.
 * Returns an empty string when the editor holds nothing to send.
 */
export const toEmailSafeHtml = (editorRoot: HTMLElement): string => {
  if (hasNothingToSend(editorRoot)) {
    return "";
  }

  const root = editorRoot.cloneNode(true) as HTMLElement;

  forEachMatch(root, ".ql-ui", (element) => element.remove());
  forEachMatch(root, ".ql-code-block-container", rebuildCodeBlock);
  forEachMatch(root, "[class]", inlineClassStyles);
  forEachMatch(root, "ol", rebuildList);
  forEachMatch(root, "[class]", (element) => element.removeAttribute("class"));
  forEachMatch(root, "blockquote", (element) => addStyles(element, [BLOCKQUOTE_STYLE]));
  forEachMatch(root, "code", (element) => addStyles(element, [INLINE_CODE_STYLE]));

  return root.innerHTML;
};
