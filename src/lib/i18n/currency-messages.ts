import type { AppLocale } from "./locales";

const uz = {
  title: "Valyuta kurslari",
  intro: "Chet el valyutalarining bazaviy valyutaga nisbatan kursini kiriting.",
  base: "Bazaviy valyuta",
  hint: "Misol: 1 USD = 12650.50 UZS. Kursni 6 xonagacha kasr bilan kiriting.",
  never: "Hali kiritilmagan",
  updated: "Oxirgi yangilanish",
  readonly: "Kurslarni faqat koʻrish mumkin",
  save: "Saqlash",
  saved: "Saqlandi",
  error: "Amal bajarilmadi",
  "error.invalid": "Kurs notoʻgʻri. Noldan katta son kiriting.",
  "error.forbidden": "Kursni oʻzgartirishga ruxsat yoʻq",
  "access.denied": "Bu sahifaga ruxsat yoʻq",
  "history.title": "Oʻzgarishlar tarixi",
  "history.show": "Tarixni koʻrsatish",
  "history.hide": "Tarixni yashirish",
  "history.empty": "Oʻzgarishlar hali yoʻq",
};

export type CurrencyMessageKey = keyof typeof uz;
export type CurrencyMessages = Readonly<Record<CurrencyMessageKey, string>>;

const ru: CurrencyMessages = {
  title: "Курсы валют",
  intro: "Укажите курс каждой иностранной валюты к базовой валюте компании.",
  base: "Базовая валюта",
  hint: "Пример: 1 USD = 12650.50 UZS. Допускается до 6 знаков после запятой.",
  never: "Ещё не задан",
  updated: "Последнее обновление",
  readonly: "Курсы доступны только для просмотра",
  save: "Сохранить",
  saved: "Сохранено",
  error: "Действие не выполнено",
  "error.invalid": "Неверный курс. Введите число больше нуля.",
  "error.forbidden": "Нет права менять курсы",
  "access.denied": "Нет доступа к этой странице",
  "history.title": "История изменений",
  "history.show": "Показать историю",
  "history.hide": "Скрыть историю",
  "history.empty": "Изменений пока нет",
};

const en: CurrencyMessages = {
  title: "Exchange rates",
  intro: "Set the rate of each foreign currency against the company base currency.",
  base: "Base currency",
  hint: "Example: 1 USD = 12650.50 UZS. Up to 6 decimal places.",
  never: "Not set yet",
  updated: "Last updated",
  readonly: "Rates are view-only for you",
  save: "Save",
  saved: "Saved",
  error: "The action failed",
  "error.invalid": "Invalid rate. Enter a number greater than zero.",
  "error.forbidden": "You may not change rates",
  "access.denied": "You do not have access to this page",
  "history.title": "Change history",
  "history.show": "Show history",
  "history.hide": "Hide history",
  "history.empty": "No changes yet",
};

export const currencyMessages: Readonly<Record<AppLocale, CurrencyMessages>> = { uz, ru, en };