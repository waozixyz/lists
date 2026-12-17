import { readData, signal, type Element } from "ziran";
import { Typography } from "ziran/mui/material";
import { languageCodes, languageDirections } from "ziran/i18n/languages";
import { profileTheme } from "waozi/entity/profile";
import {
  accountOwner,
  accountStatus,
  cancelAccount,
  ProfilePicture,
  ProfileScreen,
  profilePicture,
  profileLanguage,
  startStandaloneAccounts,
} from "waozi/entity/profile";
import "ziran/mui/palette.css";
import "ziran/mui/foundation.css";
import "ziran/mui/typography.css";
import "ziran/mui/controls.css";
import "ziran/mui/selection.css";
import "ziran/mui/surfaces.css";
import "ziran/mui/navigation.css";
import "ziran/mui/layout.css";
import "ziran/mui/progress.css";
import "ziran/mui/accordion.css";
import "ziran/mui/platform.css";
import { createEmbeddedLists, EmbeddedLists } from "./embedded";
import { createListsSession } from "./session";
import { t } from "./locale";
import "./standalone.css";

const accountPage = signal<Element | undefined>(undefined);
const lists = createListsSession({
  scope: () =>
    accountStatus.value === "ok"
      ? accountOwner.value
        ? "owner-" + accountOwner.value
        : "local-guest"
      : undefined,
});
const embedded = createEmbeddedLists(lists, () => language.value);
const language = signal(0),
  style = signal("visibility:hidden"),
  themeClass = signal("mui");
let frameUi: ((time: number) => boolean) | undefined;

function startUi() {
  const appearance = profileTheme();
  const frameAccounts = startStandaloneAccounts(
    undefined,
    undefined,
    undefined,
    "lists",
  );
  const storedLocale = readData<number>("entity", "language", 0);
  const deviceLocale =
    languageCodes[storedLocale] === undefined ? 0 : storedLocale;
  language.value = deviceLocale;
  style.value = appearance.style();
  themeClass.value = appearance.className();
  return (time: number) => {
    const themeChanged = appearance.frame(time);
    if (themeChanged) {
      style.value = appearance.style();
      themeClass.value = appearance.className();
    }
    const accountChanged = frameAccounts();
    const code = profileLanguage();
    let locale = deviceLocale;
    for (let i = 0; i < languageCodes.length; i++) {
      if (languageCodes[i] === code) {
        locale = i;
        break;
      }
    }
    const languageChanged = language.value !== locale;
    language.value = locale;
    return themeChanged || accountChanged || languageChanged;
  };
}

function frame(time: number): boolean {
  const ui = frameUi;
  let uiChanged = true;
  if (ui === undefined) {
    frameUi = startUi();
  } else {
    uiChanged = ui(time);
  }
  const listChanged = lists.pollLists();
  const printChanged = embedded.printing.frame();
  return uiChanged || listChanged || printChanged;
}

function closeProfile() {
  accountPage.value = undefined;
}

function openProfile() {
  // Keep the same dialog state across journal and account refreshes for this visit.
  accountPage.value = (
    <ProfileScreen
      active={() => accountPage.value !== undefined}
      locale={() => language.value}
      onBack={closeProfile}
      unlocked={() => false}
    />
  );
}

function ListsApp() {
  const locale = language.value;
  return (
    <main
      className={themeClass.value + " lists"}
      style={style.value}
      lang={languageCodes[locale]}
      dir={languageDirections[locale]}
      onFrame={frame}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !accountPage.value) {
          return false;
        }
        cancelAccount();
        closeProfile();
        return true;
      }}
    >
      {accountPage.value ?? (
        <div className="lists-standalone">
          <header className="lists-profile-bar">
            <Typography component="h1" variant="h6">
              {t(locale, "tab_elist")}
            </Typography>
            <button
              id="lists-account"
              aria-label={t(locale, "account_label")}
              title={t(locale, "account_label")}
              onClick={openProfile}
            >
              <ProfilePicture
                choice={() => profilePicture("entity")}
                size={40}
                label={() => t(language.value, "account_label")}
                avatar={true}
              />
            </button>
          </header>
          <EmbeddedLists session={embedded} locale={() => language.value} />
        </div>
      )}
    </main>
  );
}

export default (
  <window title="Lists" w={760} h={780}>
    <ListsApp />
  </window>
);
