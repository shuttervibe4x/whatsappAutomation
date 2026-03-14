const { sendMessage, getStatus } = require('./whatsapp');
const { loadState, saveState } = require('./storage');
require('dotenv').config();

const DELAY_MIN = parseInt(process.env.DELAY_MIN || '30', 10) * 1000;
const DELAY_MAX = parseInt(process.env.DELAY_MAX || '180', 10) * 1000;

// SSE clients list
const sseClients = [];

function addSSEClient(res) {
  sseClients.push(res);
}

function removeSSEClient(res) {
  const idx = sseClients.indexOf(res);
  if (idx !== -1) sseClients.splice(idx, 1);
}

function broadcastEvent(data) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  sseClients.forEach((client) => {
    try {
      client.write(payload);
    } catch (_) {}
  });
}

function randomDelay() {
  return Math.floor(Math.random() * (DELAY_MAX - DELAY_MIN + 1)) + DELAY_MIN;
}

/**
 * Wait until WhatsApp client is WORKING (up to 60 seconds).
 * Returns true if ready, false if timed out.
 */
async function waitForWhatsApp(timeoutMs = 60000) {
  const interval = 2000;
  let elapsed = 0;
  while (elapsed < timeoutMs) {
    if (getStatus() === 'WORKING') return true;
    console.log(`[Queue] Waiting for WhatsApp to connect… (${elapsed / 1000}s)`);
    await new Promise((r) => setTimeout(r, interval));
    elapsed += interval;
  }
  console.warn('[Queue] Timed out waiting for WhatsApp. Aborting send.');
  return false;
}

// --- Queue State ---
let state = loadState(); // { queue: [], logs: [], lastProcessedIndex: number }
let isRunning = false;
let isPaused = false;
let delayTimer = null;
let countdown = 0; // seconds remaining for current delay
let countdownInterval = null;

/**
 * Add contacts to the queue.
 * Skips contacts already present.
 * @param {Array} contacts - Array of { businessName, phone, address, mapsLink, hasWebsite }
 */
function addToQueue(contacts) {
  let added = 0;
  for (const contact of contacts) {
    // Dedup by phone
    const exists = state.queue.some((q) => q.phone === contact.phone);
    if (!exists) {
      state.queue.push({ ...contact, status: 'pending', retries: 0 });
      added++;
    }
  }
  saveState(state);
  broadcastEvent({ type: 'queue_updated', stats: getStats() });
  return added;
}

function getStats() {
  const total = state.queue.length;
  const sent = state.queue.filter((c) => c.status === 'sent').length;
  const failed = state.queue.filter((c) => c.status === 'failed').length;
  const pending = state.queue.filter((c) => c.status === 'pending').length;
  const sending = state.queue.filter((c) => c.status === 'sending').length;
  return { total, sent, failed, pending, sending, isRunning, countdown };
}

function getLogs() {
  return state.logs;
}

function getQueue() {
  return state.queue;
}

function stopCountdown() {
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }
  countdown = 0;
}

async function processQueue() {
  while (isRunning) {
    // Find next pending contact
    const nextIdx = state.queue.findIndex((c) => c.status === 'pending');
    if (nextIdx === -1) {
      // All done or all failed
      console.log('[Queue] No more pending messages. Queue complete.');
      isRunning = false;
      broadcastEvent({ type: 'queue_complete', stats: getStats() });
      break;
    }

    const contact = state.queue[nextIdx];
    contact.status = 'sending';
    saveState(state);
    broadcastEvent({ type: 'status_update', stats: getStats(), queue: state.queue });

    // Wait for WhatsApp to be ready before sending
    const waReady = await waitForWhatsApp();
    if (!waReady) {
      contact.status = 'failed';
      contact.error = 'WhatsApp not connected (timed out waiting)';
      contact.failedAt = new Date().toISOString();
      saveState(state);
      broadcastEvent({ type: 'status_update', stats: getStats(), queue: state.queue });
      continue;
    }

    // Send message
    const result = await sendMessage(contact);
    const timestamp = new Date().toISOString();

    if (result.success) {
      contact.status = 'sent';
      contact.sentAt = timestamp;
      state.logs.push({
        phone: contact.phone,
        businessName: contact.businessName,
        status: 'sent',
        timestamp,
      });
    } else {
      contact.retries = (contact.retries || 0) + 1;
      contact.status = 'failed';
      contact.error = result.error;
      contact.failedAt = timestamp;
      state.logs.push({
        phone: contact.phone,
        businessName: contact.businessName,
        status: 'failed',
        error: result.error,
        timestamp,
      });
    }

    state.lastProcessedIndex = nextIdx;
    saveState(state);
    broadcastEvent({ type: 'status_update', stats: getStats(), queue: state.queue });

    if (!isRunning) break;

    // Check if there are more pending
    const hasMore = state.queue.some((c) => c.status === 'pending');
    if (!hasMore) {
      isRunning = false;
      broadcastEvent({ type: 'queue_complete', stats: getStats() });
      break;
    }

    // Apply random delay before next message
    const delayMs = randomDelay();
    const delaySec = Math.ceil(delayMs / 1000);
    countdown = delaySec;
    console.log(`[Queue] Waiting ${delaySec}s before next message...`);

    broadcastEvent({ type: 'delay_start', countdown: delaySec, stats: getStats() });

    // Countdown ticker
    countdownInterval = setInterval(() => {
      countdown = Math.max(0, countdown - 1);
      broadcastEvent({ type: 'countdown', countdown, stats: getStats() });
    }, 1000);

    await new Promise((resolve) => {
      delayTimer = setTimeout(() => {
        stopCountdown();
        resolve();
      }, delayMs);
    });
  }
  isRunning = false;
}

function start() {
  if (isRunning) return { success: false, message: 'Queue already running' };
  const pending = state.queue.filter((c) => c.status === 'pending');
  if (pending.length === 0) return { success: false, message: 'No pending messages in queue' };

  isRunning = true;
  isPaused = false;
  console.log('[Queue] Starting queue processing...');
  broadcastEvent({ type: 'queue_started', stats: getStats() });
  processQueue().catch((err) => {
    console.error('[Queue] Fatal error:', err.message);
    isRunning = false;
  });
  return { success: true, message: `Queue started. ${pending.length} messages pending.` };
}

function stop() {
  if (!isRunning) return { success: false, message: 'Queue is not running' };
  isRunning = false;
  isPaused = true;
  stopCountdown();
  if (delayTimer) {
    clearTimeout(delayTimer);
    delayTimer = null;
  }
  // Mark any 'sending' items back to 'pending'
  state.queue.forEach((c) => {
    if (c.status === 'sending') c.status = 'pending';
  });
  saveState(state);
  broadcastEvent({ type: 'queue_stopped', stats: getStats() });
  return { success: true, message: 'Queue stopped.' };
}

function retryFailed() {
  const failedItems = state.queue.filter((c) => c.status === 'failed');
  failedItems.forEach((c) => {
    c.status = 'pending';
    c.retries = 0;
    delete c.error;
  });
  saveState(state);
  broadcastEvent({ type: 'queue_updated', stats: getStats() });
  return { success: true, message: `${failedItems.length} failed messages re-queued.` };
}

function clearQueue() {
  state = { queue: [], logs: [], lastProcessedIndex: -1 };
  saveState(state);
  broadcastEvent({ type: 'queue_cleared', stats: getStats() });
}

module.exports = {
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
};
