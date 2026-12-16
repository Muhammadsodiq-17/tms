import type { AppLocale } from "./locales";

const uz = {
  "login.title": "Tizimga kirish",
  "login.subtitle":
    "Telefon raqamingizni kiriting — SMS orqali tasdiqlash kodi yuboramiz. Yangi bo'lsangiz, kompaniyangizni shu yerda yaratasiz.",
  "login.invite": "Taklifni qabul qilish uchun telefon raqamingizni tasdiqlang.",
  "login.phone.label": "Telefon raqami",
  "login.phone.hint": "+998 90 123 45 67",
  "login.phone.invalid": "Raqamni +998 bilan, 9 ta raqam ko'rinishida kiriting.",
  "login.send": "Kod yuborish",
  "login.sending": "Yuborilmoqda…",
  "login.code.label": "Tasdiqlash kodi",
  "login.code.sent": "{phone} raqamiga 6 xonali kod yuborildi.",
  "login.verify": "Tasdiqlash",
  "login.verifying": "Tekshirilmoqda…",
  "login.changePhone": "Raqamni o'zgartirish",
  "login.subtitle.telegram":
    "Telefon raqamingizni kiriting — tasdiqlash kodi Telegram orqali keladi. Yangi bo'lsangiz, kompaniyangizni shu yerda yaratasiz.",
  "login.code.enter": "{phone} raqami uchun 6 xonali kodni kiriting.",
  "login.bot.step1": "Botni oching va Start tugmasini bosing.",
  "login.bot.step2": "Telefon raqamingizni botga yuboring.",
  "login.bot.step3": "Kod chatga keladi — uni shu yerga kiriting.",
  "login.bot.open": "Telegramni ochish",
  "signup.title": "Kompaniyangizni yarating",
  "signup.subtitle": "Raqamingiz tasdiqlandi. Kompaniya ma'lumotlarini kiriting — siz uning egasi bo'lasiz.",
  "signup.company": "Kompaniya nomi",
  "signup.name": "Ismingiz",
  "signup.submit": "Kompaniyani yaratish",
  "signup.submitting": "Yaratilmoqda…",
  "error.OTP_EXPIRED": "Kod muddati tugagan yoki yuborilmagan. Yangi kod so'rang.",
  "error.OTP_INVALID": "Kod noto'g'ri. Qolgan urinishlar: {left}.",
  "error.OTP_LOCKED": "Urinishlar tugadi. Yangi kod so'rang.",
  "error.RATE_LIMITED": "Juda ko'p urinish. {seconds} soniyadan keyin qayta urinib ko'ring.",
  "error.USER_BLOCKED": "Hisobingiz bloklangan. Kompaniya egasiga murojaat qiling.",
  "error.INVITE_EXPIRED": "Taklif muddati tugagan. Kompaniya egasidan qayta taklif so'rang.",
  "error.INVITE_INVALID": "Taklif havolasi yaroqsiz yoki allaqachon ishlatilgan.",
  "error.PHONE_IN_USE": "Bu raqam boshqa hisobga biriktirilgan.",
  "error.SMS_UNAVAILABLE": "SMS yuborib bo'lmadi. Birozdan keyin urinib ko'ring.",
  "error.SIGNUP_TICKET_INVALID": "Tasdiqlash muddati tugadi. Raqamni qaytadan kiriting.",
  "error.VALIDATION_FAILED": "Kiritilgan ma'lumotlarni tekshiring.",
  "error.GENERIC": "Xatolik yuz berdi. Qayta urinib ko'ring.",
  "error.NETWORK": "Tarmoq xatosi. Ulanishni tekshiring.",
} as const;

export type AuthMessageKey = keyof typeof uz;

const ru: Record<AuthMessageKey, string> = {
  "login.title": "Вход в систему",
  "login.subtitle":
    "Введите номер телефона — мы отправим код подтверждения по SMS. Если вы новый пользователь, здесь же создадите свою компанию.",
  "login.invite": "Чтобы принять приглашение, подтвердите свой номер телефона.",
  "login.phone.label": "Номер телефона",
  "login.phone.hint": "+998 90 123 45 67",
  "login.phone.invalid": "Введите номер с +998 и 9 цифрами.",
  "login.send": "Отправить код",
  "login.sending": "Отправка…",
  "login.code.label": "Код подтверждения",
  "login.code.sent": "6-значный код отправлен на номер {phone}.",
  "login.verify": "Подтвердить",
  "login.verifying": "Проверка…",
  "login.changePhone": "Изменить номер",
  "login.subtitle.telegram":
    "Введите номер телефона — код подтверждения придёт в Telegram. Если вы новый пользователь, здесь же создадите свою компанию.",
  "login.code.enter": "Введите 6-значный код для номера {phone}.",
  "login.bot.step1": "Откройте бота и нажмите Start.",
  "login.bot.step2": "Отправьте боту свой номер телефона.",
  "login.bot.step3": "Код придёт в чат — введите его здесь.",
  "login.bot.open": "Открыть Telegram",
  "signup.title": "Создайте свою компанию",
  "signup.subtitle": "Номер подтверждён. Укажите данные компании — вы станете её владельцем.",
  "signup.company": "Название компании",
  "signup.name": "Ваше имя",
  "signup.submit": "Создать компанию",
  "signup.submitting": "Создание…",
  "error.OTP_EXPIRED": "Срок действия кода истёк или код не отправлялся. Запросите новый код.",
  "error.OTP_INVALID": "Неверный код. Осталось попыток: {left}.",
  "error.OTP_LOCKED": "Попытки закончились. Запросите новый код.",
  "error.RATE_LIMITED": "Слишком много попыток. Повторите через {seconds} сек.",
  "error.USER_BLOCKED": "Ваша учётная запись заблокирована. Обратитесь к владельцу компании.",
  "error.INVITE_EXPIRED": "Срок приглашения истёк. Попросите владельца компании пригласить вас снова.",
  "error.INVITE_INVALID": "Ссылка-приглашение недействительна или уже использована.",
  "error.PHONE_IN_USE": "Этот номер уже привязан к другой учётной записи.",
  "error.SMS_UNAVAILABLE": "Не удалось отправить SMS. Попробуйте чуть позже.",
  "error.SIGNUP_TICKET_INVALID": "Время подтверждения истекло. Введите номер заново.",
  "error.VALIDATION_FAILED": "Проверьте введённые данные.",
  "error.GENERIC": "Произошла ошибка. Попробуйте ещё раз.",
  "error.NETWORK": "Ошибка сети. Проверьте подключение.",
};

const en: Record<AuthMessageKey, string> = {
  "login.title": "Sign in",
  "login.subtitle":
    "Enter your phone number and we will text you a verification code. New here? You will create your company right after.",
  "login.invite": "Verify your phone number to accept the invitation.",
  "login.phone.label": "Phone number",
  "login.phone.hint": "+998 90 123 45 67",
  "login.phone.invalid": "Enter the number with +998 followed by 9 digits.",
  "login.send": "Send code",
  "login.sending": "Sending…",
  "login.code.label": "Verification code",
  "login.code.sent": "A 6-digit code was sent to {phone}.",
  "login.verify": "Verify",
  "login.verifying": "Checking…",
  "login.changePhone": "Change number",
  "login.subtitle.telegram":
    "Enter your phone number and get a verification code in Telegram. New here? You will create your company right after.",
  "login.code.enter": "Enter the 6-digit code for {phone}.",
  "login.bot.step1": "Open the bot and press Start.",
  "login.bot.step2": "Share your phone number with the bot.",
  "login.bot.step3": "The code arrives in the chat. Enter it here.",
  "login.bot.open": "Open Telegram",
  "signup.title": "Create your company",
  "signup.subtitle": "Your number is verified. Enter your company details: you will be its owner.",
  "signup.company": "Company name",
  "signup.name": "Your name",
  "signup.submit": "Create company",
  "signup.submitting": "Creating…",
  "error.OTP_EXPIRED": "The code has expired or was never sent. Request a new one.",
  "error.OTP_INVALID": "Wrong code. Attempts left: {left}.",
  "error.OTP_LOCKED": "No attempts left. Request a new code.",
  "error.RATE_LIMITED": "Too many attempts. Try again in {seconds} seconds.",
  "error.USER_BLOCKED": "Your account is blocked. Contact the company owner.",
  "error.INVITE_EXPIRED": "The invitation has expired. Ask the company owner to invite you again.",
  "error.INVITE_INVALID": "The invitation link is invalid or already used.",
  "error.PHONE_IN_USE": "This number is already linked to another account.",
  "error.SMS_UNAVAILABLE": "The SMS could not be sent. Try again shortly.",
  "error.SIGNUP_TICKET_INVALID": "Verification timed out. Enter your number again.",
  "error.VALIDATION_FAILED": "Please check the entered data.",
  "error.GENERIC": "Something went wrong. Please try again.",
  "error.NETWORK": "Network error. Check your connection.",
};

export const authMessages: Readonly<Record<AppLocale, Readonly<Record<AuthMessageKey, string>>>> = { uz, ru, en };

export function fillTemplate(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}