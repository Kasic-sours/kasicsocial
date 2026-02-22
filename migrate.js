import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// правильный путь — база в корне проекта
const dbPath = path.join(__dirname, 'database.sqlite');

const db = await open({
  filename: dbPath,
  driver: sqlite3.Database
});

try {
  await db.exec("ALTER TABLE friends ADD COLUMN user_id INTEGER;");
  console.log("✅ Колонка user_id успешно добавлена!");
} catch (e) {
  console.error("Ошибка миграции:", e);
} finally {
  await db.close();
}
