

## Sign-in codes over Telegram
- Set `OTP_CHANNEL=telegram` and `TELEGRAM_BOT_USERNAME`. In production also set `TELEGRAM_PROVIDER=live` with `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET`.
- Register the webhook: `npx tsx scripts/telegram-webhook.ts set https://host`.
- Check: open the bot, send `/start login`, share your contact, and sign in with the code.
