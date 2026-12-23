# Lists

Keep everyday tasks in named lists, add notes and priorities, and check things off.
Use Lists on its own or inside Breeze with the same interface.

Lists are stored on this device under the selected account. Breeze retains its
existing list documents and read-only import from older installations.

`backup.ts` writes all lists as readable JSON and adds the lists of such a file. Lists
carry no times, so an import only adds: what is here stays, and a list or task that was
deleted here comes back.

Verification: the native storage fixture covers account, conflict, backup and
pending write checks. Use isolated storage and a private display.

```sh
../../ziran/ziran build tests/storage.tsx --target native -o /mnt/storage/tmp/lists-storage-check
python3 tests/run-storage.py /mnt/storage/tmp/lists-storage-check
../../ziran/ziran run tests/backup.ts
```

TypeScript, native source checking and full ZX/native builds pass. Private native
GUI checks at 390px verified creating a list, adding/editing/checking a task,
editing its note and switching lists.
The 940px interaction check and revised shared-modal interaction check remain
unverified after GUI automation was paused.
