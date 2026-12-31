import { print } from "ziran";
import {
  takeOver,
  changed, joinRows,
  changeLists,
  shownLists,
  taskFieldView,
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

const duplicates = [visible[0], visible[0], { ...visible[0], id: "inbox:duplicate:1" }];
const first = takeOver(duplicates, old, 200);
const second = takeOver(duplicates, old, 201);
check(first.lists.size === 3 && first.tasks.size === 5 &&
  JSON.stringify(shownLists(first)) === JSON.stringify(shownLists(second)),
  "duplicate ids are repaired identically on two first starts");
const blank = takeOver(undefined, { lists: [{ ...list, title: "", updated_at: 99 }], tasks: [] }, 100);
takeRow(blank, false, list);
check(shownLists(blank)[0].name === "Home", "generated inbox never erases a name");
const reverted = changed(changed(task, { done: true }, 20, 0), { done: false }, 30, 0);
const renamed = changed(task, { title: "Apple" }, 40, 0);
const final = joinRows(joinRows(reverted, renamed), changed(task, { done: true }, 25, 0));
check(!final.done && final.title === "Apple", "intermediate tick cannot undo later revert");
const removed = changed(task, {}, 35, 35);
check(joinRows(removed, renamed).deleted_at === 0 && joinRows(renamed, removed).deleted_at === 0 &&
  joinRows(reverted, removed).deleted_at === 35 && joinRows(removed, reverted).deleted_at === 35,
  "later edit or deletion wins in both orders");

const projects = ["p", "q", "r"].map(id => ({
  id, name: id, tasks: [{ id: "t" + id, title: id, done: false, note: "" }]
}));
const moved = takeOver(projects, { lists: [], tasks: [] }, 100);
const initial = shownLists(moved);
const untouched = moved.tasks.get("tr");
changeLists(moved, initial, [
  { ...initial[0], tasks: [] },
  { ...initial[1], tasks: [...initial[1].tasks, ...initial[0].tasks] },
  { ...initial[2], name: "renamed" }
], 110);
check(moved.tasks.get("tr") === untouched && moved.tasks.get("tp")?.list_id === "q" &&
  moved.tasks.get("tp")?.deleted_at === 0 && moved.lists.get("r")?.title === "renamed",
  "moves and renames keep unrelated task arrays intact");

const fieldState = takeOver(projects, { lists: [], tasks: [] }, 200);
const beforeEdit = shownLists(fieldState);
const edited = { ...beforeEdit[1].tasks[0], title: "Apple", note: "Green", done: true };
const afterEdit = [beforeEdit[0], { ...beforeEdit[1], tasks: [edited] }, beforeEdit[2]];
const projected = taskFieldView(beforeEdit, afterEdit);
changeLists(fieldState, beforeEdit, afterEdit, 210);
edited.note = "later draft";
check(projected !== undefined && projected[0] === beforeEdit[0] && projected[2] === beforeEdit[2] &&
  projected[1].tasks[0].note === "Green" && !beforeEdit[1].tasks[0].done &&
  JSON.stringify(projected) === JSON.stringify(shownLists(fieldState)),
  "field edits preserve untouched lists and isolate later drafts");
check(taskFieldView(beforeEdit, beforeEdit.slice(1)) === undefined &&
  taskFieldView(beforeEdit, [beforeEdit[2], beforeEdit[1], beforeEdit[0]]) === undefined &&
  taskFieldView(beforeEdit, [{ ...beforeEdit[0], name: "new" }, beforeEdit[1], beforeEdit[2]]) === undefined &&
  taskFieldView(beforeEdit, [{ ...beforeEdit[0], tasks: [] }, beforeEdit[1], beforeEdit[2]]) === undefined &&
  taskFieldView(beforeEdit, beforeEdit.map((entry, i) => ({ ...entry, tasks: beforeEdit[(i + 1) % 3].tasks }))) === undefined,
  "structural changes and equal-size moves require fresh task ordering");
