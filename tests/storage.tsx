import "./backup";
import { readListsArchive } from "../backup";
import { print } from "ziran";
import { createListsSession } from "../session";
import type { TaskList } from "../model";

let user: string | undefined = "account-a";
const create = () =>
  createListsSession({ scope: () => user, namespace: "lists-regression" });
let session = create(),
  stale = create();
let phase = 0,
  frames = 0;
const document = (title: string): TaskList[] => [
  {
    id: "inbox",
    name: "Inbox",
    tasks: [{ id: "one", title, note: "Kept note", done: false }],
  },
];
function check(ok: boolean, label: string) {
  if (!ok) throw new Error("FAIL Lists storage: " + label);
  print("PASS Lists storage: " + label);
}
function ready(value: typeof session) {
  value.pollLists();
  return value.lists.value.length > 0 && value.scope.value === user;
}
function frame() {
  if (++frames > 1800) throw new Error("Lists storage timeout at " + phase);
  session.pollLists();
  stale.pollLists();
  if (phase === 0 && ready(session)) {
    check(
      session.save(document("Original"), false),
      "new account write accepted",
    );
    phase = 1;
  } else if (
    phase === 1 &&
    session.listWriteResult("account-a", "ok") === "ok"
  ) {
    session = create();
    stale = create();
    phase = 2;
  } else if (phase === 2 && ready(session) && ready(stale)) {
    check(
      session.lists.value[0].tasks[0].title === "Original",
      "fresh controller reads durable tasks",
    );
    check(
      session.save(document("Latest"), false),
      "conditional update accepted",
    );
    phase = 3;
  } else if (
    phase === 3 &&
    session.listWriteResult("account-a", "ok") === "ok"
  ) {
    const tick = document("Original");
    tick[0].tasks[0].done = true;
    stale.save(tick, false);
    phase = 4;
  } else if (phase === 4 && stale.listWriteResult("account-a", "ok") === "ok") {
    check(
      stale.lists.value[0].tasks[0].done &&
        stale.lists.value[0].tasks[0].title === "Latest",
      "second window merges tick with rename",
    );
    user = "account-b";
    phase = 5;
  } else if (phase === 5 && ready(stale)) {
    check(
      !stale.failed.value && stale.lists.value[0].tasks.length === 0,
      "prior account change does not poison second account",
    );
    check(
      !stale.save(document("Wrong account"), false, "account-a"),
      "old UI scope cannot write into new account",
    );
    stale.draft.value = "Private draft";
    user = undefined;
    phase = 6;
  } else if (phase === 6) {
    check(
      stale.scope.value === "" &&
        stale.lists.value.length === 0 &&
        stale.draft.value === "",
      "unavailable scope clears tasks and drafts",
    );
    user = "account-a";
    session = create();
    phase = 7;
  } else if (phase === 7 && ready(session)) {
    check(
      session.lists.value[0].tasks[0].title === "Latest",
      "conflict preserved latest stored version",
    );
    check(
      session.save(document("Detached save"), false),
      "start save before account switch",
    );
    user = "account-b";
    phase = 8;
  } else if (phase === 8 && ready(session)) {
    check(
      session.lists.value[0].tasks.length === 0,
      "detached save stays out of second account",
    );
    user = "account-a";
    phase = 9;
  } else if (phase === 9 && ready(session)) {
    check(
      session.lists.value[0].tasks[0].title === "Detached save",
      "pending save persists in its original account",
    );
    const backup: TaskList[] = [
      { id: "inbox", name: "Inbox", tasks: document("From a backup")[0].tasks },
      { id: "second", name: "Second", tasks: [] },
    ];
    check(
      session.importLists(backup, "account-b") === undefined,
      "a backup cannot reach another account",
    );
    check(session.importLists(backup, "account-a") === 1, "backup accepted");
    phase = 10;
  } else if (
    phase === 10 &&
    session.listWriteResult("account-a", "ok") === "ok"
  ) {
    session = create();
    phase = 11;
  } else if (phase === 11 && ready(session)) {
    check(
      session.lists.value.length === 2 &&
        session.lists.value[0].tasks[0].title === "Detached save",
      "backup adds and keeps",
    );
    const text = session.exportLists("account-a");
    const data = readListsArchive(text ?? "");
    if (!data) throw new Error("FAIL Lists session archive");
    check(!session.exportLists("account-b") && !session.previewLists(data, "account-b"),
      "backup preview and export reject stale scope");
    check(session.save([], true), "delete all lists");
    check(session.previewLists(data, "account-a")?.deleted === 3 &&
      session.importLists(data, "account-a", false) === 0, "backup respects deleted rows");
    session.undoDeletion("account-a");
    check(
      session.lists.value[0].tasks[0].title === "Detached save",
      "undo last list",
    );
    phase = 12;
  } else if (
    phase === 12 &&
    session.listWriteResult("account-a", "ok") === "ok"
  ) {
    print("LISTS_STORAGE_COMPLETE");
    phase = 13;
  }
  return phase < 13;
}
export default (
  <window title="Lists storage regression" w={300} h={200}>
    <main onFrame={frame}>Lists storage regression</main>
  </window>
);
