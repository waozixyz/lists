import { changeLists, shownLists, takeOver } from "../records";
import "./records";
import { print } from "ziran";
import {
  countLists,
  readListsArchive, writeListsArchive, planLists, listsInBackup,
  mergeLists,
  readListsBackup,
  writeListsBackup,
} from "../backup";
import type { TaskList } from "../model";

const empty = (): TaskList[] => [{ id: "inbox", name: "", tasks: [] }];
const task = (id: string, title = id, done = false) => ({
  id,
  title,
  note: "Zeile 1\nZeile 2 – ä 😀",
  done,
});
const lists: TaskList[] = [
  { id: "b", name: "Einkauf", tasks: [task("2"), task("1", "Brot", true)] },
  { id: "inbox", name: "", tasks: [task("3")] },
  { id: "a", name: "", tasks: [] },
];

function check(what: string, value: boolean) {
  if (!value) {
    throw new Error("FAIL Lists backup: " + what);
  }
}

const text = writeListsBackup(lists);
const read = readListsBackup(text) ?? [];
check("reads", read.length === 3);
const first = mergeLists(empty(), read);
check("counts what came in", first.added === 6);
check("same content", writeListsBackup(first.lists) === text);
const again = mergeLists(first.lists, read);
check(
  "twice changes nothing",
  again.added === 0 && again.lists === first.lists,
);

const here: TaskList[] = [
  { id: "own", name: "Mine", tasks: [task("9")] },
  { id: "b", name: "Renamed", tasks: [task("1", "Changed"), task("7")] },
];
const mixed = mergeLists(here, read);
check(
  "keeps what is here",
  mixed.added === 4 &&
    mixed.lists.map((list) => list.id).join() === "own,b,inbox,a" &&
    mixed.lists[1].name === "Renamed" &&
    mixed.lists[1].tasks.map((item) => item.title).join() === "Changed,7,2" &&
    here[1].tasks.length === 2,
);
check(
  "nothing twice in a file",
  mergeLists(empty(), [
    { id: "x", name: "X", tasks: [task("1"), task("1")] },
    { id: "x", name: "Y", tasks: [] },
  ]).added === 2,
);
check(
  "a moved task keeps its current list and content",
  mergeLists(here, [{ id: "own", name: "Mine", tasks: [task("1")] }]).added ===
    0,
);
check("empty", writeListsBackup(empty()) === writeListsBackup([]));
check("empty import", mergeLists(empty(), []).added === 0);
check("count", countLists(lists).lists === 3 && countLists(lists).tasks === 3);
check("empty count", countLists(empty()).lists === 0);
for (const broken of [
  "",
  "[]",
  '{"version":2,"lists":[]}',
  '{"version":1,"lists":[{"id":"","name":"","tasks":[]}]}',
  '{"version":1,"lists":[{"id":"a","name":"","tasks":[{"id":"1"}]}]}',
]) {
  check("broken " + broken, readListsBackup(broken) === undefined);
}
check(
  "unknown fields",
  readListsBackup(
    '{"version":1,"new":1,"lists":[{"id":"a","name":"","tasks":[],"x":2}]}',
  )?.length === 1,
);
print("PASS Lists backup");

const original = takeOver(lists, { lists: [], tasks: [] }, 100);
const archive = writeListsArchive(original);
const data = readListsArchive(archive);
if (!data) throw new Error("FAIL Lists archive");
check("no device metadata", !archive.includes("waits") && !archive.includes("base"));
check("counts current archive", listsInBackup(data).tasks === 3);
const fresh = planLists(takeOver(undefined, { lists: [], tasks: [] }, 101), data, false, 102);
check("archive order and clocks", writeListsBackup(shownLists(fresh.next)) === text &&
  fresh.next.tasks.get("1")?.updated_at === 100);
check("repeat archive", !planLists(fresh.next, data, false, 103).added);
changeLists(original, lists, lists.slice(1), 110);
for (const source of [data, readListsArchive(text)]) {
  if (!source) throw new Error("FAIL Lists archive read");
  const skip = planLists(original, source, false, 111);
  const restore = planLists(original, source, true, 111);
  check("respect local deletion", skip.deleted === 3 && !skip.added && !restore.next.tasks.get("1")?.deleted_at);
  check("explicit restore", restore.added === 3 && restore.next.tasks.get("1")?.done === true &&
    restore.next.tasks.get("1")?.updated_at === 111 && original.tasks.get("1")?.deleted_at === 110);
}
check("invalid archive", !readListsArchive('{"version":2,"lists":[],"tasks":[{}]}'));
