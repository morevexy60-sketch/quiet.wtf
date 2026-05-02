require('dotenv').config();
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const passport = require('passport');
const DiscordStrategy = require('passport-discord').Strategy;
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const crypto = require('crypto');

const app = express();
const db = new sqlite3.Database('./data.db');

// Initialize database
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    discord_id TEXT PRIMARY KEY,
    username TEXT,
    global_name TEXT,
    avatar TEXT,
    is_admin INTEGER DEFAULT 0,
    is_whitelisted INTEGER DEFAULT 0,
    whitelisted_by TEXT,
    whitelisted_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  
  db.run(`CREATE TABLE IF NOT EXISTS tabs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT,
    name TEXT,
    code TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (discord_id) REFERENCES users(discord_id)
  )`);
  
  db.run(`CREATE TABLE IF NOT EXISTS marketplace (
    id TEXT PRIMARY KEY,
    discord_id TEXT,
    name TEXT,
    description TEXT,
    code TEXT,
    password_hash TEXT,
    pinned INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (discord_id) REFERENCES users(discord_id)
  )`);
  
  db.run(`CREATE TABLE IF NOT EXISTS hwids (
    discord_id TEXT PRIMARY KEY,
    hwid TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (discord_id) REFERENCES users(discord_id)
  )`);
  
  db.run(`CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT,
    username TEXT,
    avatar TEXT,
    message TEXT,
    is_admin INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (discord_id) REFERENCES users(discord_id)
  )`);
});

// Middleware
app.use(express.json());
app.use(session({
  store: new SQLiteStore({ db: 'sessions.db', dir: './' }),
  secret: process.env.SESSION_SECRET || 'change-this-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 } // 7 days
}));

app.use(passport.initialize());
app.use(passport.session());

// Passport Discord strategy
passport.use(new DiscordStrategy({
  clientID: process.env.DISCORD_CLIENT_ID,
  clientSecret: process.env.DISCORD_CLIENT_SECRET,
  callbackURL: process.env.DISCORD_CALLBACK_URL || '/auth/discord/callback',
  scope: ['identify']
}, async (accessToken, refreshToken, profile, done) => {
  try {
    // Check if user is whitelisted
    db.get('SELECT * FROM users WHERE discord_id = ?', [profile.id], (err, user) => {
      if (err) return done(err);
      
      if (!user) {
        // User doesn't exist - check if they're whitelisted
        return done(null, { 
          discord_id: profile.id, 
          username: profile.username,
          global_name: profile.global_name,
          avatar: profile.avatar,
          is_whitelisted: false,
          is_new: true 
        });
      }
      
      // Update user info
      db.run(
        'UPDATE users SET username = ?, global_name = ?, avatar = ? WHERE discord_id = ?',
        [profile.username, profile.global_name, profile.avatar, profile.id],
        (err) => {
          if (err) return done(err);
          done(null, { ...user, username: profile.username, global_name: profile.global_name, avatar: profile.avatar });
        }
      );
    });
  } catch (err) {
    done(err);
  }
}));

passport.serializeUser((user, done) => done(null, user.discord_id));
passport.deserializeUser((discord_id, done) => {
  db.get('SELECT * FROM users WHERE discord_id = ?', [discord_id], (err, user) => {
    done(err, user);
  });
});

// Auth middleware
function requireAuth(req, res, next) {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }
  next();
}

function requireWhitelist(req, res, next) {
  if (!req.user || !req.user.is_whitelisted) {
    return res.status(403).json({ success: false, message: 'Not whitelisted' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || !req.user.is_admin) {
    return res.status(403).json({ success: false, message: 'Not admin' });
  }
  next();
}

// Routes

// Discord OAuth
app.get('/auth/discord', passport.authenticate('discord'));

app.get('/auth/discord/callback', 
  passport.authenticate('discord', { failureRedirect: '/?auth_error=cancelled' }),
  (req, res) => {
    if (!req.user.is_whitelisted && !req.user.is_admin) {
      // Not whitelisted - show error
      req.logout(() => {});
      return res.redirect('/?auth_error=not_whitelisted');
    }
    res.redirect('/');
  }
);

app.get('/auth/logout', (req, res) => {
  req.logout(() => {
    res.redirect('/');
  });
});

app.get('/auth/me', requireAuth, (req, res) => {
  if (!req.user.is_whitelisted && !req.user.is_admin) {
    return res.json({ success: false, error: 'not_whitelisted' });
  }
  res.json({
    success: true,
    discord_id: req.user.discord_id,
    username: req.user.username,
    global_name: req.user.global_name,
    avatar: req.user.avatar,
    is_admin: req.user.is_admin === 1,
    is_whitelisted: req.user.is_whitelisted === 1
  });
});

// Tab management
app.post('/tabs/load', requireAuth, requireWhitelist, (req, res) => {
  db.all('SELECT name, code FROM tabs WHERE discord_id = ?', [req.user.discord_id], (err, tabs) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    db.get('SELECT name FROM tabs WHERE discord_id = ? AND name = (SELECT name FROM hwids WHERE discord_id = ?)', 
      [req.user.discord_id, req.user.discord_id], 
      (err, selected) => {
        res.json({ success: true, tabs: tabs || [], selected_tab: selected ? selected.name : null });
      }
    );
  });
});

app.post('/tabs/save', requireAuth, requireWhitelist, (req, res) => {
  const { name, code } = req.body;
  if (!name) return res.status(400).json({ success: false, message: 'Name required' });
  
  db.get('SELECT id FROM tabs WHERE discord_id = ? AND name = ?', [req.user.discord_id, name], (err, row) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    if (row) {
      db.run('UPDATE tabs SET code = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [code, row.id], (err) => {
        if (err) return res.status(500).json({ success: false, message: err.message });
        res.json({ success: true });
      });
    } else {
      db.run('INSERT INTO tabs (discord_id, name, code) VALUES (?, ?, ?)', [req.user.discord_id, name, code], (err) => {
        if (err) return res.status(500).json({ success: false, message: err.message });
        res.json({ success: true });
      });
    }
  });
});

app.post('/tabs/delete', requireAuth, requireWhitelist, (req, res) => {
  const { name } = req.body;
  db.run('DELETE FROM tabs WHERE discord_id = ? AND name = ?', [req.user.discord_id, name], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true });
  });
});

app.post('/tabs/rename', requireAuth, requireWhitelist, (req, res) => {
  const { old_name, new_name } = req.body;
  db.run('UPDATE tabs SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE discord_id = ? AND name = ?', 
    [new_name, req.user.discord_id, old_name], 
    (err) => {
      if (err) {
        if (err.message.includes('UNIQUE')) {
          return res.status(400).json({ success: false, message: 'Name already exists' });
        }
        return res.status(500).json({ success: false, message: err.message });
      }
      res.json({ success: true });
    }
  );
});

app.post('/tabs/set', requireAuth, requireWhitelist, (req, res) => {
  const { name } = req.body;
  db.run('INSERT OR REPLACE INTO hwids (discord_id, hwid) VALUES (?, ?)', [req.user.discord_id, name], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true });
  });
});

// Marketplace
app.get('/marketplace/list', (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const search = req.query.search || '';
  const limit = 20;
  const offset = (page - 1) * limit;
  
  let sql = `SELECT m.*, u.username as author_username, u.global_name as author_global_name, u.avatar as author_avatar, u.is_admin as is_admin_author 
             FROM marketplace m 
             JOIN users u ON m.discord_id = u.discord_id`;
  let countSql = 'SELECT COUNT(*) as count FROM marketplace m';
  let params = [];
  
  if (search) {
    sql += ' WHERE m.name LIKE ?';
    countSql += ' WHERE name LIKE ?';
    params.push(`%${search}%`);
  }
  
  sql += ' ORDER BY m.pinned DESC, m.updated_at DESC LIMIT ? OFFSET ?';
  
  db.get(countSql, params, (err, countRow) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    db.all(sql, [...params, limit, offset], (err, rows) => {
      if (err) return res.status(500).json({ success: false, message: err.message });
      
      const configs = rows.map(r => ({
        id: r.id,
        name: r.name,
        description: r.description,
        has_password: !!r.password_hash,
        pinned: r.pinned === 1,
        author_discord_id: r.discord_id,
        author_username: r.author_global_name || r.author_username,
        author_handle: r.author_username,
        author_avatar: r.author_avatar,
        is_admin_author: r.is_admin_author === 1,
        updated_at: r.updated_at
      }));
      
      const total = countRow.count;
      const pages = Math.ceil(total / limit);
      res.json({ success: true, configs, total, page, pages });
    });
  });
});

app.post('/marketplace/publish', requireAuth, requireWhitelist, (req, res) => {
  const { name, description, code, password } = req.body;
  const id = crypto.randomUUID();
  const passwordHash = password ? crypto.createHash('sha256').update(password).digest('hex') : null;
  
  db.run('INSERT INTO marketplace (id, discord_id, name, description, code, password_hash) VALUES (?, ?, ?, ?, ?, ?)',
    [id, req.user.discord_id, name, description, code, passwordHash],
    (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });
      res.json({ success: true, id });
    }
  );
});

app.post('/marketplace/get', (req, res) => {
  const { id, password } = req.body;
  
  db.get('SELECT * FROM marketplace WHERE id = ?', [id], (err, row) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    if (!row) return res.status(404).json({ success: false, message: 'Not found' });
    
    if (row.password_hash) {
      const providedHash = crypto.createHash('sha256').update(password || '').digest('hex');
      if (providedHash !== row.password_hash) {
        return res.json({ success: false, password_required: true, message: 'Incorrect password' });
      }
    }
    
    res.json({ success: true, code: row.code });
  });
});

app.delete('/marketplace/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  
  db.get('SELECT discord_id FROM marketplace WHERE id = ?', [id], (err, row) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    if (!row) return res.status(404).json({ success: false, message: 'Not found' });
    
    if (row.discord_id !== req.user.discord_id && !req.user.is_admin) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }
    
    db.run('DELETE FROM marketplace WHERE id = ?', [id], (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });
      res.json({ success: true });
    });
  });
});

// Admin routes
app.get('/admin/users', requireAuth, requireAdmin, (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const search = req.query.search || '';
  const limit = 20;
  const offset = (page - 1) * limit;
  
  let sql = `SELECT discord_id, username, global_name, avatar, is_admin, is_whitelisted, created_at 
             FROM users`;
  let countSql = 'SELECT COUNT(*) as count FROM users';
  let params = [];
  
  if (search) {
    sql += ' WHERE username LIKE ? OR global_name LIKE ? OR discord_id LIKE ?';
    countSql += ' WHERE username LIKE ? OR global_name LIKE ? OR discord_id LIKE ?';
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  
  sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  
  db.get(countSql, params, (err, countRow) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    db.all(sql, [...params, limit, offset], (err, rows) => {
      if (err) return res.status(500).json({ success: false, message: err.message });
      
      const users = rows.map(r => ({
        discord_id: r.discord_id,
        username: r.username,
        global_name: r.global_name,
        avatar: r.avatar,
        is_admin: r.is_admin === 1,
        is_whitelisted: r.is_whitelisted === 1,
        is_linked: true,
        created_at: r.created_at
      }));
      
      res.json({ success: true, users, total: countRow.count, page, pages: Math.ceil(countRow.count / limit) });
    });
  });
});

app.post('/admin/generate-key', requireAuth, requireAdmin, (req, res) => {
  // In this system, we don't need keys - just whitelist
  res.json({ success: false, message: 'Use /whitelist command in Discord bot' });
});

app.post('/admin/users/resethwid', requireAuth, requireAdmin, (req, res) => {
  const { user_key } = req.body; // Actually discord_id in this system
  db.run('DELETE FROM hwids WHERE discord_id = ?', [user_key], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true });
  });
});

app.delete('/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  const { id } = req.params;
  
  db.run('DELETE FROM tabs WHERE discord_id = ?', [id], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    db.run('DELETE FROM marketplace WHERE discord_id = ?', [id], (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });
      
      db.run('DELETE FROM hwids WHERE discord_id = ?', [id], (err) => {
        if (err) return res.status(500).json({ success: false, message: err.message });
        
        db.run('DELETE FROM users WHERE discord_id = ?', [id], (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true });
        });
      });
    });
  });
});

app.post('/admin/marketplace/:id/pin', requireAuth, requireAdmin, (req, res) => {
  const { id } = req.params;
  
  db.get('SELECT pinned FROM marketplace WHERE id = ?', [id], (err, row) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    if (!row) return res.status(404).json({ success: false, message: 'Not found' });
    
    const newPinned = row.pinned ? 0 : 1;
    db.run('UPDATE marketplace SET pinned = ? WHERE id = ?', [newPinned, id], (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });
      res.json({ success: true, pinned: newPinned === 1 });
    });
  });
});

// Admin whitelist/unwhitelist endpoints
app.post('/admin/users/whitelist', requireAuth, requireAdmin, (req, res) => {
  const { discord_id } = req.body;
  if (!discord_id) return res.status(400).json({ success: false, message: 'Discord ID required' });
  
  db.get('SELECT * FROM users WHERE discord_id = ?', [discord_id], (err, user) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    if (user) {
      db.run('UPDATE users SET is_whitelisted = 1, whitelisted_by = ?, whitelisted_at = CURRENT_TIMESTAMP WHERE discord_id = ?',
        [req.user.discord_id, discord_id],
        (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true, message: 'User whitelisted' });
        }
      );
    } else {
      // Create placeholder user that's pre-whitelisted
      db.run('INSERT INTO users (discord_id, is_whitelisted, whitelisted_by, whitelisted_at, username) VALUES (?, 1, ?, CURRENT_TIMESTAMP, ?)',
        [discord_id, req.user.discord_id, 'Unknown (pre-whitelisted)'],
        (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true, message: 'User pre-whitelisted (will activate on first login)' });
        }
      );
    }
  });
});

app.post('/admin/users/unwhitelist', requireAuth, requireAdmin, (req, res) => {
  const { discord_id } = req.body;
  if (!discord_id) return res.status(400).json({ success: false, message: 'Discord ID required' });
  
  db.run('UPDATE users SET is_whitelisted = 0 WHERE discord_id = ?', [discord_id], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true, message: 'User removed from whitelist' });
  });
});

app.post('/admin/users/makeadmin', requireAuth, requireAdmin, (req, res) => {
  const { discord_id } = req.body;
  if (!discord_id) return res.status(400).json({ success: false, message: 'Discord ID required' });
  
  db.get('SELECT * FROM users WHERE discord_id = ?', [discord_id], (err, user) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    if (user) {
      db.run('UPDATE users SET is_admin = 1, is_whitelisted = 1, whitelisted_by = ?, whitelisted_at = CURRENT_TIMESTAMP WHERE discord_id = ?',
        [req.user.discord_id, discord_id],
        (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true, message: 'User is now an admin' });
        }
      );
    } else {
      // Create placeholder admin
      db.run('INSERT INTO users (discord_id, is_admin, is_whitelisted, whitelisted_by, whitelisted_at, username) VALUES (?, 1, 1, ?, CURRENT_TIMESTAMP, ?)',
        [discord_id, req.user.discord_id, 'Unknown (admin)'],
        (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true, message: 'User pre-registered as admin (will activate on first login)' });
        }
      );
    }
  });
});

app.post('/admin/users/removeadmin', requireAuth, requireAdmin, (req, res) => {
  const { discord_id } = req.body;
  if (!discord_id) return res.status(400).json({ success: false, message: 'Discord ID required' });
  
  db.run('UPDATE users SET is_admin = 0 WHERE discord_id = ?', [discord_id], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true, message: 'Admin access removed' });
  });
});

// Bot endpoint for whitelisting
app.post('/bot/whitelist', (req, res) => {
  const { bot_token, discord_id, whitelisted_by } = req.body;
  
  if (bot_token !== process.env.BOT_SECRET) {
    return res.status(403).json({ success: false, message: 'Invalid bot token' });
  }
  
  db.get('SELECT * FROM users WHERE discord_id = ?', [discord_id], (err, user) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    if (user) {
      db.run('UPDATE users SET is_whitelisted = 1, whitelisted_by = ?, whitelisted_at = CURRENT_TIMESTAMP WHERE discord_id = ?',
        [whitelisted_by, discord_id],
        (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true, message: 'User whitelisted' });
        }
      );
    } else {
      // User doesn't exist yet - create placeholder
      db.run('INSERT INTO users (discord_id, is_whitelisted, whitelisted_by, whitelisted_at) VALUES (?, 1, ?, CURRENT_TIMESTAMP)',
        [discord_id, whitelisted_by],
        (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true, message: 'User pre-whitelisted (will activate on first login)' });
        }
      );
    }
  });
});

app.post('/bot/unwhitelist', (req, res) => {
  const { bot_token, discord_id } = req.body;
  
  if (bot_token !== process.env.BOT_SECRET) {
    return res.status(403).json({ success: false, message: 'Invalid bot token' });
  }
  
  db.run('UPDATE users SET is_whitelisted = 0 WHERE discord_id = ?', [discord_id], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true, message: 'User removed from whitelist' });
  });
});

app.post('/bot/adminwhitelist', (req, res) => {
  const { bot_token, discord_id, whitelisted_by } = req.body;
  
  if (bot_token !== process.env.BOT_SECRET) {
    return res.status(403).json({ success: false, message: 'Invalid bot token' });
  }
  
  db.get('SELECT * FROM users WHERE discord_id = ?', [discord_id], (err, user) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    if (user) {
      db.run('UPDATE users SET is_admin = 1, is_whitelisted = 1, whitelisted_by = ?, whitelisted_at = CURRENT_TIMESTAMP WHERE discord_id = ?',
        [whitelisted_by, discord_id],
        (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true, message: 'User is now an admin' });
        }
      );
    } else {
      // User doesn't exist yet - create placeholder admin
      db.run('INSERT INTO users (discord_id, is_admin, is_whitelisted, whitelisted_by, whitelisted_at, username) VALUES (?, 1, 1, ?, CURRENT_TIMESTAMP, ?)',
        [discord_id, whitelisted_by, 'Unknown (admin)'],
        (err) => {
          if (err) return res.status(500).json({ success: false, message: err.message });
          res.json({ success: true, message: 'User pre-registered as admin (will activate on first login)' });
        }
      );
    }
  });
});

app.post('/bot/adminunwhitelist', (req, res) => {
  const { bot_token, discord_id } = req.body;
  
  if (bot_token !== process.env.BOT_SECRET) {
    return res.status(403).json({ success: false, message: 'Invalid bot token' });
  }
  
  db.run('UPDATE users SET is_admin = 0 WHERE discord_id = ?', [discord_id], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true, message: 'Admin access removed' });
  });
});

// Chat endpoints
const onlineUsers = new Map(); // discord_id -> {username, avatar, is_admin, last_seen}

function updateOnlineStatus(req) {
  if (req.user && req.user.discord_id) {
    onlineUsers.set(req.user.discord_id, {
      username: req.user.global_name || req.user.username,
      avatar: req.user.avatar,
      is_admin: req.user.is_admin === 1,
      last_seen: Date.now()
    });
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [id, user] of onlineUsers) {
    if (now - user.last_seen > 60000) { // Remove after 1 min of inactivity
      onlineUsers.delete(id);
    }
  }
}, 30000); // Check every 30 seconds

app.get('/chat/messages', requireAuth, requireWhitelist, (req, res) => {
  updateOnlineStatus(req);
  const since = parseInt(req.query.since) || 0;
  const limit = 100;
  
  let sql = `SELECT id, discord_id, username, avatar, message, is_admin, created_at 
             FROM chat_messages`;
  let params = [];
  
  if (since > 0) {
    sql += ' WHERE id > ?';
    params.push(since);
  }
  
  sql += ' ORDER BY id DESC LIMIT ?';
  params.push(limit);
  
  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    
    const messages = rows.reverse().map(r => ({
      id: r.id,
      discord_id: r.discord_id,
      username: r.username,
      avatar: r.avatar,
      message: r.message,
      is_admin: r.is_admin === 1,
      created_at: r.created_at
    }));
    
    // Get online users
    const online = Array.from(onlineUsers.values()).map(u => ({
      username: u.username,
      is_admin: u.is_admin
    }));
    
    res.json({ success: true, messages, online });
  });
});

app.post('/chat/send', requireAuth, requireWhitelist, (req, res) => {
  updateOnlineStatus(req);
  const { message } = req.body;
  if (!message || message.trim().length === 0) {
    return res.status(400).json({ success: false, message: 'Message required' });
  }
  if (message.length > 500) {
    return res.status(400).json({ success: false, message: 'Message too long (max 500 chars)' });
  }
  
  const username = req.user.global_name || req.user.username;
  const isAdmin = req.user.is_admin === 1;
  
  db.run(
    'INSERT INTO chat_messages (discord_id, username, avatar, message, is_admin) VALUES (?, ?, ?, ?, ?)',
    [req.user.discord_id, username, req.user.avatar, message.trim(), isAdmin ? 1 : 0],
    function(err) {
      if (err) return res.status(500).json({ success: false, message: err.message });
      res.json({ 
        success: true, 
        message: { 
          id: this.lastID,
          discord_id: req.user.discord_id,
          username: username,
          avatar: req.user.avatar,
          message: message.trim(),
          is_admin: isAdmin,
          created_at: new Date().toISOString()
        }
      });
    }
  );
});

// Serve frontend
app.use(express.static(path.join(__dirname)));

// Default config endpoint
app.get('/default_config.lua', (req, res) => {
  res.type('text/plain');
  res.send(`shared.Saved = {
    ['Selection'] = {
        ['Selection Mode'] = 'Target', -- target auto
    
        ["Checks"] = {
            ["Target"] = {
                ["Knocked"] = true,
                ["Grabbed"] = true,
                ["Visible"] = true,
                ["On Screen"] = false,
                ["Visible When Locking"] = false
            },
            
            ["Auto"] = {
                ["Knocked"] = true,
                ["Grabbed"] = true,
                ["Visible"] = true,
                ["Forcefield"] = true,
                ["Test"] = true,
            },
        },
    },

    ['Binds'] = {
        ['Silent Aim'] = 'C',
        ['Aim Assist'] = 'X',
        ['Triggerbot'] = 'V',
        ['ESP'] = 'Y',
        ['Speed'] = 'Z',
    },

    ["SilentAim"] = {
        ['Enabled'] = true,
		['Mode'] = 'Toggle', -- target // hold 
        ['Hitpart'] = {
            'Head',
            'HumanoidRootPart'
        },
        ['Prediction'] = {
            ['Enabled'] = true,
            ['X'] = 0.1335,
            ['Y'] = 0.1335,
            ['Z'] = 0.1335,
            ['Stabilize'] = 5,
        },
    },
    ['Aim Assist'] = {
        ['Enabled'] = true,
        ['Mode'] = 'Toggle',
        ['Hitpart'] = {
            'Head',
            'HumanoidRootPart'
        },
        ["Smoothing"] = 0.5,
        ['Prediction'] = {
            ['Enabled'] = false,
            ['X'] = 0.1335,
            ['Y'] = 0.1335,
            ['Z'] = 0.1335,
        },
    },
    ['Triggerbot'] = {
        ['Enabled'] = true,
        ['Mode'] = 'Toggle',
        ['Delay'] = 0.01,
        ['Weapon Configuration'] = {
            ['Enabled'] = false,
            ['Gun'] = {
                '[Double-Barrel SG]',
                '[Revolver]',
                '[TacticalShotgun]',
            },
        },
    },

    ['Double Tap'] = {
        ['Enabled'] = false,
        ['Guns'] = {
            '[Revolver]',
        },
    },

	['Fov'] = {
        ['Enabled'] = false,
        ['Visible'] = true,
        ['Size'] = 150,
        ['Color'] = Color3.fromRGB(255, 255, 255),
    },

    ['Distance Check'] = {
        ['Enabled'] = false,
        ['Max Distance'] = 300,
    },

    ['Spread Modification'] = {
        ['Enabled'] = true,
        ['Guns'] = {
            ['[Double-Barrel SG]'] = 0,
            ['[TacticalShotgun]'] = 0,
        },
    },

    ['Hitbox Expander'] = {
        ['Enabled'] = false,
        ['Size'] = {
            ['X'] = 5,
            ['Y'] = 5,
            ['Z'] = 5,
        },
    },
    
    ['Speed Modification'] = {
        ['Enabled'] = true,
        ['Multiplier'] = 11.5,

        ['Headless'] = true,
        ['Anti Trip'] = true,
    },

    ['ESP'] = {
        ['Enabled'] = true,
        ['Name'] = {
            ['Enabled'] = true,
            ['Color'] = Color3.fromRGB(255, 255, 255),
            ['Position'] = 'Bottom', -- top bottom left right 
        },
    },

    ['Skin Changer'] = {
        ['Enabled'] = true,
        ['Skins'] = {
            ['[Double-Barrel SG]'] = 'Galaxy',
            ['[Revolver]'] = 'Galaxy',
            ['[TacticalShotgun]'] = 'Galaxy',
            ['[Knife]'] = 'GPO-Knife',
        },
    },

    ['No Jump Cooldown'] = {
        ['Enabled'] = true,
    },
}`);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

module.exports = { db };
