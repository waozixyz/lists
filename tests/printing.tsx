import { print } from "ziran";
import { createListsSession } from "../session";
import { createEmbeddedLists } from "../embedded";

const lists = createListsSession({
  scope: () => "selected-print-regression",
  namespace: "lists-print-regression",
  loadInitial: () => [
    {
      id: "first",
      name: "Groceries",
      tasks: [{ id: "milk", title: "Milk", note: "", done: false }],
    },
    {
      id: "second",
      name: "Travel",
      tasks: [
        { id: "passport", title: "Passport", note: "Check date", done: false },
      ],
    },
  ],
});
const embedded = createEmbeddedLists(lists);
let complete = false;
function check(ok: boolean, label: string) {
  if (!ok) throw new Error("FAIL Lists printing: " + label);
  print("PASS Lists printing: " + label);
}
function frame() {
  lists.pollLists();
  if (complete || !lists.lists.value.length) return false;
  lists.choose("second");
  check(lists.pollLists(), "selection invalidates native view once");
  check(!lists.pollLists(), "unchanged poll stays idle");
  lists.draft.value = "Typed draft";
  check(lists.pollLists(), "draft input invalidates native view once");
  check(!lists.pollLists(), "unchanged draft stays idle");
  embedded.printing.open();
  const source = embedded.printing.source();
  check(
    source?.title === "Travel" && source.lists?.[0].title === "Travel",
    "selected list is the default print content",
  );
  check(
    source?.lists?.[0].items[0].text === "Passport\nCheck date",
    "selected task notes preserved",
  );
  check(
    source?.lists?.[1].title === "Groceries",
    "other lists remain selectable",
  );
  const plan = embedded.printing.plan();
  check(
    !plan.error &&
      plan.parts[0].pages[0].rules?.[0].tasks?.[0].text ===
        "Passport\nCheck date",
    "shared plan prints selected tasks rather than index zero",
  );
  lists.choose("first");
  embedded.printing.frame();
  check(
    !embedded.printing.opened.value,
    "switching selected list closes stale print preview",
  );
  print("LISTS_PRINTING_COMPLETE");
  complete = true;
  return true;
}
export default (
  <window title="Lists printing regression" w={400} h={300}>
    <main onFrame={frame}>Lists printing regression</main>
  </window>
);
