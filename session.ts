import { signal } from "ziran";
import { documents } from "ziran/storage/documents";
import { connectLists, signedInAccount } from "./account";
import { createListsStore, type ListsStore } from "./store";
import type { OldRows } from "./records";
import type { Task, TaskList } from "./model";
import { now } from "ziran/time/time";
import { planLists, writeListsArchive, type ListsBackup } from "./backup";

export interface ListsOptions {
  /** Undefined while the host account is unavailable. */
  scope: () => string | undefined;
  namespace?: string;
  /** Read at each poll. Pausing only stops the network. */
  syncEnabled?: () => boolean;
  /** Legacy rows in Unix seconds, including deletions. Takes precedence over loadInitial.
      Return empty arrays for a missing database, undefined for a read failure. */
  loadOriginal?: () => OldRows | undefined;
  loadInitial?: () => TaskList[] | undefined;
}

export function createListsSession(options: ListsOptions) {
  const local = documents(options.namespace ?? "lists");
  const draining = new Map<string, ListsStore>();
  let store: ListsStore | undefined;
  let sync: ReturnType<typeof connectLists>;
  let node = "";
  const editing = signal<Task | undefined>(undefined);
  const account = signal(false);
  let removedLists: string[] = [],
    removedTasks: string[] = [];
  const lists = signal<TaskList[]>([]);
  const scope = signal("");
  const failed = signal(false);
  const undo = signal<TaskList[] | undefined>(undefined);
  const selected = signal("");
  const draft = signal("");
  const mode = signal("");
  const name = signal("");
  const note = signal("");
  const priority = signal("");
  const expanded = signal(true);
  const uiState = () => [
    account.value,
    lists.value,
    scope.value,
    failed.value,
    undo.value,
    selected.value,
    draft.value,
    mode.value,
    name.value,
    note.value,
    priority.value,
    expanded.value,
  ];
  let lastUi = uiState();
  function finishPoll() {
    const next = uiState();
    const dirty = next.some((value, index) => value !== lastUi[index]);
    lastUi = next;
    return dirty;
  }

  function reset() {
    editing.value = undefined;
    mode.value = "";
    draft.value = "";
    name.value = "";
    note.value = "";
    priority.value = "";
    selected.value = "";
    undo.value = undefined;
    expanded.value = true;
  }

  function choose(id: string) {
    selected.value = id;
    mode.value = "";
    draft.value = "";
  }

  function target(key: string) {
    if (!key.startsWith("owner-") || options.syncEnabled?.() === false) return undefined;
    const current = signedInAccount();
    return current && key === "owner-" + current.owner ? current : undefined;
  }

  function pollLists(): boolean {
    const key = options.scope() ?? "";
    if (scope.value !== key) {
      sync?.stop();
      sync = undefined;
      if (store && !store.saved() && store.state()) draining.set(scope.value, store);
      reset();
      lists.value = [];
      scope.value = key;
      failed.value = false;
      store = key
        ? (draining.get(key) ??
          createListsStore(
            local,
            key,
            options.loadOriginal ?? (() => ({ lists: [], tasks: [] })),
            options.loadOriginal ? undefined : options.loadInitial,
          ))
        : undefined;
      draining.delete(key);
    }
    for (const [id, old] of draining) {
      if (old.poll() !== "failed" && old.saved()) draining.delete(id);
    }
    const active = store;
    const ready = active?.poll();
    failed.value = ready === "failed";
    account.value = key.startsWith("owner-");
    const remote = ready === "ok" ? target(key) : undefined;
    if (sync && (remote?.node !== node || sync.due() === Infinity)) {
      sync.stop();
      sync = undefined;
    }
    if (active && ready === "ok") {
      if (remote && !sync) {
        node = remote.node;
        sync = connectLists(
          remote,
          active,
          () =>
            active === store &&
            options.scope() === key &&
            target(key)?.node === remote.node,
        );
      }
      sync?.frame();
      lists.value = active.lists();
    }
    return finishPoll();
  }

  function writable(key: string) {
    return (
      !!key &&
      key === scope.value &&
      key === options.scope() &&
      !failed.value &&
      !!store?.state()
    );
  }

  function saved() {
    if (store) lists.value = store.lists();
    undo.value = undefined;
    if (target(scope.value)?.node === node) sync?.request();
  }

  function save(
    next: TaskList[],
    deleting: boolean,
    expectedScope = scope.value,
  ): boolean {
    if (!store || !writable(expectedScope)) return false;
    const before = lists.value;
    if (!store.change(next)) {
      failed.value = true;
      return false;
    }
    saved();
    if (deleting) {
      const kept = new Set(next.flatMap((list) => list.tasks.map((task) => task.id)));
      removedLists = before
        .filter((list) => !next.some((item) => item.id === list.id))
        .map((list) => list.id);
      removedTasks = before.flatMap((list) =>
        list.tasks.filter((task) => !kept.has(task.id)).map((task) => task.id),
      );
      undo.value = before;
    }
    return true;
  }

  function undoDeletion(key: string) {
    if (undo.value && writable(key) && store?.bringBack(removedLists, removedTasks))
      saved();
  }

  /** Version 2 archive of live rows and field clocks, undefined for an unavailable scope. */
  function exportLists(key: string): string | undefined {
    const state = writable(key) ? store?.state() : undefined;
    return state && writeListsArchive(state);
  }

  /** Counts additions and entries eligible for restoration in the host's restore prompt. */
  function previewLists(from: ListsBackup, key: string) {
    const state = writable(key) ? store?.state() : undefined;
    if (!state) return undefined;
    const { deleted, added } = planLists(state, from, false, now());
    return { deleted, added };
  }

  /** Accepts version 1 lists or version 2 rows. RESTORE brings back entries deleted
      since the backup. One conditional write, settled by listWriteResult. */
  function importLists(from: ListsBackup, key: string, restore = false): number | undefined {
    const state = writable(key) ? store?.state() : undefined;
    if (!state || !store) return undefined;
    const { next, added } = planLists(state, from, restore, now());
    if (added) {
      if (!store.replace(next)) return undefined;
      saved();
    }
    return added;
  }

  /** Resolve a host request only after its document write settles. */
  function listWriteResult(key: string, success: string): string {
    if (key !== options.scope() || key !== scope.value) {
      return "unavailable";
    }
    pollLists();
    if (failed.value) {
      return "failed";
    }
    return store?.saved() && store.state() ? success : "";
  }

  return {
    lists,
    scope,
    failed,
    undo,
    selected,
    draft,
    mode,
    name,
    note,
    priority,
    expanded,
    account,
    editing,
    undoDeletion,
    choose,
    pollLists,
    save,
    exportLists,
    previewLists,
    importLists,
    listWriteResult,
  };
}
export type ListsSession = ReturnType<typeof createListsSession>;
