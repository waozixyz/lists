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
    function round(alongside?: () => void) {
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
        alongside?.();
        store.poll();
        client.frame();
        return complete && store.saved() && !adapter.uploads(1).writes.length;
      }, "sync " + id);
      client.stop();
    }
    return { store, round, task: () => store.lists()[0].tasks[0] };
  }
  // Two independent first starts from the same pre-record document.
  const other = documents("lists-device-c");
  wait(() => other.ready(), "other storage");
  const copy = other.write(scope, JSON.stringify({ version: 1, lists: initial }));
  wait(() => copy?.done() === true, "other version one");
  const c = device("c");
  const b = device("b");
  b.round();
  check(!b.task(), "paused changes stay local");
  enabled = true;
  c.round(() => { paused.pollLists(); });
  wait(() => {
    paused.pollLists();
    const read = local.read(scope);
    return read.ok && read.text.includes("server") && !read.text.includes("waits");
  }, "resume from profile");
  enabled = false;
  paused.pollLists();
  b.round();
  check(b.task()?.note === "Ripe", "resumed from profile");
  check(b.store.lists().length === 1 && b.store.lists()[0].tasks.length === 1 &&
    c.task().id === "one" && c.task().note === "Ripe", "two first starts retain one task");
  let a = device("a");
  check(
    a.task().note === "Ripe" &&
      a.store.sync("another-node").uploads(1).writes.length === 0,
    "restart downloads before upload",
  );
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
  a.store.change([{ ...a.store.lists()[0], tasks: [{ ...a.task(), note: "Green" }] }]);
  b.store.change([{ ...b.store.lists()[0], tasks: [{ ...b.task(), done: false }] }]);
  const aborted = a.store.sync(node).startSync().exchange;
  if (!aborted) throw new Error("missing pending upload");
  const outgoing = aborted.request();
  check(outgoing.writes.length === 1 && aborted.stage("", {
    version: outgoing.since + 1, cursor: "", records: outgoing.writes,
  }) === "ok", "interrupted after staging upload response before local commit");
  wait(() => a.store.poll() === "ok" && a.store.saved(), "pending edit persisted");
  const resumed = device("a");
  resumed.round();
  b.round();
  resumed.round();
  check(!resumed.task().done && resumed.task().note === "Green" &&
    JSON.stringify(resumed.store.lists()) === JSON.stringify(b.store.lists()),
    "reverse order converges after restart before acknowledgement");
  a = resumed;
  b.store.change([]);
  b.round();
  a.round();
  check(!a.task() && a.store.lists()[0].name === "", "deletions propagate");
  b.store.bringBack(["inbox"], ["one"]);
  b.round();
  a.round();
  check(guest.lists.value[0].tasks[0].note === "", "guest isolation");
  check(a.task()?.title === "Apple" && !a.task().done, "undo propagates");
  a.store.change([]);
  b.store.change([{ ...b.store.lists()[0], tasks: [b.task(), { ...b.task(), id: "two" }] }]);
  a.round();
  b.round();
  a.round();
  check(a.store.lists()[0].name === "Groceries" && a.task()?.id === "two" &&
    JSON.stringify(a.store.lists()) === JSON.stringify(b.store.lists()),
    "adding a task keeps a concurrently deleted list reachable");

  // Simulate the 2.1.62 wire format on a response to a pending upload.
  const before = a.store.state()?.tasks.get("two");
  if (!before) throw new Error("missing task");
  a.store.change([{ ...a.store.lists()[0], tasks: [{ ...a.task(), done: true }] }]);
  const adapter = a.store.sync(node);
  const sent = adapter.startSync().exchange;
  if (!sent) throw new Error("missing exchange");
  const request = sent.request();
  const pending = request.writes[0];
  const remote = {
    collection: pending.collection, id: before.id, deleted_at: 0,
    updated_at: pending.updated_at + 1000,
    document: JSON.stringify({ id: before.id, list_id: before.list_id, title: "Old client",
      sort_order: before.sort_order, comment: before.comment, done: 0 }),
  };
  check(sent.stage("", { version: request.since + 1, cursor: "", records: [remote] }) === "ok",
    "stage old client response");
  wait(() => sent.finish() === "ok", "older client save");
  check(a.task().done && a.task().title === "Old client" && adapter.uploads(1).writes.length === 1,
    "old client rename during upload retains tick and queues merged record");
  const switched = a.store.sync("another-node");
  const pull = switched.startSync().exchange;
  if (!pull) throw new Error("missing new node exchange");
  check(!pull.request().writes.length && pull.stage("", { version: 0, cursor: "", records: [] }) === "ok",
    "switch pulls before upload");
  wait(() => pull.finish() === "ok", "switch save");
  check(switched.uploads(10).writes.length === 3 && !adapter.uploads(10).writes.length,
    "new node gets live records and deletion, old cursor invalidated");
}
