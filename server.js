// server.js
const multer = require('multer');
const express = require('express');
const bodyParser = require('body-parser');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const nodemailer = require('nodemailer');
const bcrypt = require('bcrypt');
const session = require('express-session');
const { smtp, siteUrl, sessionSecret } = require('./config');

const app = express();
const uploadDir = path.join(__dirname, 'uploads');
const fs = require('fs');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, unique + path.extname(file.originalname));
  }
});
const upload = multer({ storage });

const dbFile = path.join(__dirname, 'database.sqlite');
const db = new sqlite3.Database(dbFile);

app.use('/uploads', express.static(uploadDir));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// session (MemoryStore — только для разработки)
app.use(session({
  secret: sessionSecret || 'dev-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 24 } // 1 day
}));

// init db
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE,
    password TEXT,
    verified INTEGER DEFAULT 0,
    verification_code TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // friends table: requester -> recipient
db.run(`CREATE TABLE IF NOT EXISTS friends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requester INTEGER NOT NULL,
  recipient INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'accepted' | 'rejected'
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(requester, recipient)
)`);

  // добавляем недостающие колонки, если их ещё нет
db.run(`ALTER TABLE users ADD COLUMN username TEXT`, () => {});
db.run(`ALTER TABLE users ADD COLUMN status TEXT`, () => {});
db.run(`ALTER TABLE users ADD COLUMN avatar TEXT`, () => {});

});

// nodemailer transporter
const transporter = nodemailer.createTransport(smtp);

// helper: require login
function requireAuth(req, res, next) {
  if (req.session && req.session.userId) return next();
  res.redirect('/login');
}

// pages
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'views', 'login.html')));
app.get('/', (req, res) => res.redirect('/register'));
app.get('/register', (req, res) => res.sendFile(path.join(__dirname, 'views', 'register.html')));
app.get('/friends', (req, res) => res.sendFile(path.join(__dirname, 'views', 'friends.html')));
app.get('/verify', (req, res) => res.sendFile(path.join(__dirname, 'views', 'verify.html')));
app.get('/profile', requireAuth, (req, res) => res.sendFile(path.join(__dirname, 'views', 'profile.html')));

// register handler
app.post('/register', async (req, res) => {
  const { email, password } = req.body;
  if(!email || !password) return res.status(400).send('Email and password required');
  try {
    const hashed = await bcrypt.hash(password, 10);
    const code = Math.floor(100000 + Math.random()*900000).toString();
    db.run(`INSERT INTO users (email, password, verification_code) VALUES (?, ?, ?)`, [email, hashed, code], function(err) {
      if(err) {
        console.error(err);
        return res.status(400).send('Error: maybe email already used');
      }
      // send email
      const mailOptions = {
        from: smtp.auth.user,
        to: email,
        subject: "Your verification code",
        text: "Your verification code: " + code
      };
      transporter.sendMail(mailOptions, (error, info) => {
        if(error) {
          console.error('Mail error', error);
          return res.status(500).send('Failed to send verification email. Check server logs and SMTP settings.');
        }
        // redirect to verify page with email param
        res.redirect('/verify?email=' + encodeURIComponent(email));
      });
    });
  } catch(e) {
    console.error(e);
    res.status(500).send('Server error');
  }
});

// verify handler
app.post('/verify', (req, res) => {
  const { email, code } = req.body;
  if(!email || !code) return res.status(400).send('Email and code required');
  db.get(`SELECT id, verification_code, verified FROM users WHERE email = ?`, [email], (err, row) => {
    if(err || !row) return res.status(400).send('User not found');
    if(row.verified) return res.send('Already verified. You can log in.');
    if(row.verification_code === code) {
      db.run(`UPDATE users SET verified = 1, verification_code = NULL WHERE id = ?`, [row.id], function(err2) {
        if(err2) {
          console.error(err2);
          return res.status(500).send('DB error');
        }
        res.sendFile(path.join(__dirname, 'views', 'verified.html'));
      });
    } else {
      return res.status(400).send('Wrong code');
    }
  });
});

// login handler
app.post('/login', (req, res) => {
  const { email, password } = req.body;
  if(!email || !password) return res.status(400).send('Email and password required');
  db.get(`SELECT id, password, verified FROM users WHERE email = ?`, [email], async (err, row) => {
    if(err || !row) return res.status(400).send('Invalid email or password');
    if(!row.verified) return res.status(403).send('Email not verified. Please verify your email first.');
    const match = await bcrypt.compare(password, row.password);
    if(!match) return res.status(400).send('Invalid email or password');
    // set session
    req.session.userId = row.id;
    req.session.email = email;
    res.redirect('/profile');
  });
});

// logout
app.get('/logout', (req, res) => {
  req.session.destroy(err => {
    res.redirect('/login');
  });
});

// whoami — возвращает данные текущего пользователя (для profile.html)
app.get('/whoami', (req, res) => {
  if (req.session && req.session.userId) {
    db.get(`SELECT email, username, status, avatar FROM users WHERE id = ?`, [req.session.userId], (err, row) => {
      if (err || !row) return res.status(500).json({ error: 'DB error' });
      res.json(row);
    });
  } else {
    res.status(401).json({ error: 'not authenticated' });
  }
});

// найти пользователей (по email или username) — exclude self
app.get('/users', (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);
  const like = `%${q}%`;
  db.all(`SELECT id, email, username, avatar FROM users
          WHERE (email LIKE ? OR username LIKE ?) AND id != ?
          LIMIT 20`, [like, like, req.session.userId || 0], (err, rows) => {
    if (err) return res.status(500).json({ error: 'DB' });
    res.json(rows);
  });
});

// отправить заявку в друзья
app.post('/friend-request', (req, res) => {
  if (!req.session.userId) return res.status(401).send('Not logged in');
const requester = req.session.userId;
const recipient = parseInt(req.body.recipient, 10);
  if (!recipient || requester === recipient) return res.status(400).send('Bad recipient');

  // сначала проверим, нет ли обратной/существующей записи
  db.get(`SELECT * FROM friends WHERE (requester = ? AND recipient = ?) OR (requester = ? AND recipient = ?)`,
    [requester, recipient, recipient, requester], (err, row) => {
      if (err) return res.status(500).send('DB error');
      if (row) {
        if (row.status === 'pending') return res.status(400).send('Request already pending');
        if (row.status === 'accepted') return res.status(400).send('Already friends');
      }
      // вставляем заявку
      db.run(`INSERT INTO friends (requester, recipient, status) VALUES (?, ?, 'pending')`, [requester, recipient], function(err2) {
        if (err2) return res.status(500).send('DB error');
        res.send('Request sent');
      });
    });
});

// просмотреть входящие заявки (к тебе)
app.get('/friend-requests', (req, res) => {
  if (!req.session.userId) return res.status(401).json([]);
  const me = req.session.userId;
  db.all(`SELECT f.id, f.requester, u.username, u.email, u.avatar, f.created_at
          FROM friends f JOIN users u ON f.requester = u.id
          WHERE f.recipient = ? AND f.status = 'pending'`, [me], (err, rows) => {
    if (err) return res.status(500).json([]);
    res.json(rows);
  });
});

// ответить на заявку: action = 'accept' | 'reject'
app.post('/friend-respond', (req, res) => {
  if (!req.session.userId) return res.status(401).send('Not logged in');
  const me = req.session.userId;
  const requestId = parseInt(req.body.requestId, 10);
  const action = req.body.action;
  if (!requestId || !['accept','reject'].includes(action)) return res.status(400).send('Bad params');

  // убедимся, что заявка к нам
  db.get(`SELECT * FROM friends WHERE id = ? AND recipient = ?`, [requestId, me], (err, row) => {
    if (err || !row) return res.status(400).send('Request not found');
    const newStatus = action === 'accept' ? 'accepted' : 'rejected';
    db.run(`UPDATE friends SET status = ? WHERE id = ?`, [newStatus, requestId], function(e) {
      if (e) return res.status(500).send('DB error');
      // если приняли — создадим зеркальную запись accepted для быстрого поиска друзей (optional)
      if (action === 'accept') {
        // можно оставить одну запись со статусом accepted, либо вставить зеркальную - но для простоты оставим одну запись
      }
      res.send('OK');
    });
  });
});

// список друзей (accepted) — вернёт id, username, avatar
app.get('/friends', (req, res) => {
  if (!req.session.userId) return res.status(401).json([]);
  const me = req.session.userId;
  // считаем друзей по двум направлениям: where requester=me and status=accepted -> recipient; or recipient=me and status=accepted -> requester
  db.all(`
    SELECT u.id, u.username, u.email, u.avatar FROM users u
    WHERE u.id IN (
      SELECT recipient FROM friends WHERE requester = ? AND status = 'accepted'
      UNION
      SELECT requester FROM friends WHERE recipient = ? AND status = 'accepted'
    )
  `, [me, me], (err, rows) => {
    if (err) return res.status(500).json([]);
    res.json(rows);
  });
});

// поиск друзей
app.get('/search-friend', (req, res) => {
  const q = req.query.q?.trim();
  if (!q) return res.json([]);
  db.all(
    `SELECT id, email, username FROM users WHERE email LIKE ? OR username LIKE ? LIMIT 10`,
    [`%${q}%`, `%${q}%`],
    (err, rows) => {
      if (err) return res.status(500).json([]);
      // исключаем самого себя
      const result = rows.filter(r => r.id !== req.session.userId);
      res.json(result);
    }
  );
});

db.run(`CREATE TABLE IF NOT EXISTS friends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requester INTEGER NOT NULL,
  recipient INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(requester, recipient)
)`);


// добавить друга
app.post('/add-friend', (req, res) => {
  const userId = req.session.userId;
  const { friendId } = req.body;
  if (!userId || !friendId) return res.status(400).send('Missing fields');
  db.run(`INSERT INTO friends (user_id, recipient) VALUES (?, ?)`, [userId, friendId], err => {
    if (err) {
      console.error(err);
      return res.status(500).send('DB error');
    }
    res.send('Friend request sent');
  });
});

// обновление профиля
app.post('/update-profile', (req, res) => {
  if (!req.session.userId) return res.status(401).send('Not logged in');
  const { username, status } = req.body;

  db.run(
    `UPDATE users SET username = COALESCE(?, username), status = COALESCE(?, status) WHERE id = ?`,
    [username, status, req.session.userId],
    err => {
      if (err) return res.status(500).send('DB error');
      res.send('Profile updated');
    }
  );
});


// загрузка аватара
app.post('/upload-avatar', upload.single('avatar'), (req, res) => {
  if (!req.session.userId) return res.status(401).send('Not logged in');
  const avatarPath = '/uploads/' + req.file.filename;
  db.run(`UPDATE users SET avatar = ? WHERE id = ?`, [avatarPath, req.session.userId], err => {
    if (err) return res.status(500).send('DB error');
    res.json({ avatar: avatarPath });
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Server running on http://localhost:' + PORT));
