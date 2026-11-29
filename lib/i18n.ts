"use client";

import { useSyncExternalStore } from "react";
import {
  type Lang,
  categoryLabel,
  getLang,
  getLangServerSnapshot,
  getLangSnapshot,
  roomTypeLabel,
  setLang,
  subscribeLang,
  tr,
} from "./i18nCore";

export {
  type Lang,
  categoryLabel,
  getLang,
  getLangServerSnapshot,
  getLangSnapshot,
  roomTypeLabel,
  setLang,
  subscribeLang,
  tr,
};

export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLangSnapshot, getLangServerSnapshot);
}
