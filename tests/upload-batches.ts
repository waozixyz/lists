import { print } from "ziran";
import { documents } from "ziran/storage/documents";
import { createListsStore } from "../store";

export function main() {
  const store = createListsStore(documents("lists-upload-batches"), "owner-synthetic",
    () => ({ lists: [], tasks: [] }));
  const end = Date.now() + 15000;
  while (store.poll() !== "ok") if (Date.now() > end) throw new Error("load");
  const tasks = Array.from({ length: 202 }, (_, i) => ({
    id: "t" + i, title: "Task " + i, note: "", done: false,
  }));
  if (!store.change([{ id: "inbox", name: "Inbox", tasks }])) throw new Error("change");
  const sync = store.sync("https://fixture.invalid");
  function finish(limit: number, count: number, version: number) {
    const exchange = sync.startSync(true, limit).exchange;
    if (!exchange || exchange.request().writes.length !== count) throw new Error("selection");
    if (exchange.stage("", { version, cursor: "", records: exchange.request().writes }) !== "ok") throw new Error("stage");
    let status = exchange.finish();
    while (status === "pending" && Date.now() < end) status = exchange.finish();
    if (status !== "ok") throw new Error("finish " + status);
  }
  finish(200, 0, 1);
  const full = sync.startSync().exchange?.request().writes ?? [];
  if (full.length !== 200) throw new Error("full batch");
  finish(8, 8, 9);
  const next = sync.startSync().exchange?.request().writes ?? [];
  if (next.length !== 195 || next[0].sequence !== full[8].sequence) throw new Error("pending tasks");
  print("PASS Lists reduced batch preserves unsent tasks");
}
