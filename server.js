require('dotenv').config();
const express = require('express');
const multer = require('multer');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5500';

// ── CORS — allow your Vercel frontend ─────────────────────────────────────
app.use(cors({
  origin: [FRONTEND_URL, 'http://localhost:5500', 'http://127.0.0.1:5500'],
  credentials: true
}));

// ── Simple JSON database ───────────────────────────────────────────────────
const DB_FILE = path.join(__dirname, 'db.json');
function readDB() {
  if (!fs.existsSync(DB_FILE)) {
    const init = { users: [], posts: [], lookbooks: [], blogs: [], moodboards: [] };
    fs.writeFileSync(DB_FILE, JSON.stringify(init, null, 2));
    return init;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}
function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// ── Uploads ────────────────────────────────────────────────────────────────
const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname))
});
const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 } });

// ── Middleware ─────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(uploadsDir));
app.use(session({
  secret: process.env.SESSION_SECRET || 'halcyon-secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 7 * 24 * 60 * 60 * 1000,
    sameSite: 'none',
    secure: true
  }
}));

function requireAuth(req, res, next) {
  if (req.session.userId) return next();
  res.status(401).json({ error: 'Please log in first' });
}

// ── Health check ───────────────────────────────────────────────────────────
app.get('/', (req, res) => res.json({ status: 'Halcyon Vogue API running 🌊' }));

// ═══════════════════════════════════════════════════════════════════════════
// AUTH
// ═══════════════════════════════════════════════════════════════════════════

app.post('/api/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password)
      return res.status(400).json({ error: 'All fields required' });
    const db = readDB();
    if (db.users.find(u => u.email === email))
      return res.status(400).json({ error: 'Email already registered' });
    if (db.users.find(u => u.username === username))
      return res.status(400).json({ error: 'Username taken' });
    const hashed = await bcrypt.hash(password, 10);
    const user = { id: uuidv4(), username, email, password: hashed, avatar: null, bio: '', createdAt: new Date().toISOString() };
    db.users.push(user);
    writeDB(db);
    req.session.userId = user.id;
    req.session.username = user.username;
    res.json({ success: true, user: { id: user.id, username, email } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const db = readDB();
    const user = db.users.find(u => u.email === email);
    if (!user) return res.status(400).json({ error: 'Invalid email or password' });
    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(400).json({ error: 'Invalid email or password' });
    req.session.userId = user.id;
    req.session.username = user.username;
    res.json({ success: true, user: { id: user.id, username: user.username, email: user.email } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/me', (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  const db = readDB();
  const user = db.users.find(u => u.id === req.session.userId);
  if (!user) return res.json({ user: null });
  res.json({ user: { id: user.id, username: user.username, email: user.email, bio: user.bio, avatar: user.avatar } });
});

// ═══════════════════════════════════════════════════════════════════════════
// POSTS
// ═══════════════════════════════════════════════════════════════════════════

app.get('/api/posts', (req, res) => {
  const db = readDB();
  const { aesthetic, page = 1 } = req.query;
  let posts = db.posts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  if (aesthetic && aesthetic !== 'all') posts = posts.filter(p => p.aesthetic === aesthetic);
  const perPage = 12;
  const total = posts.length;
  posts = posts.slice((page - 1) * perPage, page * perPage).map(p => {
    const user = db.users.find(u => u.id === p.userId);
    return { ...p, authorName: user ? user.username : 'Unknown' };
  });
  res.json({ posts, total, page: Number(page), pages: Math.ceil(total / perPage) });
});

app.post('/api/posts', requireAuth, upload.single('image'), (req, res) => {
  try {
    const { caption, aesthetic } = req.body;
    if (!req.file) return res.status(400).json({ error: 'Image required' });
    const db = readDB();
    const post = { id: uuidv4(), userId: req.session.userId, image: '/uploads/' + req.file.filename, caption: caption || '', aesthetic: aesthetic || 'general', createdAt: new Date().toISOString() };
    db.posts.unshift(post);
    writeDB(db);
    res.json({ success: true, post });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/posts/:id', requireAuth, (req, res) => {
  const db = readDB();
  const idx = db.posts.findIndex(p => p.id === req.params.id && p.userId === req.session.userId);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  db.posts.splice(idx, 1);
  writeDB(db);
  res.json({ success: true });
});

// ═══════════════════════════════════════════════════════════════════════════
// BLOGS
// ═══════════════════════════════════════════════════════════════════════════

app.get('/api/blogs', (req, res) => {
  const db = readDB();
  const blogs = db.blogs.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(b => {
    const user = db.users.find(u => u.id === b.userId);
    return { ...b, authorName: user ? user.username : 'Unknown' };
  });
  res.json({ blogs });
});

app.get('/api/blogs/:id', (req, res) => {
  const db = readDB();
  const blog = db.blogs.find(b => b.id === req.params.id);
  if (!blog) return res.status(404).json({ error: 'Not found' });
  const user = db.users.find(u => u.id === blog.userId);
  res.json({ blog: { ...blog, authorName: user ? user.username : 'Unknown' } });
});

app.post('/api/blogs', requireAuth, upload.single('coverImage'), (req, res) => {
  try {
    const { title, content, tag } = req.body;
    if (!title || !content) return res.status(400).json({ error: 'Title and content required' });
    const db = readDB();
    const blog = { id: uuidv4(), userId: req.session.userId, title, content, tag: tag || 'General', coverImage: req.file ? '/uploads/' + req.file.filename : null, createdAt: new Date().toISOString() };
    db.blogs.unshift(blog);
    writeDB(db);
    res.json({ success: true, blog });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/blogs/:id', requireAuth, (req, res) => {
  const db = readDB();
  const idx = db.blogs.findIndex(b => b.id === req.params.id && b.userId === req.session.userId);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  db.blogs.splice(idx, 1);
  writeDB(db);
  res.json({ success: true });
});

// ═══════════════════════════════════════════════════════════════════════════
// LOOKBOOKS
// ═══════════════════════════════════════════════════════════════════════════

app.get('/api/lookbooks', (req, res) => {
  const db = readDB();
  const lookbooks = db.lookbooks.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(lb => {
    const user = db.users.find(u => u.id === lb.userId);
    return { ...lb, authorName: user ? user.username : 'Unknown' };
  });
  res.json({ lookbooks });
});

app.post('/api/lookbooks', requireAuth, upload.array('images', 20), (req, res) => {
  try {
    const { title, aesthetic } = req.body;
    if (!title) return res.status(400).json({ error: 'Title required' });
    if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'At least one image required' });
    const db = readDB();
    const lookbook = { id: uuidv4(), userId: req.session.userId, title, aesthetic: aesthetic || 'general', images: req.files.map(f => '/uploads/' + f.filename), coverImage: '/uploads/' + req.files[0].filename, createdAt: new Date().toISOString() };
    db.lookbooks.unshift(lookbook);
    writeDB(db);
    res.json({ success: true, lookbook });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/lookbooks/:id', requireAuth, (req, res) => {
  const db = readDB();
  const idx = db.lookbooks.findIndex(lb => lb.id === req.params.id && lb.userId === req.session.userId);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  db.lookbooks.splice(idx, 1);
  writeDB(db);
  res.json({ success: true });
});

// ═══════════════════════════════════════════════════════════════════════════
// MOODBOARDS
// ═══════════════════════════════════════════════════════════════════════════

app.get('/api/moodboards', (req, res) => {
  const db = readDB();
  const moodboards = db.moodboards.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(mb => {
    const user = db.users.find(u => u.id === mb.userId);
    return { ...mb, authorName: user ? user.username : 'Unknown' };
  });
  res.json({ moodboards });
});

app.post('/api/moodboards', requireAuth, upload.array('images', 10), (req, res) => {
  try {
    const { title, aesthetic } = req.body;
    if (!title) return res.status(400).json({ error: 'Title required' });
    const db = readDB();
    const moodboard = { id: uuidv4(), userId: req.session.userId, title, aesthetic: aesthetic || 'general', images: req.files ? req.files.map(f => '/uploads/' + f.filename) : [], createdAt: new Date().toISOString() };
    db.moodboards.unshift(moodboard);
    writeDB(db);
    res.json({ success: true, moodboard });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.listen(PORT, () => console.log(`🌊 Halcyon Vogue API running on port ${PORT}`));
