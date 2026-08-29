# 🎤 SpeakCoach AI — Public Speaking Improvement Assistant

An AI-powered speech coaching app that works **offline** (UI) and uses the **Anthropic Claude API** for intelligent analysis.

---

## 🚀 Quick Start

### 1. Prerequisites
- **Node.js** v16 or higher (no npm packages needed — zero dependencies!)
- An **Anthropic API Key** → get one at https://console.anthropic.com

### 2. Set Your API Key

**Mac / Linux:**
```bash
export ANTHROPIC_API_KEY=sk-ant-your-key-here
```

**Windows (Command Prompt):**
```cmd
set ANTHROPIC_API_KEY=sk-ant-your-key-here
```

**Windows (PowerShell):**
```powershell
$env:ANTHROPIC_API_KEY="sk-ant-your-key-here"
```

### 3. Start the Server
```bash
node server.js
```

### 4. Open Your Browser
Go to → **http://localhost:3000**

---

## 📁 Project Structure

```
speech-coach/
├── server.js          ← Backend (Node.js, zero dependencies)
├── package.json       ← Project metadata
└── public/
    └── index.html     ← Full frontend (HTML + CSS + JS in one file)
```

---

## ✨ Features

| Feature | Description |
|---------|-------------|
| 📊 **Speech Analyzer** | Paste any transcript → get scored on clarity, structure, vocabulary, engagement |
| 💬 **AI Coach Chat** | Real-time conversation with your personal speaking coach |
| 🎯 **Practice Generator** | AI-generated prompts with time breakdowns & tips |
| 🎙️ **Voice Recorder** | Record your voice with live speech-to-text transcription |
| ⚡ **Offline UI** | The interface loads without internet; only API calls need connectivity |

---

## 🔌 API Endpoints

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/api/analyze` | Analyze speech transcript |
| POST | `/api/chat` | Chat with AI coach |
| POST | `/api/practice` | Generate practice prompt |

---

## 🛡️ Offline Support

- The entire frontend (HTML/CSS/JS) is served locally — **no CDN required at runtime**
- The app shows an **offline banner** when you lose internet connection
- All features work when offline except the AI API calls (which need the Anthropic API)
- For full offline AI, you can swap the API backend to a local model like Ollama

---

## 🔧 Customization

- **Change the port:** Edit `PORT = 3000` in `server.js`
- **Change the model:** Edit `model: "claude-sonnet-4-20250514"` in `server.js`
- **Add a system prompt:** Modify `systemPrompt` in each handler function

---

## 📝 License
MIT — free to use and modify.

node server.js
npm install jsonwebtoken bcrypt passport passport-google-oauth20 express-session cors dotenv
