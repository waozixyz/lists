import { createPrintSession, PrintPanel } from "waozi/printing/embedded";
import type { PrintSource } from "waozi/printing/model";
import { ListsView } from "./view";
import { t } from "./locale";
import type { ListsSession } from "./session";
export { createListsSession } from "./session";
export type { ListsSession, ListsOptions } from "./session";
export type { Task, TaskList } from "./model";

export function createEmbeddedLists(
  lists: ListsSession,
  locale: () => number = () => 0,
) {
  const printing = createPrintSession(
    (): PrintSource | undefined => {
      lists.pollLists();
      if (!lists.scope.value || lists.failed.value) return undefined;
      const selected =
        lists.lists.value.find((item) => item.id === lists.selected.value) ??
        lists.lists.value[0];
      return {
        kind: "lists",
        id: lists.scope.value + ":" + (selected?.id ?? ""),
        title: selected?.name || t(locale(), "tab_elist"),
        lists: (selected
          ? [
              selected,
              ...lists.lists.value.filter((list) => list.id !== selected.id),
            ]
          : []
        ).map((list) => ({
          title: list.name || t(locale(), "elist_default_list"),
          items: list.tasks.map((task) => ({
            text: task.title + (task.note ? "\n" + task.note : ""),
            checked: task.done,
          })),
        })),
      };
    },
    { locale },
  );
  return { lists, printing };
}
export type EmbeddedListsSession = ReturnType<typeof createEmbeddedLists>;
export function EmbeddedLists(props: {
  session: EmbeddedListsSession;
  locale: () => number;
}) {
  return (
    <section>
      <ListsView
        session={props.session.lists}
        locale={props.locale()}
        onPrint={() => props.session.printing.open()}
      />
      <PrintPanel session={props.session.printing} />
    </section>
  );
}
