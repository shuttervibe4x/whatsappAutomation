const fs = require('fs');
const path = require('path');

const STATE_FILE = path.join(__dirname, '../data/state.json');
const DATA_DIR = path.join(__dirname, '../data');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (err) {
    console.error('[Storage] Error loading state:', err.message);
  }
  return { queue: [], logs: [], lastProcessedIndex: -1 };
}

function saveState(state) {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('[Storage] Error saving state:', err.message);
  }
}

function clearState() {
  saveState({ queue: [], logs: [], lastProcessedIndex: -1 });
}

module.exports = { loadState, saveState, clearState };
