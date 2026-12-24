import { parseJson } from "ziran";
import { isObject } from "ziran/json/json";
import {
  changed, changeLists, joinRows, keepLists, plain, put, readRow, rowsOf,
  sameContent, shownLists, type ListsState, type OldRows, type Row, type TaskRow,
} from "./records";
import { decodeLists, type Task, type TaskList } from "./model";

/** The list that is there before anything was written. */
function untouched(lists: TaskList[]): boolean {
  return (
    lists.length === 1 &&
    lists[0].id === "inbox" &&
    lists[0].name === "" &&
    lists[0].tasks.length === 0
  );
}

/** All lists as readable JSON, in their order. */
export function writeListsBackup(lists: TaskList[]): string {
  return (
    JSON.stringify(
      { version: 1, lists: untouched(lists) ? [] : lists },
      undefined,
      2,
    ) + "\n"
  );
}

export function readListsBackup(text: string): TaskList[] | undefined {
  return decodeLists(text);
}

export function countLists(lists: TaskList[]) {
  return {
    lists: untouched(lists) ? 0 : lists.length,
    tasks: lists.reduce((count, list) => count + list.tasks.length, 0),
  };
}

function missing<T extends { id: string }>(from: T[], here: T[]): T[] {
  const known = new Set(here.map((item) => item.id));
  return from.filter((item) => !known.has(item.id) && known.add(item.id));
}

/** Adds what is missing here. Lists carry no times, so what is here stays as it is. */
export function mergeLists(here: TaskList[], from: TaskList[]) {
  const lists = untouched(here) && from.length ? [] : here;
  // A task has one account-wide id, including after a move to another list.
  const known = new Set(
    lists.flatMap((list) => list.tasks.map((item) => item.id)),
  );
  const newTasks = (items: Task[]) =>
    items.filter((item) => !known.has(item.id) && known.add(item.id));
  let added = 0;
  const merged = lists.map((list): TaskList => {
    const other = from.find((item) => item.id === list.id);
    const tasks: Task[] = other ? newTasks(other.tasks) : [];
    added += tasks.length;
    return tasks.length ? { ...list, tasks: [...list.tasks, ...tasks] } : list;
  });
  for (const list of missing(from, lists)) {
    const tasks = newTasks(list.tasks);
    added += 1 + tasks.length;
    merged.push({ ...list, tasks });
  }
  return { lists: added ? merged : here, added };
}

/** Version 1 has visible lists only. Version 2 carries the clocks of live records. */
export type { OldRows } from "./records";
export type ListsBackup = TaskList[] | OldRows;

export function writeListsArchive(state: ListsState): string {
  const live = (rows: Map<string, Row>) =>
    [...rows.values()].filter((row) => !row.deleted_at).map(plain);
  return JSON.stringify({ version: 2, lists: live(state.lists), tasks: live(rowsOf(state, true)) });
}

export function readListsArchive(text: string): ListsBackup | undefined {
  const root = parseJson(text).value;
  if (!isObject(root) || root.version !== 2) return decodeLists(text);
  if (!Array.isArray(root.lists) || !Array.isArray(root.tasks)) return undefined;
  const result: OldRows = { lists: [], tasks: [] };
  for (const task of [false, true]) {
    const seen = new Set<string>();
    for (const item of task ? root.tasks : root.lists) {
      if (!isObject(item) || item.deleted_at !== 0 || typeof item.sort_order !== "number" ||
          (task && (typeof item.comment !== "string" || typeof item.done !== "boolean")))
        return undefined;
      const row = readRow(item, task, item.updated_at as number, 0);
      if (!row || seen.has(row.id)) return undefined;
      seen.add(row.id);
      if (task) result.tasks.push(plain(row) as TaskRow);
      else result.lists.push(plain(row));
    }
  }
  return result;
}

export function listsInBackup(from: ListsBackup) {
  return Array.isArray(from) ? countLists(from) : { lists: from.lists.length, tasks: from.tasks.length };
}

/** Preview and apply use the same merge on a detached set of immutable rows. */
export function planLists(state: ListsState, from: ListsBackup, restore: boolean, now: number) {
  const next: ListsState = { ...state, lists: new Map(state.lists), tasks: new Map(state.tasks) };
  let deleted = 0, added = 0;
  if (Array.isArray(from)) {
    const visible: TaskList[] = [];
    for (const entry of from) {
      const gone = !!state.lists.get(entry.id)?.deleted_at;
      if (gone) deleted++;
      const tasks = entry.tasks.filter((task) => {
        if (!state.tasks.get(task.id)?.deleted_at) return true;
        deleted++;
        return restore;
      });
      if (!gone || restore) visible.push({ ...entry, tasks });
    }
    const here = shownLists(state);
    const merged = mergeLists(here, visible);
    if (merged.added) changeLists(next, here, merged.lists, now);
    return { next, deleted, added: merged.added };
  }
  for (const task of [false, true]) {
    for (const row of task ? from.tasks : from.lists) {
      const old = rowsOf(next, task).get(row.id);
      let value: Row = row;
      if (old && old.deleted_at && old.updated_at >= row.updated_at) {
        deleted++;
        if (!restore) continue;
        value = changed(row, {}, Math.max(now, old.updated_at + 1), 0);
      } else if (old) {
        value = joinRows(plain(old), row);
        if (value.updated_at === old.updated_at && !old.deleted_at && sameContent(value, old)) continue;
      }
      if (task && next.lists.get((row as TaskRow).list_id)?.deleted_at) continue;
      put(next, task, value);
      added++;
    }
  }
  keepLists(next, now);
  return { next, deleted, added };
}
