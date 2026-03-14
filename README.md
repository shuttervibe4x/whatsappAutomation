# WhatsApp Automation System

A safe WhatsApp bulk messaging tool that reads business contacts from Excel files and sends personalized messages via **whatsapp-web.js** (no Docker required), with randomized delays and a real-time dashboard.

---

## Prerequisites

1. **Node.js** v16+ — [nodejs.org](https://nodejs.org)
2. **Google Chrome** or Chromium (Puppeteer downloads Chromium automatically on `npm install`)

---

## Setup

```bash
cd whatsapp-automation
npm install
```

Copy and edit env:
```bash
copy .env.example .env
```

Edit `.env`:
```
PORT=5000
DELAY_MIN=30
DELAY_MAX=180
```

---

## Run

```bash
node server.js
```

Open the dashboard at **http://localhost:5000**

---

## Connect WhatsApp

1. Open **http://localhost:5000**
2. Click **🔗 Connect WhatsApp**
3. Wait ~10 seconds for the QR code to appear
4. Open WhatsApp on your phone → ⋮ Menu → **Linked Devices → Link a Device**
5. Scan the QR code — status changes to **Connected ✓**

> **Session is saved** — you won't need to re-scan after restarting the server (credentials stored in `data/wwebjs_auth/`).

---

## Excel File Format

Your `.xlsx` file must have these column headers (case-insensitive):

| Column | Description |
|--------|-------------|
| Business Name | Name of the business |
| Phone Number | Phone with country code (e.g. 919876543210) |
| Address | Business address (optional) |
| Google Maps Link | Maps URL (optional) |
| Website | `Yes` or `No` |

A `sample.xlsx` file is included in the project root.

---

## Usage

1. Open `http://localhost:5000`
2. Drag & drop or select your `.xlsx` file(s)
3. Click **Upload & Parse**
4. Click **▶ Start** to begin sending
5. Watch the live dashboard for status updates

---

## Safety Features

- ✅ Random delay 30–180 seconds between each message
- ✅ Phone number validation (skips invalid numbers)
- ✅ Skips empty rows
- ✅ Auto-retry failed messages 2 times
- ✅ Queue state persisted to `data/state.json` — resumes after crash
- ✅ Session auth saved — no re-scan on restart
- ✅ Stop/Start at any time

---

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/upload` | Upload Excel file(s) |
| POST | `/start` | Start queue |
| POST | `/stop` | Pause queue |
| POST | `/retry` | Retry failed messages |
| POST | `/clear` | Clear queue & logs |
| GET | `/status` | Get stats |
| GET | `/queue` | Get full queue |
| GET | `/logs` | Get message logs |
| GET | `/events` | SSE real-time stream |
| POST | `/waha/start-session` | Initialise WhatsApp client |
| GET | `/waha/session-status` | Get WhatsApp connection status |
| GET | `/waha/qr` | Get QR code image (PNG) |
| POST | `/waha/logout` | Disconnect WhatsApp |
