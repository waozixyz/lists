import { documents } from "ziran/storage/documents";
import { accountSync, type AccountSync } from "waozi/entity/inbe-sync";
import {
  signedInAccount as identity,
  accountSession,
  accountStatus,
  profile,
} from "waozi/entity/profile";
import { acceptsLists, type ListsStore } from "./store";

export interface ListsAccount {
  owner: string;
  node: string;
}

/** The account that is signed in, once its node is known. */
export function signedInAccount(): ListsAccount | undefined {
  const owner = identity.value,
    { owner_id, nodes, preferred } = profile.value;
  const node = nodes[preferred] ?? "";
  return accountStatus.value !== "ok" || owner === "" || owner_id !== owner || node === ""
    ? undefined
    : { owner, node };
}

/** Syncs the lists through the node of the account. Undefined while its keys can't be
    read. */
export function connectLists(
  account: ListsAccount,
  store: ListsStore,
  current: () => boolean,
): AccountSync | undefined {
  const session = accountSession(),
    saved = session?.store.read();
  if (
    session === undefined ||
    session.store.local(account.owner) ||
    saved === undefined ||
    !saved.ok ||
    saved.keys === undefined ||
    saved.keys.accountId !== account.owner
  ) {
    return undefined;
  }
  return accountSync(
    account.node,
    saved.keys,
    documents("entity"),
    store.sync(account.node),
    () => session.current() && current(),
    () => {},
    { accepts: acceptsLists },
  );
}
