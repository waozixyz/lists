import type {
  DocumentStorage,
  DocumentVersion,
  DocumentWrite,
} from "ziran/storage/documents";
import { createInbox, type Page } from "ziran/sync/inbox";
import { byteLength } from "ziran/text/utf8";
import { now } from "ziran/time/time";
import { validId } from "waozi/entity/inbe-cursor";
import type { AccountSyncStore, Exchange, Upload } from "waozi/entity/inbe-sync";
import type { TaskList } from "./model";
import {
  bringBackRows,
  changeLists,
  joinStates,
  keepLists,
  listCollection,
  plain,
  readState,
  remoteRow,
  rowDocument,
  rowsOf,
  shownLists,
  takeOver,
  takeRow,
  taskCollection,
  taskFieldView,
  waitAll,
  writeState,
  type ListsState,
  type OldRows,
  type Row,
} from "./records";

/** So much goes into one request: as many records as Entity seals for one, and no more
    text than three of the largest ones have. */
const largestDocument = 131056;
const recordsAtOnce = 200;
const bytesAtOnce = 3 * largestDocument;

export function acceptsLists(collection: string): boolean {
  return collection === listCollection || collection === taskCollection;
}

export interface ListsStore {
  /** Reads the document, finishes writes and tells whether the lists are here. */
  poll: () => "pending" | "ok" | "failed";
  /** Everything is on the disk. */
  saved: () => boolean;
  lists: () => TaskList[];
  /** Grows with every change. */
  revision: () => number;
  change: (next: TaskList[]) => boolean;
  bringBack: (lists: string[], tasks: string[]) => boolean;
  /** The records for a backup. Nobody else changes them. */
  state: () => ListsState | undefined;
  /** Takes the place of the state it was made from. */
  replace: (next: ListsState) => boolean;
  sync: (node: string) => AccountSyncStore;
}

/** The lists in the document NAME. OLDER gives those of the Breeze before this app, or
    undefined while they can't be read. */
export function createListsStore(
  storage: DocumentStorage,
  name: string,
  older: () => OldRows | undefined,
  initial?: () => TaskList[] | undefined,
): ListsStore {
  let state: ListsState | undefined;
  let observed: DocumentVersion = { missing: true };
  let failed = false;
  let shown: TaskList[] = [];
  // How often the lists changed, and up to where they are on the disk.
  let revision = 0,
    durable = 0;
  let writing: { write: DocumentWrite; text: string; revision: number } | undefined;

  function load() {
    if (storage.failed()) {
      failed = true;
      return;
    }
    if (!storage.ready()) {
      return;
    }
    const read = storage.read(name);
    const known = read.ok && !read.missing ? readState(read.text) : undefined;
    revision++;
    if (read.missing) {
      const rows = older();
      if (rows === undefined) {
        failed = true;
        return;
      }
      const entries = initial?.();
      if (initial && !entries) {
        failed = true;
        return;
      }
      state = takeOver(entries, rows, now());
      observed = { missing: true };
      if (state.lists.size + state.tasks.size === 0) {
        durable = revision;
      }
    } else if (known === undefined) {
      failed = true;
      return;
    } else {
      observed = { text: read.text };
      if ("state" in known) {
        state = known.state;
        durable = revision;
      } else {
        const rows = older();
        if (!rows) {
          failed = true;
          return;
        }
        state = takeOver(known.before, rows, now());
      }
    }
    shown = shownLists(state);
  }

  /** Another window or process wrote the document. */
  function reread() {
    const mine = state,
      read = storage.read(name);
    if (read.missing) {
      // The data of this device was cleared.
      state = undefined;
      load();
      return;
    }
    const known = read.ok ? readState(read.text) : undefined;
    if (mine === undefined || known === undefined || !("state" in known)) {
      failed = true;
      return;
    }
    joinStates(mine, known.state);
    observed = { text: read.text };
    changed();
  }

  function changed(view?: TaskList[]) {
    revision++;
    shown = view ?? (state === undefined ? [] : shownLists(state));
  }

  function save() {
    if (state === undefined || failed || writing !== undefined || durable >= revision) {
      return;
    }
    const text = writeState(state);
    const write = storage.writeIf(name, text, observed);
    if (write === undefined) {
      failed = true;
    } else {
      writing = { write, text, revision };
      settle();
    }
  }

  function settle() {
    const held = writing;
    if (held === undefined) {
      return;
    }
    if (held.write.done()) {
      observed = { text: held.text };
      durable = held.revision;
    } else if (held.write.conflict()) {
      reread();
    } else if (held.write.failed()) {
      failed = true;
    } else {
      return;
    }
    writing = undefined;
  }

  function poll(): "pending" | "ok" | "failed" {
    if (state === undefined && !failed) {
      load();
    }
    settle();
    save();
    return failed ? "failed" : state === undefined ? "pending" : "ok";
  }

  function edit(work: (state: ListsState) => void, view?: TaskList[]): boolean {
    if (state === undefined || failed) {
      return false;
    }
    work(state);
    changed(view);
    save();
    return !failed;
  }

  function sync(node: string): AccountSyncStore {
    /** Undefined before everything of this node was here once. */
    const version = () =>
      state?.server?.node === node ? state.server.version : undefined;

    function selected(current: ListsState, limit: number): Upload[] {
      const waiting: { task: boolean; row: Row; sequence: number }[] = [];
      for (const task of [false, true]) {
        for (const row of rowsOf(current, task).values()) {
          if (row.waits !== undefined && validId(row.id)) {
            waiting.push({ task, row, sequence: row.waits });
          }
        }
      }
      waiting.sort((first, second) => first.sequence - second.sequence);
      const writes: Upload[] = [];
      let bytes = 0;
      for (const { task, row, sequence } of waiting) {
        const document = row.deleted_at > 0 ? "" : rowDocument(row),
          size = byteLength(document);
        if (size > largestDocument) {
          // The node takes none of that size, so it stays on this device.
          continue;
        }
        bytes += size;
        if (writes.length === limit || (bytes > bytesAtOnce && writes.length > 0)) {
          break;
        }
        writes.push({
          sequence,
          collection: task ? taskCollection : listCollection,
          id: row.id,
          updated_at: row.updated_at * 1000,
          deleted_at: row.deleted_at > 0 ? row.updated_at : 0,
          note_bytes: 0,
          document,
        });
      }
      return writes;
    }

    function startSync(upload = true, limit = recordsAtOnce): ReturnType<AccountSyncStore["startSync"]> {
      const current = state;
      if (current === undefined || failed) {
        return { status: failed ? "failed" : "unavailable", exchange: undefined };
      }
      const first = version() === undefined,
        since = version() ?? 0,
        writes = upload && !first ? selected(current, Math.min(limit, recordsAtOnce)) : [],
        inbox = createInbox(since);
      if (inbox === undefined) {
        return { status: "failed", exchange: undefined };
      }
      let sent = false;
      let saving: number | undefined;
      const exchange: Exchange = {
        request: () => {
          const { cursor, complete } = inbox.progress();
          return { since, cursor, complete, writes: sent ? [] : writes };
        },
        stage: (cursor: string, page: Page) => {
          if (!inbox.stage(cursor, page)) {
            return "invalid";
          }
          sent = true;
          return "ok";
        },
        finish: () => {
          if (saving !== undefined) {
            poll();
            return failed ? "failed" : durable >= saving ? "ok" : "pending";
          }
          const now = state,
            progress = inbox.progress();
          if (!progress.complete) {
            return "invalid";
          }
          if (now === undefined || failed) {
            return "failed";
          }
          if ((version() ?? 0) !== since || (version() === undefined) !== first) {
            return "conflict";
          }
          const records = inbox.records();
          if (first || records.length > 0 || writes.length > 0) {
            take(now, writes, records, first);
          } else if (progress.version === since) {
            return "ok";
          }
          now.server = { node, version: progress.version };
          changed();
          saving = revision;
          save();
          return failed ? "failed" : durable >= saving ? "ok" : "pending";
        },
      };
      return { status: "ok", exchange };
    }

    return {
      uploads: (limit) =>
        state === undefined || failed
          ? { status: failed ? "failed" : "unavailable", writes: [] }
          : {
              status: "ok",
              writes: version() === undefined ? [] : selected(state, limit),
            },
      startSync,
    };
  }

  return {
    poll,
    saved: () => writing === undefined && durable >= revision,
    lists: () => shown,
    revision: () => revision,
    change: (next) => edit(
      (held) => changeLists(held, shown, next, now()),
      taskFieldView(shown, next),
    ),
    bringBack: (lists, tasks) => edit((held) => bringBackRows(held, lists, tasks, now())),
    state: () => (failed ? undefined : state),
    replace: (next) =>
      edit(() => {
        state = next;
      }),
    sync,
  };
}

function take(
  state: ListsState,
  sent: Upload[],
  records: ReturnType<NonNullable<ReturnType<typeof createInbox>>["records"]>,
  first: boolean,
) {
  if (first) {
    waitAll(state);
  }
  // A returned record can be an older client's competing edit. Merge against
  // the original base before clearing acknowledgements for unopposed writes.
  const received = new Set<string>();
  for (const remote of records) {
    const row = remoteRow(remote);
    if (row !== undefined) {
      received.add(remote.collection + "/" + remote.id);
      takeRow(state, remote.collection === taskCollection, row);
    }
  }
  for (const { collection, id, sequence } of sent) {
    if (received.has(collection + "/" + id)) continue;
    const rows = rowsOf(state, collection === taskCollection),
      row = rows.get(id);
    if (row !== undefined && row.waits === sequence) {
      rows.set(id, plain(row));
    }
  }
  keepLists(state, now());
}
