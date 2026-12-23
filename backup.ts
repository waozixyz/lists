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
