// Pure state & formatting helpers for single-file Find & Replace (DESIGN.md「状态机清单」#10).
import type { EditorSearch, EditorSearchResult } from "nsh/base";
import type { LoadedFile } from "./workspace";

export type FindBarMode = "find" | "replace";

export interface FindRequest {
  mode: FindBarMode;
  seq: number;
}

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export const DEFAULT_FIND_OPTIONS: FindOptions = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
};

export const EMPTY_SEARCH_RESULT: EditorSearchResult = {
  count: 0,
  current: null,
  error: null,
};

export interface FindStatus {
  countLabel: string;
  invalid: boolean;
  errorMessage: string | null;
  hasMatches: boolean;
}

/** Build the `Editor.search` payload, or `undefined` when the query is empty. */
export function toEditorSearch(query: string, options: FindOptions): EditorSearch | undefined {
  if (query.length === 0) return undefined;
  return {
    query,
    caseSensitive: options.caseSensitive,
    wholeWord: options.wholeWord,
    regex: options.regex,
  };
}

function formatMatchCount(count: number, current: number | null | undefined): string {
  const total = count >= 10_000 ? "10,000+" : String(count);
  if (current != null) return `${current + 1} of ${total}`;
  return count === 1 ? "1 match" : `${total} matches`;
}

/** Summarize the current search query and native match result for the Find bar UI. */
export function describeFindStatus(query: string, result: EditorSearchResult): FindStatus {
  if (query.length === 0) {
    return { countLabel: "", invalid: false, errorMessage: null, hasMatches: false };
  }
  if (result.error) {
    return { countLabel: "Invalid regex", invalid: true, errorMessage: result.error, hasMatches: false };
  }
  if (result.count <= 0) {
    return { countLabel: "No results", invalid: false, errorMessage: null, hasMatches: false };
  }
  return {
    countLabel: formatMatchCount(result.count, result.current),
    invalid: false,
    errorMessage: null,
    hasMatches: true,
  };
}

/** Whether the active file can safely accept in-buffer replacements (excludes read-only/partial/non-UTF-8). */
export function canReplaceInFile(file: LoadedFile | undefined): boolean {
  return !!file && file.readOnly === null;
}

/**
 * `EditorRef.replace` acts on the match under the primary selection; when matches exist
 * without an active match selected, step to the first/next match before replacing.
 */
export function shouldAdvanceBeforeReplace(result: EditorSearchResult): boolean {
  return !result.error && result.count > 0 && result.current == null;
}
