const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./database.sqlite');

db.all("PRAGMA table_info(friends)", (err, rows) => {
  if (err) return console.error(err);
  console.table(rows);
  db.close();
});
