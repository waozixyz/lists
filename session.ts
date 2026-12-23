import { signal } from "ziran";
import {
  documents,
  type DocumentWrite,
  type DocumentVersion,
} from "ziran/storage/documents";
import { mergeLists } from "./backup";
import { decodeLists, type TaskList } from "./model";

export interface ListsOptions {
  /** Undefined while the host account is unavailable. */
  scope: () => string | undefined;
  namespace?: string;
  loadInitial?: () => TaskList[] | undefined;
}

export function createListsSession(options: ListsOptions) {
  const local = documents(options.namespace ?? "lists");
  const pending: { key: string; write: DocumentWrite }[] = [];
  const failedScopes = new Set<string>();
  let observed: DocumentVersion | undefined;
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
  function finishPoll(changed: boolean) {
    const next = uiState();
    const dirty = next.some((value, index) => value !== lastUi[index]);
    lastUi = next;
    return changed || dirty;
  }

  function reset() {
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

  function pollLists(): boolean {
    const key = options.scope() ?? "";
    let changed = false;
    if (scope.value !== key) {
      reset();
      lists.value = [];
      scope.value = key;
      observed = undefined;
      failed.value = failedScopes.has(key);
      changed = true;
    }
    for (let index = pending.length - 1; index >= 0; index--) {
      const { key: writeScope, write } = pending[index];
      if (write.done()) {
        pending.splice(index, 1);
      } else if (write.failed() || write.conflict()) {
        pending.splice(index, 1);
        failedScopes.add(writeScope);
        if (writeScope === key) {
          failed.value = true;
          changed = true;
        }
      }
    }
    if (!key || failed.value || observed !== undefined) {
      return finishPoll(changed);
    }
    if (local.failed()) {
      failed.value = true;
      return finishPoll(true);
    }
    if (!local.ready() || pending.length) {
      return finishPoll(changed);
    }
    const read = local.read(key);
    const entries = read.missing
      ? options.loadInitial
        ? options.loadInitial()
        : []
      : read.ok
        ? decodeLists(read.text)
        : undefined;
    if (!entries) {
      failed.value = true;
      return finishPoll(true);
    }
    observed = read.missing ? { missing: true } : { text: read.text };
    lists.value = entries.length
      ? entries
      : [{ id: "inbox", name: "", tasks: [] }];
    if (read.missing && entries.length) {
      save(entries, false);
    }
    return finishPoll(true);
  }

  function save(
    next: TaskList[],
    deleting: boolean,
    expectedScope = scope.value,
  ): boolean {
    if (
      !observed ||
      !scope.value ||
      scope.value !== expectedScope ||
      scope.value !== options.scope() ||
      failed.value
    ) {
      return false;
    }
    const text = JSON.stringify({ version: 1, lists: next });
    const write = local.writeIf(scope.value, text, observed);
    if (!write || write.failed()) {
      failed.value = true;
      return false;
    }
    pending.push({ key: scope.value, write });
    observed = { text };
    undo.value = deleting ? lists.value : undefined;
    lists.value = next;
    return true;
  }

  /** Adds the lists of a backup in one write, which listWriteResult settles. Returns how
      many entries came in, or undefined when this account cannot take them now. */
  function importLists(
    from: TaskList[],
    expectedScope: string,
  ): number | undefined {
    if (!observed || expectedScope !== scope.value) {
      return undefined;
    }
    const { lists: merged, added } = mergeLists(lists.value, from);
    return !added || save(merged, false, expectedScope) ? added : undefined;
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
    return pending.length ? "" : success;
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
    choose,
    pollLists,
    save,
    importLists,
    listWriteResult,
  };
}
export type ListsSession = ReturnType<typeof createListsSession>;
