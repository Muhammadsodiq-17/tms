import type { AppLocale } from "@/lib/i18n/locales";

const uz = {
  help: "Buyruqlar:\n/order — joriy buyurtma\n/loading — yuklashni boshlash\n/transit — yoʻlga chiqdim\n/delivered — yetkazib berdim",
  linked: "Hisob ulandi. /help — buyruqlar roʻyxati.",
  invalidCode: "Kod notoʻgʻri yoki muddati tugagan.",
  notLinked: "Hisob ulanmagan. Sozlamalardan ulash kodini oling va shu yerga yuboring.",
  ambiguous: "Bu chat bir nechta kompaniyaga ulangan. Ortiqcha ulanishlarni sozlamalardan uzing.",
  driverOnly: "Bu buyruq faqat haydovchilar uchun.",
  forbidden: "Ruxsat yoʻq.",
  noOrder: "Faol buyurtma yoʻq.",
  order: "{number}: {from} → {to}\n{cargo}, {kg} kg\nHolat: {status}",
  moved: "{number}: {status}",
  notNow: "Hozir bu amal mumkin emas. Holat: {status}",
  failed: "Amal bajarilmadi.",
};

export type BotKey = keyof typeof uz;
type BotMessages = Readonly<Record<BotKey, string>>;

const ru: BotMessages = {
  help: "Команды:\n/order — текущий заказ\n/loading — начать загрузку\n/transit — выехал\n/delivered — доставил",
  linked: "Аккаунт привязан. /help — список команд.",
  invalidCode: "Код неверный или истёк.",
  notLinked: "Аккаунт не привязан. Получите код в настройках и отправьте его сюда.",
  ambiguous: "Этот чат привязан к нескольким компаниям. Отвяжите лишние в настройках.",
  driverOnly: "Эта команда только для водителей.",
  forbidden: "Нет доступа.",
  noOrder: "Нет активного заказа.",
  order: "{number}: {from} → {to}\n{cargo}, {kg} кг\nСтатус: {status}",
  moved: "{number}: {status}",
  notNow: "Сейчас это действие недоступно. Статус: {status}",
  failed: "Действие не выполнено.",
};

const en: BotMessages = {
  help: "Commands:\n/order — current order\n/loading — start loading\n/transit — on the road\n/delivered — delivered",
  linked: "Account linked. /help lists the commands.",
  invalidCode: "The code is wrong or has expired.",
  notLinked: "Account not linked. Get a code in settings and send it here.",
  ambiguous: "This chat is linked to several companies. Unlink the extra ones in settings.",
  driverOnly: "This command is for drivers only.",
  forbidden: "Not allowed.",
  noOrder: "No active order.",
  order: "{number}: {from} → {to}\n{cargo}, {kg} kg\nStatus: {status}",
  moved: "{number}: {status}",
  notNow: "That action is not available right now. Status: {status}",
  failed: "The action failed.",
};

const table: Readonly<Record<AppLocale, BotMessages>> = { uz, ru, en };

export function botText(locale: AppLocale, key: BotKey, params: Readonly<Record<string, string | number>> = {}): string {
  return table[locale][key].replace(/\{(\w+)\}/g, (match: string, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}