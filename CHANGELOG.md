# Changelog

## Unreleased
- Editing a task keeps the other lists in place without rebuilding their rows.

- Sync large lists in fewer requests and reduce the batch if the server refuses it.
- Sync lists and tasks across signed-in devices and keep edits on this device while sync is paused.
- Keep independent offline edits and avoid duplicates when two devices migrate the same lists.
- Preserve field timestamps in backups and let you choose whether to restore deleted entries.
- Remove embedded printing and the dependency on Waozi Printing.
- Remove task row underlines.

- Keep the standalone heading compact.

- Extract Breeze Lists into a shared portable app and embedded interface.
- Refresh the native interface after selection, editing and draft input changes.
