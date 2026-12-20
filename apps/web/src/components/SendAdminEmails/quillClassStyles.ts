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

// What Quill's stylesheet gives each formatting class name, as inline CSS an email client understands.

const ALIGNMENTS = new Set(["center", "justify", "right"]);

const FONT_FAMILIES: Record<string, string> = {
  monospace: "Monaco, Courier New, monospace",
  serif: "Georgia, Times New Roman, serif",
};

const FONT_SIZES: Record<string, string> = {
  huge: "2.5em",
  large: "1.5em",
  small: "0.75em",
};

export const getIndentLevel = (classNames: string[]): number => {
  for (const className of classNames) {
    const match = /^ql-indent-(\d)$/.exec(className);

    if (match) {
      return Number(match[1]);
    }
  }

  return 0;
};

/**
 * Inline CSS declarations equal to what Quill's stylesheet gives these class names in the editor.
 * List items are indented by nesting their lists instead, so their indent class adds no padding.
 */
export const getQuillClassStyles = (classNames: string[], isListItem: boolean): string[] => {
  const styles: string[] = [];

  for (const className of classNames) {
    const [, kind, value] = /^ql-(align|direction|font|size)-(.+)$/.exec(className) ?? [];

    if (kind === "align" && value && ALIGNMENTS.has(value)) {
      styles.push(`text-align: ${value}`);
    } else if (kind === "direction" && value === "rtl") {
      styles.push("direction: rtl");
    } else if (kind === "font" && value && FONT_FAMILIES[value]) {
      styles.push(`font-family: ${FONT_FAMILIES[value]}`);
    } else if (kind === "size" && value && FONT_SIZES[value]) {
      styles.push(`font-size: ${FONT_SIZES[value]}`);
    }
  }

  const indentLevel = getIndentLevel(classNames);

  if (indentLevel > 0 && !isListItem) {
    styles.push(`padding-left: ${indentLevel * 3}em`);
  }

  return styles;
};
