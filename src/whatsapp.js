'use strict';

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const path = require('path');

// ─── Singleton State ──────────────────────────────────────────────────────────
let client = null;
let clientStatus = 'STOPPED';  // STOPPED | STARTING | SCAN_QR_CODE | WORKING | FAILED
let latestQRDataUrl = null;    // base64 PNG data-url of the latest QR
let meInfo = null;             // { pushName, id }

const AUTH_PATH = path.join(__dirname, '..', 'data', 'wwebjs_auth');

const MAX_RETRIES = 2;

// ─── Public Status Accessors ──────────────────────────────────────────────────

function getStatus() {
  return clientStatus;
}

function getMe() {
  return meInfo;
}

/** Returns a PNG Buffer of the latest QR code, or null if no QR available. */
async function getQRBuffer() {
  if (!latestQRDataUrl) return null;
  // latestQRDataUrl is already a data URL – decode the base64 part to Buffer
  const base64 = latestQRDataUrl.replace(/^data:image\/png;base64,/, '');
  return Buffer.from(base64, 'base64');
}

// ─── Client Lifecycle ─────────────────────────────────────────────────────────

/**
 * Initialise the whatsapp-web.js Client (idempotent – won't create a second one).
 */
function initClient() {
  if (client) return; // already running or initialising

  clientStatus = 'STARTING';
  meInfo = null;
  latestQRDataUrl = null;

  client = new Client({
    authStrategy: new LocalAuth({ dataPath: AUTH_PATH }),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    },
  });

  // QR code event – convert raw QR string → PNG data-url
  client.on('qr', async (qr) => {
    clientStatus = 'SCAN_QR_CODE';
    try {
      latestQRDataUrl = await qrcode.toDataURL(qr);
    } catch (err) {
      console.error('[WA] Failed to generate QR image:', err.message);
    }
    console.log('[WA] QR code ready — scan with your phone');
  });

  // Authenticated (credentials saved, before WhatsApp is fully ready)
  client.on('authenticated', () => {
    console.log('[WA] Authenticated ✓');
    latestQRDataUrl = null; // clear QR
  });

  // Fully ready to send messages
  client.on('ready', async () => {
    clientStatus = 'WORKING';
    try {
      const info = client.info;
      meInfo = {
        pushName: info?.pushname || info?.pushName || '',
        id: { user: info?.wid?.user || '' },
      };
    } catch (_) {}
    console.log('[WA] Client ready ✓', meInfo);
  });

  // Disconnected / logged out
  client.on('disconnected', (reason) => {
    console.log('[WA] Disconnected:', reason);
    clientStatus = 'STOPPED';
    meInfo = null;
    client = null;
  });

  // Auth failure
  client.on('auth_failure', (msg) => {
    console.error('[WA] Auth failure:', msg);
    clientStatus = 'FAILED';
    client = null;
  });

  client.initialize();
  console.log('[WA] Client initializing…');
}

/** Destroy the client (logout). */
async function destroyClient() {
  if (!client) {
    clientStatus = 'STOPPED';
    return;
  }
  try {
    await client.destroy();
  } catch (_) {}
  client = null;
  clientStatus = 'STOPPED';
  meInfo = null;
  latestQRDataUrl = null;
  console.log('[WA] Client destroyed');
}

// ─── Phone / Message Helpers ──────────────────────────────────────────────────

/**
 * Validate and normalise a phone number.
 * - Strips non-digits
 * - Auto-fixes Indian numbers starting with 0 (e.g. 08764060028 → 918764060028)
 * - Returns cleaned digits string or null if invalid.
 */
function validatePhone(phone) {
  if (!phone) return null;
  let cleaned = String(phone).replace(/\D/g, '');

  // Indian local format: starts with 0 followed by 10 digits → replace 0 with 91
  if (cleaned.length === 11 && cleaned.startsWith('0')) {
    cleaned = '91' + cleaned.slice(1);
  }

  if (cleaned.length < 7 || cleaned.length > 15) return null;
  return cleaned;
}

/** Build the personalised WhatsApp message for a contact. */
function buildMessage(contact) {
  const websiteVal = (contact.website || contact.hasWebsite || '').trim();
  const hasUrl = websiteVal.startsWith('http') || websiteVal.startsWith('www.');
  const isYes  = websiteVal.toLowerCase() === 'yes';
  const isNo   = websiteVal.toLowerCase() === 'no' || websiteVal === '';

  let websiteLine = '';
  if (hasUrl) {
    // They have a real URL — acknowledge it
    websiteLine = `\n\nI also noticed your website: ${websiteVal} — we can help take it to the next level too.`;
  } else if (isYes) {
    // Yes but no URL — acknowledge + upsell
    websiteLine = `\n\nI also see you already have a website — we can optimise it to convert more visitors into booked consultations.`;
  } else if (isNo) {
    // No website — suggest building one
    websiteLine = `\n\nI also noticed ${contact.businessName} doesn't have a website yet — we can build you a high-converting one as part of the same system, so patients can find and book you online 24/7.`;
  }

  return `Hi ${contact.businessName},

I've been following ${contact.businessName} in Jaipur and love your hair restoration results.

I'm reaching out because I've actually already built a complete patient acquisition and automation system specifically for premium clinics like yours. It's designed to deliver:

🔹 30 - 45 high-intent consults/month
🔹 80% drop in lead leakage via automated follow-ups
🔹 ₹5L - ₹10L+ added monthly revenue${websiteLine}

Are you open to a quick 2-min video showing exactly how this plugs into your practice?

Best,
Bishwajeet`;
}

/**
 * Send a WhatsApp message to a contact via the wwebjs Client.
 * Returns { success: boolean, error?: string }
 */
async function sendMessage(contact) {
  const phone = validatePhone(contact.phone);
  if (!phone) {
    return { success: false, error: 'Invalid phone number' };
  }

  if (clientStatus !== 'WORKING' || !client) {
    return { success: false, error: 'WhatsApp not connected' };
  }

  const chatId = `${phone}@c.us`;
  const text = buildMessage(contact);
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    try {
      console.log(`[WA] Attempt ${attempt} → ${phone} (${contact.businessName})`);
      await client.sendMessage(chatId, text);
      console.log(`[WA] ✓ Sent to ${phone}`);
      return { success: true };
    } catch (err) {
      lastError = err.message || 'Unknown error';
      console.warn(`[WA] ✗ Attempt ${attempt} failed for ${phone}: ${lastError}`);
      console.warn(`[WA] Full error:`, err.stack || err);
      if (attempt <= MAX_RETRIES) {
        const wait = attempt * 2000;
        console.log(`[WA] Retrying in ${wait / 1000}s…`);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  return { success: false, error: lastError };
}

module.exports = {
  initClient,
  destroyClient,
  getStatus,
  getMe,
  getQRBuffer,
  sendMessage,
  validatePhone,
  buildMessage,
};
