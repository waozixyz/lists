import { parseJson } from "ziran";
import { isObject } from "ziran/json/json";
import { formatUtc } from "ziran/time/utc";
import type { RemoteWrite } from "ziran/sync/inbox";
import { decodeLists, type Task, type TaskList } from "./model";

// The two collections and their fields are those of Breeze 2.1, which reads and writes
// them too.
export const listCollection = "private.inbe.v1.elist-lists";
export const taskCollection = "private.inbe.v1.elist-items";

/** A list or a task, with the fields other versions gave it. All times are seconds. */
export interface Row {
  [field: string]: unknown;
  id: string;
  title: string;
  sort_order: number;
  updated_at: number;
  /** When it was deleted, else 0. A deleted one stays, so that it doesn't return from
      another device. */
  deleted_at: number;
  /** When each field changed, see Times. */
  times?: string;
  /** Set while the account doesn't have this state yet. The lowest is sent first. */
  waits?: number;
  /** What the account has instead, as far as this device knows. */
  base?: string;
}

export interface TaskRow extends Row {
  list_id: string;
  comment: string;
  done: boolean;
}

/** The rows of the Breeze before this app, also the deleted ones. */
export interface OldRows {
  lists: Row[];
  tasks: TaskRow[];
}

export interface ListsState {
  lists: Map<string, Row>;
  tasks: Map<string, TaskRow>;
  /** Up to which version of which node everything is here. */
  server?: { node: string; version: number };
  /** The next value of waits. */
  next: number;
}

// When each field of a record last changed, as {"at": time of the record, "rest": time
// of all fields not named, field: time}, like in Habits. Two devices that change
// different fields at the same time both keep their change. An older app leaves "at"
// behind; then every field that isn't as before counts as changed with the record.
type Times = Record<string, number>;

const ownFields = ["id", "updated_at", "deleted_at", "times", "waits", "base"];

/** The list that is there before anything was written. */
const inbox = "inbox";

export function emptyState(): ListsState {
  return { lists: new Map<string, Row>(), tasks: new Map<string, TaskRow>(), next: 1 };
}

function readTimes(row: Row, base?: Row): Times {
  const parsed = row.times === undefined ? undefined : parseJson(row.times).value;
  if (
    !isObject(parsed) ||
    parsed.at !== row.updated_at ||
    typeof parsed.rest !== "number"
  ) {
    const times: Times = { at: row.updated_at, rest: row.updated_at };
    if (base !== undefined) {
      const before = readTimes(base);
      for (const name of names(row, base)) {
        if (text(row[name]) === text(base[name])) {
          times[name] = timeOf(before, name);
        }
      }
    }
    return times;
  }
  const times: Times = {};
  for (const name of Object.keys(parsed)) {
    const time: unknown = parsed[name];
    if (typeof time === "number") {
      times[name] = time;
    }
  }
  return times;
}

function timeOf(times: Times, name: string): number {
  return times[name] ?? times.rest;
}

/** ROW with other FIELDS, as a change of STAMP. */
export function changed<T extends Row>(
  row: T,
  fields: Record<string, unknown>,
  stamp: number,
  deleted: number,
): T {
  const times = readTimes(row);
  for (const name of Object.keys(fields)) {
    times[name] = stamp;
  }
  times.at = stamp;
  return {
    ...row,
    ...fields,
    updated_at: stamp,
    deleted_at: deleted,
    times: JSON.stringify(times),
  } as unknown as T;
}

function names(first: Row, second: Row): string[] {
  return [...new Set([...Object.keys(first), ...Object.keys(second)])].filter(
    (name) => !ownFields.includes(name),
  );
}

function text(value: unknown): string {
  return value === undefined ? "" : JSON.stringify(value);
}

function sameRow(first: Row, second: Row): boolean {
  if (
    first.updated_at !== second.updated_at ||
    first.deleted_at > 0 !== second.deleted_at > 0
  ) {
    return false;
  }
  // A deletion comes without the content.
  return first.deleted_at > 0 || sameContent(first, second);
}

export function sameContent(first: Row, second: Row): boolean {
  return names(first, second).every((name) => text(first[name]) === text(second[name]));
}

/** What is left of two versions of the same record: one of them or a new one, the same
    on every device. A deletion and a change follow the clock. */
export function joinRows<T extends Row>(here: T, there: T): T {
  if (here.deleted_at > 0 || there.deleted_at > 0) {
    if (
      here.updated_at > there.updated_at ||
      (here.updated_at === there.updated_at && here.deleted_at > 0)
    ) {
      return here;
    }
    // The content is kept to bring it back.
    return there.deleted_at > 0
      ? changed(here, {}, there.updated_at, there.deleted_at)
      : there;
  }
  const mine = readTimes(here),
    theirs = readTimes(there, readBase(here)),
    later = here.updated_at > there.updated_at;
  const differ = names(here, there).filter(
    (name) => text(here[name]) !== text(there[name]),
  );
  const kept = differ.filter((name) => {
    const own = timeOf(mine, name),
      other = timeOf(theirs, name);
    return own > other || (own === other && text(here[name]) > text(there[name]));
  });
  // Even an unchanged value can have a newer clock (an edit and a revert).
  // Keep it so an intermediate version cannot undo that revert on a later pull.
  const fields = names(here, there);
  if (!kept.length && !later &&
      fields.every((name) => timeOf(theirs, name) >= timeOf(mine, name))) {
    if (here.base !== undefined && there.times === undefined) {
      return { ...there, times: JSON.stringify(theirs) } as unknown as T;
    }
    return there;
  }
  if (kept.length === differ.length && later &&
      fields.every((name) => timeOf(mine, name) >= timeOf(theirs, name))) return here;
  const result: Record<string, unknown> = { ...there };
  const times: Times = {
    at: Math.max(mine.at, theirs.at) + 1,
    rest: Math.min(mine.rest, theirs.rest),
  };
  for (const name of names(here, there)) {
    times[name] = Math.max(timeOf(mine, name), timeOf(theirs, name));
  }
  for (const name of kept) {
    if (here[name] === undefined) {
      delete result[name];
    } else {
      result[name] = here[name];
    }
  }
  result.updated_at = times.at;
  result.times = JSON.stringify(times);
  return result as unknown as T;
}

function readBase(row: Row): Row | undefined {
  const base = row.base === undefined ? undefined : parseJson(row.base).value;
  return isObject(base) ? (base as Row) : undefined;
}

/** The row without what is only for this device. */
export function plain(row: Row): Row {
  const result = { ...row };
  delete result.waits;
  delete result.base;
  return result;
}

export function rowsOf(state: ListsState, task: boolean): Map<string, Row> {
  return task ? (state.tasks as unknown as Map<string, Row>) : state.lists;
}

/** Keeps what was changed here, for the account to get. */
export function put(state: ListsState, task: boolean, row: Row) {
  const rows = rowsOf(state, task),
    before = rows.get(row.id);
  const next: Row = { ...plain(row), waits: state.next++ };
  const base =
    before === undefined || before.waits !== undefined
      ? before?.base
      : JSON.stringify(before);
  if (base !== undefined) {
    next.base = base;
  }
  rows.set(row.id, next);
}

/** Joins the version the account has. What it doesn't have after that waits. */
export function takeRow(state: ListsState, task: boolean, there: Row) {
  const rows = rowsOf(state, task),
    here = rows.get(there.id);
  const both = here === undefined ? there : joinRows(here, there);
  if (sameRow(both, there)) {
    rows.set(there.id, plain(both));
    return;
  }
  const own = both === here ? here.waits : undefined;
  const next: Row = { ...plain(both), waits: own ?? state.next++ };
  if (there.deleted_at === 0) {
    next.base = JSON.stringify(plain(there));
  }
  rows.set(there.id, next);
}

/** Joins what another window or process stored. */
export function joinStates(state: ListsState, other: ListsState) {
  state.next = Math.max(state.next, other.next);
  for (const task of [false, true]) {
    const rows = rowsOf(state, task);
    for (const there of rowsOf(other, task).values()) {
      const here = rows.get(there.id);
      const both = here === undefined ? there : joinRows(here, there);
      if (sameRow(both, there)) {
        rows.set(there.id, { ...there, ...plain(both) });
      } else if (both !== here) {
        put(state, task, both);
      }
    }
  }
  keepLists(state, 0);
  if (state.server?.node !== other.server?.node) {
    delete state.server;
  } else if (state.server !== undefined && other.server !== undefined) {
    state.server = {
      node: state.server.node,
      version: Math.min(state.server.version, other.server.version),
    };
  }
}

/** A list that was deleted while a task of it was added or changed elsewhere returns
    with that task. */
export function keepLists(state: ListsState, now: number) {
  for (const task of state.tasks.values()) {
    const list = state.lists.get(task.list_id);
    if (
      task.deleted_at === 0 &&
      list !== undefined &&
      list.deleted_at > 0 &&
      (list.title !== "" || list.id === inbox)
    ) {
      bringBack(state, false, list, now);
    }
  }
}

function bringBack(state: ListsState, task: boolean, row: Row, now: number) {
  put(state, task, changed(row, {}, Math.max(now, row.updated_at + 1), 0));
}

export function bringBackRows(
  state: ListsState,
  lists: string[],
  tasks: string[],
  now: number,
) {
  for (const id of lists) {
    const row = state.lists.get(id);
    if (row !== undefined && row.deleted_at > 0) {
      bringBack(state, false, row, now);
    }
  }
  for (const id of tasks) {
    const row = state.tasks.get(id);
    if (row !== undefined && row.deleted_at > 0) {
      bringBack(state, true, row, now);
    }
  }
  keepLists(state, now);
}

function inOrder<T extends Row>(rows: T[]): T[] {
  return rows.sort((first, second) =>
    follows(second, first) ? -1 : follows(first, second) ? 1 : 0,
  );
}

function follows(row: Row, previous: Row): boolean {
  return (
    row.sort_order > previous.sort_order ||
    (row.sort_order === previous.sort_order && row.id > previous.id)
  );
}

/** A field edit keeps the current ordering. Keep the unaffected lists and
    take a snapshot of changed tasks so later draft edits cannot alter it. */
export function taskFieldView(shown: TaskList[], next: TaskList[]): TaskList[] | undefined {
  if (shown.length !== next.length) return undefined;
  const view = shown.slice();
  for (let i = 0; i < shown.length; i++) {
    const before = shown[i], after = next[i];
    if (before.id !== after.id || before.name !== after.name) return undefined;
    if (before.tasks === after.tasks) continue;
    if (before.tasks.length !== after.tasks.length) return undefined;
    const tasks: Task[] = [];
    for (let j = 0; j < before.tasks.length; j++) {
      const task = after.tasks[j];
      if (task.id !== before.tasks[j].id) return undefined;
      tasks.push(task === before.tasks[j] ? task : {
        id: task.id, title: task.title, note: task.note, done: task.done,
      });
    }
    view[i] = { id: before.id, name: before.name, tasks };
  }
  return view;
}

/** What is on screen: the lists and tasks that aren't deleted, in their order. */
export function shownLists(state: ListsState): TaskList[] {
  const tasks = new Map<string, TaskRow[]>();
  for (const row of state.tasks.values()) {
    if (row.deleted_at === 0) {
      const others = tasks.get(row.list_id);
      if (others === undefined) {
        tasks.set(row.list_id, [row]);
      } else {
        others.push(row);
      }
    }
  }
  const rows = inOrder([...state.lists.values()].filter((row) => row.deleted_at === 0));
  const lists = rows.map((row): TaskList => list(row.id, row.title, tasks));
  // Tasks whose list hasn't arrived, or was deleted before this device knew its name.
  for (const id of [...tasks.keys()].sort()) {
    const row = state.lists.get(id);
    if (row === undefined || row.deleted_at > 0) {
      lists.push(list(id, "", tasks));
    }
  }
  return lists.length > 0 ? lists : [{ id: inbox, name: "", tasks: [] }];
}

function list(id: string, name: string, tasks: Map<string, TaskRow[]>): TaskList {
  return {
    id,
    name,
    tasks: inOrder(tasks.get(id) ?? []).map((row): Task => ({
      id: row.id,
      title: row.title,
      note: row.comment,
      done: row.done,
    })),
  };
}

export function isUntouched(entry: TaskList): boolean {
  return entry.id === inbox && entry.name === "" && entry.tasks.length === 0;
}

function set(
  state: ListsState,
  task: boolean,
  id: string,
  fields: Record<string, unknown>,
  now: number,
) {
  const row = rowsOf(state, task).get(id);
  if (row === undefined) {
    const first = { id, ...fields, updated_at: now, deleted_at: 0 } as unknown as Row;
    if (!task && id === inbox && fields.title === "") {
      // Every device makes this one by itself, so a name given elsewhere is newer.
      first.times = JSON.stringify({ at: now, rest: 1 });
    }
    put(state, task, first);
    return;
  }
  const other: Record<string, unknown> = {};
  for (const name of Object.keys(fields)) {
    if (row[name] !== fields[name]) {
      other[name] = fields[name];
    }
  }
  if (row.deleted_at > 0 || Object.keys(other).length > 0) {
    put(state, task, changed(row, other, Math.max(now, row.updated_at + 1), 0));
  }
}

/** The place of a row that comes after LAST. It keeps its own where that fits. */
function place(row: Row | undefined, id: string, last: Row | undefined): Row {
  const own = { id, sort_order: row?.sort_order ?? 0 } as Row;
  if (last === undefined) {
    return own;
  }
  return row !== undefined && follows(own, last)
    ? own
    : ({ id, sort_order: last.sort_order + 1 } as Row);
}

/** Turns SHOWN, which came from the state, into NEXT. What is missing in NEXT gets
    deleted at REMOVED. */
export function changeLists(
  state: ListsState,
  shown: TaskList[],
  next: TaskList[],
  now: number,
  removed = now,
) {
  const before = new Map<string, TaskList>();
  for (const entry of shown) {
    before.set(entry.id, entry);
  }
  let last: Row | undefined;
  for (const entry of next) {
    const row = state.lists.get(entry.id),
      known = before.get(entry.id),
      gone = row === undefined || row.deleted_at > 0;
    if (gone && isUntouched(entry)) {
      continue;
    }
    // Without a record of its own there is nothing to write until it gets a name.
    if (gone && entry.id !== inbox && known !== undefined && known.name === entry.name) {
      continue;
    }
    last = place(row, entry.id, last);
    const { sort_order } = last;
    set(state, false, entry.id, { title: entry.name, sort_order }, now);
  }
  const kept = new Set<string>();
  const unchanged = new Set<string>();
  for (const entry of next) {
    // The editor replaces only the affected task arrays. A move replaces
    // both ends, so the kept/deleted comparison can skip untouched lists.
    if (before.get(entry.id)?.tasks === entry.tasks) {
      unchanged.add(entry.id);
      continue;
    }
    last = undefined;
    for (const task of entry.tasks) {
      kept.add(task.id);
      last = place(state.tasks.get(task.id), task.id, last);
      set(
        state,
        true,
        task.id,
        {
          list_id: entry.id,
          title: task.title,
          comment: task.note,
          done: task.done,
          sort_order: last.sort_order,
        },
        now,
      );
    }
  }
  // Tasks go before their list, so that another device never finds one without it.
  for (const entry of shown) {
    if (unchanged.has(entry.id)) continue;
    for (const task of entry.tasks) {
      if (!kept.has(task.id)) {
        remove(state, true, task.id, removed);
      }
    }
  }
  for (const entry of shown) {
    if (!next.some((other) => other.id === entry.id)) {
      remove(state, false, entry.id, removed);
    }
  }
}

function remove(state: ListsState, task: boolean, id: string, now: number) {
  const row = rowsOf(state, task).get(id);
  if (row !== undefined && row.deleted_at === 0) {
    const stamp = Math.max(now, row.updated_at + 1);
    put(state, task, changed(row, {}, stamp, stamp));
  }
}

/** Everything goes to a node that is new to this device. */
export function waitAll(state: ListsState) {
  const queue = (task: boolean, deleted: boolean) => {
    const rows = rowsOf(state, task);
    for (const row of [...rows.values()]) {
      if (row.deleted_at > 0 === deleted && row.waits === undefined) {
        rows.set(row.id, { ...row, waits: state.next++ });
      }
    }
  };
  queue(false, false);
  queue(true, false);
  queue(true, true);
  queue(false, true);
}

/** Records from the lists of a version without any. OLD are the rows of the Breeze
    before it: what is still like there keeps its time, what is missing was deleted
    since, and everything else counts as changed now. */
export function takeOver(
  lists: TaskList[] | undefined,
  old: OldRows,
  now: number,
): ListsState {
  const state = emptyState();
  for (const row of old.lists) {
    state.lists.set(row.id, row.id === inbox && !row.title && !row.times
      ? { ...row, times: JSON.stringify({ at: row.updated_at, rest: row.updated_at, title: 0 }) }
      : row);
  }
  for (const row of old.tasks) {
    state.tasks.set(row.id, row);
  }
  if (lists !== undefined) {
    changeLists(state, shownLists(state), distinct(lists), now, 0);
  }
  keepLists(state, now);
  return state;
}

/** Earlier versions never checked that an id is used once. */
function distinct(lists: TaskList[]): TaskList[] {
  // First starts on two devices must assign the same ids to duplicate occurrences.
  function unique(ids: string[]) {
    const reserved = new Set(ids);
    const used = new Set<string>();
    const counts = new Map<string, number>();
    return (id: string) => {
      let key = id;
      let n = counts.get(id) ?? 0;
      while (used.has(key) || (key !== id && reserved.has(key))) {
        const suffix = ":duplicate:" + (++n);
        key = id.slice(0, 160 - suffix.length) + suffix;
      }
      counts.set(id, n);
      used.add(key);
      return key;
    };
  }
  const listId = unique(lists.map((entry) => entry.id));
  const taskId = unique(lists.flatMap((entry) => entry.tasks.map((task) => task.id)));
  return lists.map((entry): TaskList => ({
    id: listId(entry.id),
    name: entry.name,
    tasks: entry.tasks.map((task): Task => ({ ...task, id: taskId(task.id) })),
  }));
}

function whole(value: unknown): value is number {
  return typeof value === "number" && Math.floor(value) === value && value >= 0;
}

/** A row out of a record or a file, or undefined where it isn't one. */
export function readRow(
  value: unknown,
  task: boolean,
  updated: number,
  deleted: number,
): Row | undefined {
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    value.id === "" ||
    typeof value.title !== "string" ||
    !whole(updated) ||
    updated === 0 ||
    !whole(deleted) ||
    // Whoever has only heard of a deletion doesn't know the list.
    (task && (typeof value.list_id !== "string" || (value.list_id === "" && !deleted)))
  ) {
    return undefined;
  }
  const order: unknown = value.sort_order;
  const row: Row = {
    ...value,
    id: value.id,
    title: value.title,
    sort_order: typeof order === "number" ? Math.trunc(order) : 0,
    updated_at: updated,
    deleted_at: deleted,
  };
  if (typeof value.times !== "string") {
    delete row.times;
  }
  if (typeof value.waits !== "number") {
    delete row.waits;
  }
  if (typeof value.base !== "string") {
    delete row.base;
  }
  if (task) {
    row.comment = typeof value.comment === "string" ? value.comment : "";
    row.done = value.done === true || value.done === 1;
  }
  return row;
}

/** A record from the account. A deleted one comes without its content. */
export function remoteRow(remote: RemoteWrite): Row | undefined {
  const task = remote.collection === taskCollection,
    updated = Math.floor(remote.updated_at / 1000);
  if (remote.deleted_at > 0) {
    const bare: Row = {
      id: remote.id,
      title: "",
      sort_order: 0,
      updated_at: updated,
      deleted_at: remote.deleted_at,
    };
    return task ? { ...bare, list_id: "", comment: "", done: false } : bare;
  }
  const row = readRow(parseJson(remote.document).value, task, updated, 0);
  return row === undefined || row.id !== remote.id ? undefined : plain(row);
}

export function rowDocument(row: Row): string {
  return JSON.stringify({
    ...plain(row),
    updated_at: formatUtc(row.updated_at * 1000),
  });
}

export function writeState(state: ListsState): string {
  return JSON.stringify({
    version: 2,
    next: state.next,
    server: state.server,
    lists: [...state.lists.values()],
    tasks: [...state.tasks.values()],
  });
}

function readRows(value: unknown, task: boolean): Map<string, Row> | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows = new Map<string, Row>();
  for (const entry of value) {
    const row = isObject(entry)
      ? readRow(entry, task, entry.updated_at as number, entry.deleted_at as number)
      : undefined;
    if (row === undefined || rows.has(row.id)) {
      return undefined;
    }
    rows.set(row.id, row);
  }
  return rows;
}

/** The stored state, the lists of a version without records, or undefined for a damaged
    document. */
export function readState(
  document: string,
): { state: ListsState } | { before: TaskList[] } | undefined {
  const root = parseJson(document).value;
  if (!isObject(root) || root.version !== 2) {
    const before = decodeLists(document);
    return before === undefined ? undefined : { before };
  }
  const lists = readRows(root.lists, false),
    tasks = readRows(root.tasks, true);
  if (lists === undefined || tasks === undefined || !whole(root.next)) {
    return undefined;
  }
  const state: ListsState = {
    lists,
    tasks: tasks as unknown as Map<string, TaskRow>,
    next: root.next,
  };
  const server: unknown = root.server;
  if (isObject(server) && typeof server.node === "string" && whole(server.version)) {
    state.server = { node: server.node, version: server.version };
  }
  return { state };
}
