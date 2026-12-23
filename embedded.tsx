import { ListsView } from "./view";
import type { ListsSession } from "./session";
export { createListsSession } from "./session";
export type { ListsSession, ListsOptions } from "./session";
export type { Task, TaskList } from "./model";

export function createEmbeddedLists(lists: ListsSession) {
  return { lists };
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
      />
    </section>
  );
}
export type { OldRows, Row, TaskRow } from "./records";
