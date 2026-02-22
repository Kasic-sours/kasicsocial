# SocialSite — Minimal Web Version (Registration + Email Confirmation)

## Что внутри
- Node.js + Express сервер
- SQLite база (файл `database.sqlite`)
- Регистрация с подтверждением по коду (6 цифр) через email (nodemailer)
- Простые страницы: register, verify
- Тёмная мягкая тема (CSS)

## Быстрый старт (на твоём компьютере)
1. Убедись, что установлен Node.js (версия 14+).
2. Распакуй архив и открой папку в VS Code или терминале.
3. Установи зависимости:
   ```bash
   npm install
   ```
4. Открой файл `config.js` и впиши свои данные почты (SMTP). Пример для Gmail (может потребоваться создание app password):
   ```js
   module.exports = {
     smtp: {
       host: "smtp.gmail.com",
       port: 465,
       secure: true,
       auth: { user: "your@gmail.com", pass: "your_app_password" }
     },
     siteUrl: "http://localhost:3000"
   };
   ```
5. Запусти сервер:
   ```bash
   node server.js
   ```
6. Открой в браузере: http://localhost:3000/register

## Что тестируется
- При регистрации на указанный email будет отправлен 6-значный код.
- После ввода кода аккаунт помечается как подтверждённый.

## Замечания
- Для тестовой отправки писем с Gmail желательно использовать App Password (если включена 2FA).
- В продакшне хранение секретов в `config.js` — плохо. Используй переменные окружения.
- Это минимальный учебный пример — расширим его дальше (чат, друзья, звонки) по твоему желанию.
