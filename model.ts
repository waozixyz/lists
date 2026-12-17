import { parseJson } from "ziran";
import { isObject } from "ziran/json/json";

export interface Task {
  id: string;
  title: string;
  note: string;
  done: boolean;
}

export interface TaskList {
  id: string;
  name: string;
  tasks: Task[];
}

export function decodeLists(text: string): TaskList[] | undefined {
  const root = parseJson(text).value;
  if (!isObject(root) || root.version !== 1 || !Array.isArray(root.lists)) {
    return undefined;
  }
  const lists: TaskList[] = [];
  for (const list of root.lists) {
    if (
      !isObject(list) ||
      typeof list.id !== "string" ||
      !list.id ||
      typeof list.name !== "string" ||
      !Array.isArray(list.tasks)
    ) {
      return undefined;
    }
    const tasks: Task[] = [];
    for (const item of list.tasks) {
      if (
        !isObject(item) ||
        typeof item.id !== "string" ||
        !item.id ||
        typeof item.title !== "string" ||
        typeof item.note !== "string" ||
        typeof item.done !== "boolean"
      ) {
        return undefined;
      }
      tasks.push({
        id: item.id,
        title: item.title,
        note: item.note,
        done: item.done,
      });
    }
    lists.push({ id: list.id, name: list.name, tasks });
  }
  return lists;
}
