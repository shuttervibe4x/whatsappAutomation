'use strict';

const express = require('express');
const multer = require('multer');
const xlsx = require('xlsx');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
require('dotenv').config();

const {
  initClient,
  destroyClient,
  getStatus,
  getMe,
  getQRBuffer,
} = require('./src/whatsapp');

const {
  addToQueue,
  getStats,
  getLogs,
  getQueue,
  start,
  stop,
  retryFailed,
  clearQueue,
  addSSEClient,
  removeSSEClient,
} = require('./src/queue');

const app = express();
const PORT = process.env.PORT || 5000;

// ---------- Middleware ----------
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- File Upload (Multer) ----------
const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: UPLOADS_DIR,
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  },
});

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (ext === '.xlsx' || ext === '.xls') {
    cb(null, true);
  } else {
    cb(new Error('Only Excel files (.xlsx / .xls) are allowed'));
  }
};

const upload = multer({ storage, fileFilter, limits: { fileSize: 10 * 1024 * 1024 } });

// ---------- Excel Parser ----------
function parseExcel(filePath) {
  const workbook = xlsx.readFile(filePath);
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rows = xlsx.utils.sheet_to_json(sheet, { defval: '' });

  const contacts = [];
  for (const row of rows) {
    const normalized = {};
    for (const key of Object.keys(row)) {
      normalized[key.toLowerCase().replace(/\s+/g, '')] = row[key];
    }

    const businessName =
      normalized['businessname'] ||
      normalized['business_name'] ||
      normalized['business'] ||
      normalized['name'] ||
      '';

    const phone =
      normalized['phonenumber'] ||
      normalized['phone_number'] ||
      normalized['phone'] ||
      normalized['mobile'] ||
      normalized['contact'] ||
      '';

    if (!phone || !String(phone).replace(/\D/g, '')) continue;
    if (!businessName) continue;

    contacts.push({
      businessName: String(businessName).trim(),
      phone: String(phone).trim(),
      address: String(normalized['address'] || '').trim(),
      mapsLink: String(normalized['googlemapslink'] || normalized['maps'] || normalized['googlemaps'] || '').trim(),
      // website: raw value — can be a URL (https://...) or 'yes'/'no'
      website: String(normalized['website'] || normalized['websiteurl'] || normalized['websitelink'] || '').trim(),
    });
  }
  return contacts;
}

// ============================================================
// Queue API Routes
// ============================================================

app.post('/upload', upload.array('files', 20), (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ success: false, message: 'No files uploaded.' });
  }

  let totalAdded = 0;
  const results = [];

  for (const file of req.files) {
    try {
      const contacts = parseExcel(file.path);
      const added = addToQueue(contacts);
      results.push({ file: file.originalname, parsed: contacts.length, added });
      totalAdded += added;
      fs.unlink(file.path, () => {});
    } catch (err) {
      results.push({ file: file.originalname, error: err.message });
    }
  }

  res.json({ success: true, message: `${totalAdded} contacts added to queue.`, results, stats: getStats() });
});

app.post('/start', (req, res) => {
  const result = start();
  res.json({ ...result, stats: getStats() });
});

app.post('/stop', (req, res) => {
  const result = stop();
  res.json({ ...result, stats: getStats() });
});

app.post('/retry', (req, res) => {
  const result = retryFailed();
  res.json({ ...result, stats: getStats() });
});

app.post('/clear', (req, res) => {
  stop();
  clearQueue();
  res.json({ success: true, message: 'Queue cleared.', stats: getStats() });
});

app.get('/status', (req, res) => {
  res.json({ success: true, stats: getStats() });
});

app.get('/logs', (req, res) => {
  res.json({ success: true, logs: getLogs() });
});

app.get('/queue', (req, res) => {
  res.json({ success: true, queue: getQueue(), stats: getStats() });
});

// ============================================================
// WhatsApp Session Endpoints (native whatsapp-web.js)
// ============================================================

// -- Initialise the wwebjs client --
app.post('/waha/start-session', (req, res) => {
  try {
    initClient();
    res.json({ success: true, message: 'Client initialising…' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -- Session status (mirrors the WAHA status strings the dashboard already knows) --
app.get('/waha/session-status', (req, res) => {
  res.json({ success: true, status: getStatus(), me: getMe() });
});

// -- QR code image (PNG) --
app.get('/waha/qr', async (req, res) => {
  try {
    const buf = await getQRBuffer();
    if (!buf) {
      return res.status(404).json({ error: 'QR not available yet' });
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -- Logout / destroy client --
app.post('/waha/logout', async (req, res) => {
  try {
    await destroyClient();
    res.json({ success: true, message: 'Logged out.' });
  } catch (err) {
    res.json({ success: false, message: err.message });
  }
});

// ============================================================
// Server-Sent Events stream
// ============================================================
app.get('/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.flushHeaders();

  res.write(`data: ${JSON.stringify({ type: 'init', stats: getStats(), queue: getQueue(), logs: getLogs() })}\n\n`);

  addSSEClient(res);

  const ping = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (_) {}
  }, 25000);

  req.on('close', () => {
    clearInterval(ping);
    removeSSEClient(res);
  });
});

// ============================================================
// Start Server
// ============================================================
app.listen(PORT, () => {
  console.log(`\n🚀 WhatsApp Automation Server running at http://localhost:${PORT}`);
  console.log(`📊 Dashboard: http://localhost:${PORT}\n`);
  console.log('ℹ️  No Docker needed — using whatsapp-web.js directly.\n');
});
