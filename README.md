# Lists

Keep everyday tasks in named lists, add notes and priorities, and check things off.
Use Lists on its own or inside Breeze with the same interface.

Guest lists stay on the device. Signed-in lists use Entity’s encrypted records on
the preferred profile node. Each list and task has its own record. The local
document keeps field timestamps, deletions, and pending edits across restarts.

Breeze can pass `syncEnabled: () => boolean` to `createListsSession` and call
`pollLists()` every frame, including while another page is open. The default is
on for signed-in accounts. A pause stops the network client. Local writes and
`listWriteResult` continue. Resuming pulls the node’s changes before uploading.

`loadInitial` still imports visible lists into an empty document. For migrations
with legacy timestamps, pass `loadOriginal` instead. It returns `OldRows` with
`lists` and `tasks`, including deleted rows, using Unix seconds. Lists compares
those rows with the existing version 1 document on first open. The version 1
backup API still adds missing entries and preserves current tasks by id.

Run synthetic checks with a local Mesh binary at `../mesh-server/mesh`.

```sh
export MAKEFLAGS=-j1 ZIRAN_JOBS=1
nice -n 15 ../../ziran/ziran build tests/storage.tsx --target native -o build/check-storage
nice -n 15 ../../ziran/tools/private-app python3 tests/run-storage.py build/check-storage
nice -n 15 ../../ziran/ziran build tests/sync.ts --target native -o build/check-sync
nice -n 15 ../../ziran/tools/private-app python3 tests/run-sync.py
```
