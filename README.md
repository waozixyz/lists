# Lists

Keep everyday tasks in named lists, add notes and priorities, and check things off.
Use Lists on its own or inside Breeze with the same interface.

Open the configure icon, then Print, to arrange tasks, blank checkboxes and writing space in Waozi Printing.
The currently selected list is prefilled; other lists remain available in Print.
The same settings are used by Diary, including A5 booklets and separate cover,
front and back passes for independently stapled parts.

Lists are stored on this device under the selected account. Breeze retains its
existing list documents and read-only import from older installations.

Verification: the native storage fixture covers eleven account, conflict and
pending write checks. The printing fixture covers nine selected-list, task-note,
preview-invalidation and native redraw checks. Run each with isolated storage and
a private display:

```sh
../../ziran/ziran build tests/storage.tsx --target native -o /mnt/storage/tmp/lists-storage-check
python3 tests/run-storage.py /mnt/storage/tmp/lists-storage-check
../../ziran/ziran build tests/printing.tsx --target native -o /mnt/storage/tmp/lists-printing-check
python3 tests/run-storage.py /mnt/storage/tmp/lists-printing-check LISTS_PRINTING_COMPLETE
```

TypeScript, native source checking and full ZX/native builds pass. Private native
GUI checks at 390px verified creating a list, adding/editing/checking a task,
editing its note, switching lists and opening Print with the selected list.
The 940px interaction check and revised shared-modal interaction check remain
unverified after GUI automation was paused. No print jobs were submitted.
