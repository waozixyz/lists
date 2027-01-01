import type { Catalog } from "ziran/i18n/resources";
import { createResourceI18n } from "ziran/i18n/resources";
import { languageCodes } from "ziran/i18n/languages";

// One catalog per language code, following the Entity language list. The
// English catalog covers the codes without a translation yet.
import catalogEn from "./i18n/en.txt?resource";
import catalogDe from "./i18n/de.txt?resource";
import catalogEs from "./i18n/es.txt?resource";
import catalogCs from "./i18n/cs.txt?resource";
import catalogFr from "./i18n/fr.txt?resource";
import catalogPt from "./i18n/pt.txt?resource";
import catalogRu from "./i18n/ru.txt?resource";
import catalogJa from "./i18n/ja.txt?resource";
import catalogKo from "./i18n/ko.txt?resource";
import catalogZh from "./i18n/zh.txt?resource";

const translated: Record<string, Catalog> = {
  en: catalogEn,
  de: catalogDe,
  es: catalogEs,
  cs: catalogCs,
  fr: catalogFr,
  pt: catalogPt,
  ru: catalogRu,
  ja: catalogJa,
  ko: catalogKo,
  zh: catalogZh,
};

export const t = createResourceI18n(
  languageCodes.map((code) => translated[code] ?? catalogEn),
);
