import {
  startStandaloneAccounts,
  refreshAccount,
  accountSession,
  profile,
} from "waozi/entity/profile";
import { print } from "ziran";
import { documents } from "ziran/storage/documents";
import { createKeys } from "ziran/mesh/keys";
import * as provider from "ziran/mldsa44/keys";
import { accountSync } from "waozi/entity/inbe-sync";
import { createListsStore, acceptsLists } from "../store";
import { createListsSession } from "../session";

const node = "http://127.0.0.1:18743";
function check(ok: boolean, label: string) {
  if (!ok) throw new Error("FAIL Lists " + label);
  print("PASS Lists " + label);
}
function wait(work: () => boolean, label: string) {
  const end = Date.now() + 15000;
  while (!work()) if (Date.now() > end) throw new Error("timeout " + label);
}
export function main() {
  const generated = createKeys(provider);
  if (!generated.ok) throw new Error("synthetic account");
  const keys = generated.keys;
  startStandaloneAccounts();
  wait(() => {
    refreshAccount();
    return !!accountSession();
  }, "account storage");
  const session = accountSession();
  if (!session) throw new Error("no account");
  const select = session.store.select(keys, {
    expectedOwner: session.owner,
    keepProfile: false,
    created: true,
    node,
  });
  wait(() => {
    const result = select.poll();
    if (result && !result.ok) throw new Error(result.error);
    return !!result;
  }, "account selection");
  refreshAccount();
  check(profile.value.nodes[profile.value.preferred] === node, "profile node");
  const scope = "owner-" + keys.accountId;
  const local = documents("lists-device-a");
  const initial = [
    {
      id: "inbox",
      name: "Groceries",
      tasks: [{ id: "one", title: "Pear", note: "", done: false }],
    },
  ];
  wait(() => local.ready(), "local storage");
  const seeded = local.write(scope, JSON.stringify({ version: 1, lists: initial }));
  wait(() => seeded?.done() === true, "version one");
  const guest = createListsSession({
    namespace: "lists-device-a",
    scope: () => "local-guest",
    loadInitial: () => initial,
  });
  wait(() => {
    guest.pollLists();
    return guest.listWriteResult("local-guest", "ok") === "ok";
  }, "guest import");
  check(guest.lists.value[0].tasks[0].title === "Pear", "guest import");
  let enabled = false;
  const paused = createListsSession({
    namespace: "lists-device-a",
    scope: () => scope,
    syncEnabled: () => enabled,
  });
  wait(() => {
    paused.pollLists();
    return !!paused.lists.value.length;
  }, "paused migration");
  check(paused.lists.value[0].tasks[0].title === "Pear", "migration");
  initial[0].tasks[0].note = "Ripe";
  check(paused.save(initial, false), "paused edit");
  wait(() => paused.listWriteResult(scope, "ok") === "ok", "paused durability");
  function device(id: string) {
    const storage = documents("lists-device-" + id);
    const store = createListsStore(storage, scope, () => ({ lists: [], tasks: [] }));
    wait(() => store.poll() === "ok", "device");
    const adapter = store.sync(node);
    function round() {
      let complete = false;
      const client = accountSync(
        node,
        keys,
        storage,
        adapter,
        () => true,
        (failed, refreshed) => {
          if (failed) throw new Error("node exchange failed on " + id);
          if (refreshed) complete = true;
        },
        { accepts: acceptsLists },
      );
      wait(() => {
        store.poll();
        client.frame();
        return complete && store.saved() && !adapter.uploads(1).writes.length;
      }, "sync " + id);
      client.stop();
    }
    return { store, round, task: () => store.lists()[0].tasks[0] };
  }
  const b = device("b");
  b.round();
  check(!b.task(), "paused changes stay local");
  enabled = true;
  wait(() => {
    paused.pollLists();
    const read = local.read(scope);
    return read.ok && read.text.includes("server") && !read.text.includes("waits");
  }, "resume from profile");
  enabled = false;
  paused.pollLists();
  b.round();
  check(b.task()?.note === "Ripe", "resumed from profile");
  const a = device("a");
  check(
    a.task().note === "Ripe" &&
      a.store.sync("another-node").uploads(1).writes.length === 0,
    "restart downloads before upload",
  );
  a.round();
  b.round();
  check(b.task()?.note === "Ripe", "encrypted account round trip");
  a.store.change([{ ...a.store.lists()[0], tasks: [{ ...a.task(), done: true }] }]);
  b.store.change([{ ...b.store.lists()[0], tasks: [{ ...b.task(), title: "Apple" }] }]);
  b.round();
  a.round();
  b.round();
  check(
    b.task().done &&
      a.task().title === "Apple" &&
      JSON.stringify(a.store.lists()) === JSON.stringify(b.store.lists()),
    "offline tick and rename converge",
  );
  b.store.change([]);
  b.round();
  a.round();
  check(!a.task() && a.store.lists()[0].name === "", "deletions propagate");
  b.store.bringBack(["inbox"], ["one"]);
  b.round();
  a.round();
  check(guest.lists.value[0].tasks[0].note === "", "guest isolation");
  check(a.task()?.title === "Apple" && a.task().done, "undo propagates");
}
