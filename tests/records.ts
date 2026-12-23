import { print } from "ziran";
import {
  takeOver,
  changeLists,
  shownLists,
  takeRow,
  writeState,
  readState,
  bringBackRows,
} from "../records";

function check(ok: boolean, label: string) {
  if (!ok) throw new Error("FAIL Lists " + label);
  print("PASS Lists " + label);
}
const list = {
  id: "inbox",
  title: "Home",
  sort_order: 1,
  updated_at: 10,
  deleted_at: 0,
};
const task = {
  ...list,
  id: "a",
  title: "Pear",
  list_id: list.id,
  comment: "",
  done: false,
};
const old = {
  lists: [list],
  tasks: [task, { ...task, id: "b" }, { ...task, id: "c", deleted_at: 10 }],
};
const visible = [
  {
    id: "inbox",
    name: "Home",
    tasks: [{ id: "a", title: "Pear", done: false, note: "" }],
  },
];
const state = takeOver(visible, old, 100);
check(
  state.tasks.get("a")?.updated_at === 10 &&
    state.tasks.get("b")?.deleted_at === 11 &&
    state.tasks.get("c")?.deleted_at === 10,
  "legacy times and deletions",
);
visible[0].tasks[0].done = true;
changeLists(state, shownLists(state), visible, 101);
const read = readState(writeState(state));
if (!read || !("state" in read)) throw new Error("restart failed");
takeRow(read.state, true, {
  ...task,
  updated_at: 102,
  title: "Apple",
  extra: "kept",
});
const merged = read.state.tasks.get("a");
check(
  merged?.title === "Apple" && merged.done && merged.extra === "kept",
  "older client rename preserves local tick after restart",
);
bringBackRows(read.state, [], ["b"], 103);
check(
  read.state.tasks.get("a")?.title === "Apple" &&
    shownLists(read.state)[0].tasks.length === 2,
  "undo preserves later changes",
);
