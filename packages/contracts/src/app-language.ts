export const APP_LANGUAGES = [
  "system",
  "en",
  "ar",
  "de",
  "es",
  "fr",
  "he",
  "id",
  "it",
  "ja",
  "ko",
  "nl",
  "pl",
  "pt",
  "ru",
  "th",
  "tr",
  "zh",
  "zh-Hant",
] as const;

export type AppLanguage = (typeof APP_LANGUAGES)[number];

declare const __OPENBOT_X_BUILD__: boolean;
export const OPENBOT_X_BUILD = typeof __OPENBOT_X_BUILD__ !== "undefined" && __OPENBOT_X_BUILD__;

export function isOpenBotXAppName(name: string | null | undefined): boolean {
  return name === "OpenBot X" || name === "Rakitron";
}

export function openBotXLanguage(language: AppLanguage): "en" | "id" {
  return language === "id" ? "id" : "en";
}

export const DEFAULT_APP_LANGUAGE: AppLanguage = "system";

export interface AppLanguagePreference {
  language: AppLanguage;
}

export type SetAppLanguagePreferenceInput = AppLanguagePreference;

export function isAppLanguage(value: unknown): value is AppLanguage {
  return APP_LANGUAGES.some((language) => language === value);
}
