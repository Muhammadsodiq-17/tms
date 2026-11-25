import { en } from "./messages/en";
import { ru } from "./messages/ru";
import { uz } from "./messages/uz";
import type { MessageKey } from "./messages/uz";
import type { AppLocale } from "./locales";

export * from "./locales";
export type { MessageKey } from "./messages/uz";

export type MessageParams = Readonly<Record<string, string | number>>;

export const messages: Readonly<Record<AppLocale, Readonly<Record<MessageKey, string>>>> = { uz, ru, en };

/** Replaces {name} placeholders. A placeholder without a matching param is left as written. */
export function translate(locale: AppLocale, key: MessageKey, params?: MessageParams): string {
  const template = messages[locale][key];
  if (params === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export type Translator = (key: MessageKey, params?: MessageParams) => string;

export function createTranslator(locale: AppLocale): Translator {
  return (key, params) => translate(locale, key, params);
}