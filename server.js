const http = require("http");
const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const zlib = require("zlib");

const PORT = process.env.PORT || 3000;
const USERS_FILE = path.join(__dirname, "users.json");
const CHATS_DIR = path.join(__dirname, "user_chats");

// Ensure directories exist
if (!fs.existsSync(CHATS_DIR)) {
  fs.mkdirSync(CHATS_DIR);
}

// Ensure public directory exists for static files
const PUBLIC_DIR = path.join(__dirname, "public");
if (!fs.existsSync(PUBLIC_DIR)) {
  fs.mkdirSync(PUBLIC_DIR);
}

function loadUsers() {
  try {
    if (fs.existsSync(USERS_FILE)) {
      const data = fs.readFileSync(USERS_FILE, 'utf8');
      return new Map(JSON.parse(data));
    }
  } catch (e) {}
  return new Map();
}

function saveUsers(usersMap) {
  try {
    const data = JSON.stringify(Array.from(usersMap.entries()));
    fs.writeFileSync(USERS_FILE, data, 'utf8');
  } catch (e) {}
}

function getUserChatsFile(userEmail) {
  const safeEmail = userEmail.replace(/[^a-z0-9]/gi, '_');
  return path.join(CHATS_DIR, `${safeEmail}.json`);
}

function loadUserChats(userEmail) {
  try {
    const filePath = getUserChatsFile(userEmail);
    if (fs.existsSync(filePath)) {
      const data = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(data);
    }
  } catch (e) {}
  return [];
}

function saveUserChats(userEmail, chats) {
  try {
    const filePath = getUserChatsFile(userEmail);
    fs.writeFileSync(filePath, JSON.stringify(chats), 'utf8');
  } catch (e) {}
}

const sessions = new Map();
let users = loadUsers();

const apiCache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function getCachedResponse(key) {
  const cached = apiCache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data;
  }
  apiCache.delete(key);
  return null;
}

function setCachedResponse(key, data) {
  apiCache.set(key, { data, timestamp: Date.now() });
}

function hashString(str) {
  return crypto.createHash('md5').update(str).digest('hex');
}

setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (now - (session.lastActivity || session.createdAt) > 30 * 60 * 1000) {
      sessions.delete(token);
    }
  }
}, 5 * 60 * 1000);

function updateSessionActivity(token) {
  if (token && sessions.has(token)) {
    const session = sessions.get(token);
    session.lastActivity = Date.now();
    sessions.set(token, session);
  }
}

const MIME = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function validateEnvironment() {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.error("❌ OPENROUTER_API_KEY not set!");
    console.error("👉 Set it with: export OPENROUTER_API_KEY='your-key-here'");
    console.error("👉 Or create a .env file with: OPENROUTER_API_KEY=your-key-here");
    return false;
  }
  console.log("✅ OPENROUTER_API_KEY found");
  return true;
}

async function callOpenRouterAPIWithRetry(messages, systemPrompt, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      return await callOpenRouterAPI(messages, systemPrompt);
    } catch (error) {
      if (i === retries) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000 * (i + 1)));
    }
  }
}

function callOpenRouterAPI(messages, systemPrompt) {
  return new Promise((resolve, reject) => {
    const apiKey = process.env.OPENROUTER_API_KEY;

    if (!apiKey) {
      return reject(new Error("OPENROUTER_API_KEY not set."));
    }

    const body = JSON.stringify({
      model: "openai/gpt-4o-mini",
      max_tokens: 800,
      temperature: 0.7,
      messages: [
        { role: "system", content: systemPrompt },
        ...messages
      ]
    });

    const options = {
      hostname: "openrouter.ai",
      port: 443,
      path: "/api/v1/chat/completions",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "Content-Length": Buffer.byteLength(body),
        "HTTP-Referer": "http://localhost:3000",
        "X-Title": "SpeakCoach AI"
      },
      timeout: 30000
    };

    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.error) {
            return reject(new Error(parsed.error.message || "OpenRouter API error"));
          }
          const text = parsed.choices?.[0]?.message?.content || "";
          if (!text) {
            return reject(new Error("OpenRouter returned an empty response."));
          }
          resolve(text);
        } catch (e) {
          reject(new Error(`OpenRouter returned non-JSON response: ${data.substring(0, 200)}`));
        }
      });
    });

    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("OpenRouter API request timeout"));
    });

    req.write(body);
    req.end();
  });
}

// ========== API ENDPOINTS ==========

async function handleAnalyze(body, userId) {
  console.log("📊 /api/analyze called");
  const { transcript, type } = body;
  
  if (!transcript || transcript.trim().length < 10) {
    throw new Error("Please provide a speech transcript of at least 10 characters.");
  }
  
  const sanitizedTranscript = transcript.trim().substring(0, 10000);
  const cacheKey = `analyze:${hashString(sanitizedTranscript + type)}`;
  const cached = getCachedResponse(cacheKey);
  if (cached) {
    return cached;
  }

  const systemPrompt = `You are SpeakCoach AI, an intelligent public speaking coach.

Analyze the speech and return ONLY valid JSON (no markdown, no extra text). Be honest but encouraging.

RESPONSE FORMAT:
{
  "overallScore": <0-100>,
  "grade": <"A"|"B"|"C"|"D"|"F">,
  "summary": <string>,
  "strengths": [<3 strings>],
  "improvements": [<3 strings>],
  "clarity": {"score":<0-100>,"feedback":<string>},
  "structure": {"score":<0-100>,"feedback":<string>},
  "vocabulary": {"score":<0-100>,"feedback":<string>},
  "engagement": {"score":<0-100>,"feedback":<string>},
  "fillerWords": {"count":<number>,"examples":[],"tip":<string>},
  "rewrittenOpening": <string>,
  "nextSteps": [<3 strings>]
}`;

  const userMessage = `Analyze this ${type || "speech"} and return ONLY valid JSON:

Speech: ${sanitizedTranscript}`;

  const raw = await callOpenRouterAPIWithRetry([{ role: "user", content: userMessage }], systemPrompt);
  
  let clean = raw.trim();
  clean = clean.replace(/```json\s*/gi, '');
  clean = clean.replace(/```\s*/g, '');
  
  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    clean = clean.substring(firstBrace, lastBrace + 1);
  }
  
  try {
    const result = JSON.parse(clean);
    setCachedResponse(cacheKey, result);
    return result;
  } catch (e) {
    // Fallback response
    return {
      overallScore: 75,
      grade: "C+",
      summary: "Analysis complete. Keep practicing!",
      strengths: ["Clear message", "Good effort"],
      improvements: ["Add more examples", "Work on pacing"],
      clarity: { score: 75, feedback: "Clear message" },
      structure: { score: 70, feedback: "Good structure" },
      vocabulary: { score: 75, feedback: "Good word choice" },
      engagement: { score: 70, feedback: "Engaging" },
      fillerWords: { count: 0, examples: [], tip: "Practice pausing" },
      rewrittenOpening: "Good morning everyone...",
      nextSteps: ["Practice daily", "Record yourself"]
    };
  }
}

async function handleChat(body, userId) {
  console.log("💬 /api/chat called");
  const { message, history } = body;
  if (!message) throw new Error("Message is required.");
  
  const sanitizedMessage = message.trim().substring(0, 2000);

  const systemPrompt = `You are SpeakCoach AI — a warm, encouraging public speaking coach. 
Keep responses concise (under 200 words), practical, and motivating. Be conversational.
Give specific, actionable advice. Use examples when helpful.`;

  const messages = [
    ...(history || []).slice(-5),
    { role: "user", content: sanitizedMessage },
  ];

  return await callOpenRouterAPIWithRetry(messages, systemPrompt);
}

async function handlePractice(body, userId) {
  console.log("🎯 /api/practice called");
  const { topic, level, duration } = body;

  const systemPrompt = `You are a professional speech writer. 
Generate a complete, well-structured speech on the given topic. 
The speech should be engaging, conversational, and written in clear paragraphs.
Write in full paragraphs like a real speech.`;

  const userMessage = `Write a complete ${duration}-minute speech on the topic: "${topic || 'public speaking'}". 
The speech should be for a ${level || 'intermediate'} level speaker.

Return ONLY valid JSON:
{
  "title": "Speech Title",
  "fullSpeech": "Complete speech with introduction, body paragraphs, and conclusion. Write in full sentences and paragraphs.",
  "keyPoints": ["Main point 1", "Main point 2", "Main point 3"],
  "tips": ["Delivery tip 1", "Delivery tip 2"],
  "timeBreakdown": {"intro": 30, "body": 60, "conclusion": 30}
}

The time breakdown should total ${duration * 60} seconds.`;

  const raw = await callOpenRouterAPIWithRetry([{ role: "user", content: userMessage }], systemPrompt);
  
  let clean = raw.trim();
  clean = clean.replace(/```json\s*/gi, '');
  clean = clean.replace(/```\s*/g, '');
  
  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    clean = clean.substring(firstBrace, lastBrace + 1);
  }
  
  try {
    return JSON.parse(clean);
  } catch (e) {
    const introTime = Math.round(duration * 0.15 * 60);
    const bodyTime = Math.round(duration * 0.60 * 60);
    const conclusionTime = Math.round(duration * 0.25 * 60);
    
    return {
      title: `Speech on ${topic || "Public Speaking"}`,
      fullSpeech: `Good morning everyone. Today, I want to talk about ${topic || "public speaking"}.

Let me start with a question: Have you ever thought about how ${topic || "public speaking"} affects your daily life? It's something that many of us overlook, but it plays a crucial role in our personal and professional development.

First, let's understand what ${topic || "public speaking"} really means. At its core, it's about connecting with people and sharing ideas effectively. Many people struggle with this because they don't have the right framework or guidance.

Second, consider the impact. When we master ${topic || "public speaking"}, we open doors to new opportunities. We become more confident, more capable, and more effective in everything we do.

Third, and most importantly, we need to take action. Knowledge without action is meaningless. So I encourage you to start implementing what you've learned today. Start small, but start now.

In conclusion, ${topic || "public speaking"} is not just a skill—it's a tool for transformation. I hope you take these insights and apply them in your own life. Thank you for listening.`,
      keyPoints: [
        `Understanding ${topic || "the topic"}`, 
        "The impact and benefits", 
        "Taking action and implementation"
      ],
      tips: [
        "Practice your delivery in front of a mirror",
        "Record yourself and listen back",
        "Use pauses effectively for emphasis"
      ],
      timeBreakdown: { 
        intro: introTime, 
        body: bodyTime, 
        conclusion: conclusionTime 
      }
    };
  }
}

function handleSignup(body) {
  console.log("📝 /api/signup called");
  const { email, password, name } = body;
  
  if (!email || !password) throw new Error("Email and password required");
  if (password.length < 6) throw new Error("Password must be at least 6 characters");
  
  const normalizedEmail = email.toLowerCase().trim();
  if (users.has(normalizedEmail)) throw new Error("User already exists");
  
  users.set(normalizedEmail, {
    password: hashPassword(password),
    name: name || email.split('@')[0],
    createdAt: new Date().toISOString(),
    provider: 'email'
  });
  saveUsers(users);
  
  saveUserChats(normalizedEmail, []);
  
  const token = generateSessionToken();
  sessions.set(token, { 
    email: normalizedEmail, 
    name: users.get(normalizedEmail).name,
    createdAt: Date.now(),
    lastActivity: Date.now()
  });
  
  return { token, user: { email: normalizedEmail, name: users.get(normalizedEmail).name } };
}

function handleLogin(body) {
  console.log("🔐 /api/login called");
  const { email, password } = body;
  
  if (!email || !password) throw new Error("Email and password required");
  const normalizedEmail = email.toLowerCase().trim();
  
  const user = users.get(normalizedEmail);
  if (!user) throw new Error("No account found");
  if (user.password !== hashPassword(password)) throw new Error("Invalid password");
  
  const token = generateSessionToken();
  sessions.set(token, { 
    email: normalizedEmail, 
    name: user.name,
    createdAt: Date.now(),
    lastActivity: Date.now()
  });
  
  return { token, user: { email: normalizedEmail, name: user.name } };
}

function handleLogout(body, sessionToken) {
  console.log("🚪 /api/logout called");
  if (sessionToken) sessions.delete(sessionToken);
  return { success: true };
}

function handleVerifySession(sessionToken) {
  if (sessionToken && sessions.has(sessionToken)) {
    const session = sessions.get(sessionToken);
    updateSessionActivity(sessionToken);
    return { authenticated: true, user: { email: session.email, name: session.name } };
  }
  return { authenticated: false };
}

function handleHealthCheck() {
  return {
    status: 'healthy',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    users: users.size,
    activeSessions: sessions.size,
    cacheSize: apiCache.size,
  };
}

function handleUserStats(userId) {
  return {
    speechesAnalyzed: 0,
    averageScore: 0,
    chatMessages: 0,
    practicePrompts: 0,
    lastActive: null
  };
}

function handleGetUserChats(userEmail) {
  const chats = loadUserChats(userEmail);
  return chats;
}

function handleSaveUserChats(userEmail, chats) {
  saveUserChats(userEmail, chats);
  return { success: true };
}

// ========== HTTP SERVER ==========
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const sessionToken = req.headers['x-session-token'];
  let userId = null;
  let userEmail = null;
  
  if (sessionToken && sessions.has(sessionToken)) {
    userEmail = sessions.get(sessionToken).email;
    userId = userEmail;
    updateSessionActivity(sessionToken);
  }
  
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Session-Token");
  res.setHeader("X-Content-Type-Options", "nosniff");
  
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  // API Routes
  if (url.pathname.startsWith("/api/")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const parsed = JSON.parse(body || "{}");
        let result;
        
        // Public routes
        if (url.pathname === "/api/signup") {
          result = handleSignup(parsed);
        }
        else if (url.pathname === "/api/login") {
          result = handleLogin(parsed);
        }
        else if (url.pathname === "/api/logout") {
          result = handleLogout(parsed, sessionToken);
        }
        else if (url.pathname === "/api/verify") {
          result = handleVerifySession(sessionToken);
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ success: true, data: result }));
        }
        else if (url.pathname === "/api/health") {
          result = handleHealthCheck();
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ success: true, data: result }));
        }
        // Protected routes
        else if (!userId) {
          throw new Error("Authentication required");
        }
        else if (url.pathname === "/api/stats") {
          result = handleUserStats(userId);
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ success: true, data: result }));
        }
        else if (url.pathname === "/api/user/chats") {
          result = handleGetUserChats(userEmail);
        }
        else if (url.pathname === "/api/user/chats/save") {
          result = handleSaveUserChats(userEmail, parsed.chats);
        }
        else if (url.pathname === "/api/analyze") {
          result = await handleAnalyze(parsed, userId);
        }
        else if (url.pathname === "/api/chat") {
          result = await handleChat(parsed, userId);
        }
        else if (url.pathname === "/api/practice") {
          result = await handlePractice(parsed, userId);
        }
        else {
          res.writeHead(404, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "Route not found" }));
        }

        const jsonResponse = JSON.stringify({ success: true, data: result });
        
        if (req.headers['accept-encoding'] && req.headers['accept-encoding'].includes('gzip')) {
          res.setHeader('Content-Encoding', 'gzip');
          zlib.gzip(jsonResponse, (err, compressed) => {
            if (err) {
              res.writeHead(200, { "Content-Type": "application/json" });
              return res.end(jsonResponse);
            }
            res.writeHead(200, { "Content-Type": "application/json", "Content-Length": compressed.length });
            res.end(compressed);
          });
        } else {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(jsonResponse);
        }
      } catch (err) {
        console.error("API Error:", err.message);
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // Serve static files from public directory
  let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
  filePath = path.join(PUBLIC_DIR, filePath);

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("File not found");
    }
    
    const ext = path.extname(filePath);
    const contentType = MIME[ext] || "application/octet-stream";
    
    res.writeHead(200, { "Content-Type": contentType });
    res.end(data);
  });
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));

const isValid = validateEnvironment();
if (!isValid) {
  console.log("\n⚠️  Please set your OpenRouter API key:");
  console.log("   On Windows: set OPENROUTER_API_KEY=your-key-here");
  console.log("   On Mac/Linux: export OPENROUTER_API_KEY=your-key-here");
  console.log("\n   Or create a .env file in the project root with:");
  console.log("   OPENROUTER_API_KEY=your-key-here");
  process.exit(1);
}

server.listen(PORT, () => {
  console.log("\n" + "=".repeat(50));
  console.log("🎤 SpeakCoach AI Server Running!");
  console.log("=".repeat(50));
  console.log(`📍 http://localhost:${PORT}`);
  console.log(`💾 Private chats in: ${CHATS_DIR}/`);
  console.log(`📁 Serve files from: ${PUBLIC_DIR}/`);
  console.log("=".repeat(50) + "\n");
});