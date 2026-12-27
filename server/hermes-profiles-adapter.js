"use strict";

/**
 * Мост «профили Гермеса → 3D-офис Claw3D».
 *
 * Штатный hermes-gateway-adapter.js показывает одного персонажа «Hermes» и временных
 * помощников. Этот мост показывает настоящих агентов владельца — профили из папок
 * %LOCALAPPDATA%\hermes и %LOCALAPPDATA%\hermes-kurator.
 *
 * Правила безопасности:
 *   - данные Гермеса только читаются (базы открываются readOnly), расписание, файлы и
 *     доска задач из офиса не меняются;
 *   - шлюзы и боты не запускаются и не перезапускаются;
 *   - чат по умолчанию «разговорный»: у агента нет терминала, файлов, Telegram и Instagram.
 *     Полный доступ — только если владелец сам поставит OFFICE_CHAT_TOOLS=full в .env;
 *   - задания (панель «Команда») добавляют только поиск в интернете. Готовый текст в файл
 *     записывает сам мост, агент к файлам владельца не прикасается;
 *   - слушаем только 127.0.0.1 и отбрасываем подключения с чужих сайтов (проверка Origin).
 *
 * Кто думает за агентов: Claude по подписке владельца (server/claude-brain.js). Если Claude не
 * ответил (лимит, нет входа, сбой), отвечает модель агента в Гермесе, и это видно в офисе.
 * Сами профили Гермеса не меняются: в Telegram агенты работают на своих моделях.
 *
 * Переменные окружения:
 *   HERMES_HOMES         папки Гермеса через «;»
 *   HERMES_ADAPTER_PORT  порт моста (18789)
 *   OFFICE_CHAT_TOOLS    наборы инструментов чата (по умолчанию «todo») или «full»
 *   OFFICE_CHAT_TIMEOUT  сколько секунд ждать ответа агента (180)
 *   OFFICE_TASK_TOOLS    наборы инструментов для заданий (по умолчанию «web,todo»)
 *   OFFICE_TASK_TIMEOUT  сколько секунд ждать результата задания (600)
 *   OFFICE_RESULTS_DIR   куда складывать готовые результаты (папка «Результаты заданий»)
 *   OFFICE_BRAIN         claude (по умолчанию) или hermes — думать моделями Гермеса, как раньше
 *   OFFICE_CLAUDE_TASK_MODEL     модель Claude для заданий и чата (claude-sonnet-5-6)
 *   OFFICE_CLAUDE_MEETING_MODEL  модель Claude для собраний (claude-haiku-5-5)
 *   OFFICE_CLAUDE_PATH   где лежит claude.exe, если установлен не через npm
 *   OPENCLAW_STATE_DIR   где хранить разговоры и задания офиса
 *
 * Если в папке Гермеса лежит snapshot.json — это копия для показа (см. scripts/export-snapshot.js):
 * агенты видны, но не отвечают, потому что живые остались на компьютере владельца.
 */

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { WebSocketServer } = require("ws");
const { askClaude } = require("./claude-brain.js");

const MAIN_KEY = "main";
const OFFICE_PREFIX = "[3D-офис Claw3D]";
const ACTIVITY_POLL_MS = 4000;
const ACTIVITY_QUIET_MS = 20000;
const MAX_MESSAGE_CHARS = 8000;
const MAX_PARALLEL_CHATS = 2;
/** На собрании ответы короткие: спрашиваем четверых сразу, чтобы владелец не ждал минуту. */
const MAX_PARALLEL_MEETING = 4;
const MAX_SAVED_TASKS = 100;
/** Сколько прошлых реплик офиса напоминаем Claude и сколько храним для показа в чате. */
const CONTEXT_MESSAGES = 10;
const CONTEXT_CHARS = 1500;
const MAX_SAVED_MESSAGES = 200;
const CLOSED_TASK = new Set(["done", "error", "cancelled"]);

function loadDotenv(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = rawLine.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
}

const readText = (filePath) => {
  try {
    return fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
};

const readJson = (filePath) => {
  try {
    return JSON.parse(readText(filePath) ?? "null");
  } catch {
    return null;
  }
};

const randomId = () => randomBytes(8).toString("hex");
const toMs = (seconds) => (typeof seconds === "number" ? Math.round(seconds * 1000) : null);
const localDay = (ms) => {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const sessionKeyOf = (agentId) => `agent:${agentId}:${MAIN_KEY}`;
const agentIdOf = (sessionKey) => String(sessionKey ?? "").split(":")[1] ?? "";

/** Достаёт description из profile.yaml: строка может быть в кавычках и переноситься. */
function parseDescription(yaml) {
  const lines = String(yaml ?? "").split(/\r?\n/);
  const start = lines.findIndex((line) => /^description:/.test(line));
  if (start < 0) return "";
  const parts = [lines[start].replace(/^description:\s*/, "")];
  for (let i = start + 1; i < lines.length && /^\s+\S/.test(lines[i]); i++) parts.push(lines[i].trim());
  return parts.join(" ").trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
}

/** «Куратор: следит за группой» → имя и роль. */
function splitDescription(description, fallbackName) {
  const index = description.indexOf(":");
  if (index <= 0 || index > 30) return { name: fallbackName, role: description };
  return { name: description.slice(0, index).trim(), role: description.slice(index + 1).trim() };
}

/** Базы Гермеса открываем только на чтение: рядом может работать живой шлюз. */
function withDb(filePath, fallback, run) {
  if (!fs.existsSync(filePath)) return fallback;
  let db;
  try {
    db = new DatabaseSync(filePath, { readOnly: true });
    db.exec("PRAGMA busy_timeout = 1500");
    return run(db);
  } catch (error) {
    console.warn(`[мост] не прочитал ${filePath}: ${error.message}`);
    return fallback;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

const isProcessAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

function gatewayAlive(home) {
  const state = readJson(path.join(home, "gateway_state.json"));
  return Boolean(state?.gateway_state === "running" && state.pid && isProcessAlive(state.pid));
}

/** Список агентов перечитывается каждый раз: новый профиль появится в офисе сам. */
function loadAgents(homes) {
  const agents = [];
  for (const home of homes) {
    const alive = gatewayAlive(home);
    const snapshotAt = readJson(path.join(home, "snapshot.json"))?.createdAt ?? null;
    let names = [];
    try {
      names = fs.readdirSync(path.join(home, "profiles"), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of names) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(home, "profiles", entry.name);
      if (!fs.existsSync(path.join(dir, "config.yaml"))) continue;
      const { name, role } = splitDescription(
        parseDescription(readText(path.join(dir, "profile.yaml"))),
        entry.name
      );
      const model = (readText(path.join(dir, "config.yaml")) ?? "").match(
        /^model:\s*\r?\n(?:[ \t]+.*\r?\n)*?[ \t]+default:[ \t]*["']?([^"'\r\n#]+)/m
      );
      agents.push({ id: entry.name, name, role, home, dir, alive, snapshotAt, model: model?.[1].trim() || "hermes" });
    }
  }
  const rank = (agent) => (agent.id === "orchestrator" ? 0 : 1);
  return agents.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}

const stateDb = (agent) => path.join(agent.dir, "state.db");

const cleanMessage = (text) =>
  text.startsWith(OFFICE_PREFIX) ? text.slice(text.indexOf("\n\n") + 2) : text;

function readMessages(agent, sessionId, limit) {
  return withDb(stateDb(agent), [], (db) => {
    const id =
      sessionId ??
      db.prepare("SELECT session_id FROM messages ORDER BY id DESC LIMIT 1").get()?.session_id;
    if (!id) return [];
    return db
      .prepare(
        `SELECT role, content, timestamp FROM messages
         WHERE session_id = ? AND role IN ('user','assistant') AND content IS NOT NULL AND content <> ''
         ORDER BY id DESC LIMIT ?`
      )
      .all(id, limit)
      .reverse()
      .map((row) => ({
        role: row.role,
        content: cleanMessage(String(row.content)),
        timestamp: toMs(row.timestamp),
      }));
  });
}

const lastActivity = (agent) =>
  withDb(stateDb(agent), { id: 0, at: null }, (db) => {
    const row = db.prepare("SELECT id, timestamp FROM messages ORDER BY id DESC LIMIT 1").get();
    return { id: row?.id ?? 0, at: toMs(row?.timestamp) };
  });

const emptyTotals = () => ({
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, totalCost: 0,
  inputCost: 0, outputCost: 0, cacheReadCost: 0, cacheWriteCost: 0, durationMs: 0,
});

function addTotals(target, source) {
  for (const key of Object.keys(target)) target[key] += source[key] ?? 0;
  return target;
}

/** Одна строка расходов в том виде, в каком её ждёт офис. */
function usageSession({ key, label, agentId, channel, model, provider, totals, startedMs, endedMs, byRole, toolCalls, tools }) {
  const total = Object.values(byRole).reduce((sum, n) => sum + n, 0);
  const date = localDay(startedMs);
  return {
    key, label, agentId, channel, model, modelProvider: provider, updatedAt: endedMs, date,
    usage: {
      ...totals,
      messageCounts: {
        total, user: byRole.user ?? 0, assistant: byRole.assistant ?? 0,
        toolCalls, toolResults: byRole.tool ?? 0, errors: 0,
      },
      toolUsage: { totalCalls: toolCalls, tools },
      modelUsage: [{ provider, model, count: 1, totals }],
      dailyBreakdown: [{ date, tokens: totals.totalTokens, cost: totals.totalCost }],
      dailyMessageCounts: [{ date, total, toolCalls, errors: 0 }],
    },
  };
}

/** Расходы берём из таблицы sessions: токены настоящие, доллары — оценка самого Гермеса. */
function readUsage(agent, fromMs, toMsLimit) {
  return withDb(stateDb(agent), [], (db) => {
    const tools = db.prepare(
      "SELECT tool_name AS name, COUNT(*) AS count FROM messages WHERE session_id = ? AND role = 'tool' GROUP BY tool_name"
    );
    const roles = db.prepare("SELECT role, COUNT(*) AS count FROM messages WHERE session_id = ? GROUP BY role");
    return db
      .prepare("SELECT * FROM sessions WHERE started_at >= ? AND started_at < ? ORDER BY started_at DESC")
      .all(fromMs / 1000, toMsLimit / 1000)
      .map((row) => {
        const totals = emptyTotals();
        totals.input = row.input_tokens ?? 0;
        totals.output = row.output_tokens ?? 0;
        totals.cacheRead = row.cache_read_tokens ?? 0;
        totals.cacheWrite = row.cache_write_tokens ?? 0;
        totals.totalTokens = totals.input + totals.output + totals.cacheRead + totals.cacheWrite;
        totals.totalCost = row.actual_cost_usd ?? row.estimated_cost_usd ?? 0;
        const startedMs = toMs(row.started_at);
        const endedMs = toMs(row.ended_at ?? row.last_activity_at) ?? startedMs;
        totals.durationMs = Math.max(0, endedMs - startedMs);
        const byRole = Object.fromEntries(roles.all(row.id).map((r) => [r.role, r.count]));
        return usageSession({
          key: `agent:${agent.id}:${row.id}`,
          label: row.title || `${row.source} ${localDay(startedMs)}`,
          agentId: agent.id, channel: row.source, model: row.model, provider: row.billing_provider || "hermes",
          totals, startedMs, endedMs, byRole, toolCalls: row.tool_call_count ?? 0,
          tools: tools.all(row.id).map((t) => ({ name: t.name ?? "tool", count: t.count })),
        });
      });
  });
}

function readCron(agent) {
  const raw = readJson(path.join(agent.dir, "cron", "jobs.json"));
  const jobs = Array.isArray(raw) ? raw : (raw?.jobs ?? []);
  return jobs.map((job) => {
    const time = (value) => (value ? Date.parse(value) || undefined : undefined);
    const schedule =
      job.schedule?.kind === "interval"
        ? { kind: "every", everyMs: job.schedule.minutes * 60000 }
        : job.schedule?.kind === "cron"
          ? { kind: "cron", expr: job.schedule.expr }
          : { kind: "at", at: job.schedule?.run_at ?? job.next_run_at ?? job.created_at ?? "" };
    return {
      id: `${agent.id}:${job.id}`,
      name: job.name || job.id,
      agentId: agent.id,
      sessionKey: sessionKeyOf(agent.id),
      description: String(job.prompt ?? "").slice(0, 300),
      enabled: job.enabled !== false,
      updatedAtMs: time(job.last_run_at) ?? time(job.created_at) ?? 0,
      schedule,
      sessionTarget: "isolated",
      wakeMode: "now",
      payload: { kind: "agentTurn", message: String(job.prompt ?? "").slice(0, 2000) },
      state: {
        nextRunAtMs: time(job.next_run_at),
        lastRunAtMs: time(job.last_run_at),
        lastStatus: ["ok", "error", "skipped"].includes(job.last_status) ? job.last_status : undefined,
        lastError: job.last_error ?? undefined,
      },
    };
  });
}

const TASK_STATUS = { done: "done", blocked: "blocked", running: "in_progress", in_progress: "in_progress", review: "review" };

function readTasks(home, knownAgentIds) {
  return withDb(path.join(home, "kanban.db"), [], (db) =>
    db
      .prepare("SELECT * FROM tasks ORDER BY created_at DESC LIMIT 200")
      .all()
      .map((row) => {
        const iso = (seconds) => new Date(toMs(seconds)).toISOString();
        const updated = row.completed_at ?? row.last_heartbeat_at ?? row.started_at ?? row.created_at;
        return {
          id: row.id,
          title: row.title,
          description: row.body ?? "",
          status: TASK_STATUS[row.status] ?? "todo",
          source: "openclaw_event",
          sourceEventId: null,
          assignedAgentId: knownAgentIds.has(row.assignee) ? row.assignee : null,
          createdAt: iso(row.created_at),
          updatedAt: iso(updated),
          lastActivityAt: iso(updated),
          playbookJobId: null, runId: null, channel: "hermes-kanban", externalThreadId: null,
          notes: [row.result, row.last_failure_error].filter(Boolean).map((note) => String(note).slice(0, 500)),
          archived: row.status === "archived",
        };
      })
  );
}

function readSkills(agent) {
  const root = path.join(agent.dir, "skills");
  const skills = [];
  const none = { bins: [], anyBins: [], env: [], config: [], os: [] };
  const add = (name, description, baseDir, filePath) =>
    skills.push({
      name, description, source: "hermes", bundled: true, filePath, baseDir,
      skillKey: name, always: false, disabled: false, blockedByAllowlist: false, eligible: true,
      requirements: none, missing: none, configChecks: [], install: [],
    });
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((entry) => entry.name === "SKILL.md")) {
      const filePath = path.join(dir, "SKILL.md");
      const head = (readText(filePath) ?? "").split(/^---\s*$/m)[1] ?? "";
      const field = (key) =>
        head.match(new RegExp(`^${key}:[ \\t]*["']?(.+?)["']?[ \\t]*\\r?$`, "m"))?.[1] ?? "";
      add(field("name") || path.basename(dir), field("description"), dir, filePath);
      return;
    }
    if (depth >= 3) return;
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(root, 0);
  // Доска в офисе открывается, только если у агента есть навык task-manager. У Гермеса доска своя (kanban.db).
  if (fs.existsSync(path.join(agent.home, "kanban.db"))) {
    add("task-manager", "Доска задач Гермеса: офис показывает её только для просмотра.", root, path.join(agent.home, "kanban.db"));
  }
  return { workspaceDir: agent.dir, managedSkillsDir: root, skills };
}

/** Находит python самого Гермеса: через него же работает штатный шлюз. */
function resolvePython(home) {
  const tools = path.join(home, "tools");
  const dir = fs
    .readdirSync(tools)
    .filter((name) => name.startsWith("python-"))
    .sort()
    .at(-1);
  if (!dir) throw new Error("не нашёл python Гермеса");
  return path.join(tools, dir, process.platform === "win32" ? "python.exe" : "bin/python3");
}

/** Частые причины отказа — по-русски и с подсказкой, что делать. */
function explainFailure(reason) {
  if (/No access token found|not logged in|login expired/i.test(reason)) {
    return `у этого агента нет входа в модель (${reason}). Остальные агенты работают; этому нужно выбрать модель командой «hermes model» в его профиле.`;
  }
  if (/429|quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(reason)) {
    return `закончился лимит запросов к модели, попробуй через минуту (${reason})`;
  }
  return reason;
}

/** Один вопрос агенту: hermes -p <профиль> --oneshot=<текст>. Без cmd.exe, аргументы не экранируем руками. */
function askHermes({ agent, message, sessionId, toolsets, timeoutMs }) {
  const usageFile = path.join(os.tmpdir(), `claw3d-usage-${randomId()}.json`);
  const args = ["-m", "hermes_cli.main", "-p", agent.id, `--oneshot=${message}`, "--usage-file", usageFile];
  if (toolsets !== "full") args.push("-t", toolsets);
  if (sessionId) args.push("--resume", sessionId);
  const child = spawn(resolvePython(agent.home), args, {
    cwd: agent.dir,
    env: {
      ...process.env,
      HERMES_HOME: agent.home,
      PYTHONPATH: path.join(agent.home, "hermes-agent"),
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
    },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const done = new Promise((resolve, reject) => {
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Агент не ответил за ${Math.round(timeoutMs / 1000)} с`));
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (chunk) => (out += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (err = (err + chunk).slice(-4000)));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const usage = readJson(usageFile);
      fs.rmSync(usageFile, { force: true });
      if (out.trim()) return resolve({ text: out.trim(), sessionId: usage?.session_id ?? null });
      const reason = usage?.failure || err.trim().split(/\r?\n/).at(-1) || `код выхода ${code}`;
      reject(new Error(`Гермес не дал ответа: ${explainFailure(redact(String(reason)).slice(0, 400))}`));
    });
  });
  return { child, done };
}

function redact(text) {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***")
    .replace(/\b\d{8,12}:[A-Za-z0-9_-]{20,}\b/g, "***")
    .replace(/\b(AIza|sk-|sk_)[A-Za-z0-9_-]{10,}/g, "***");
}

/** С чужого сайта в мост не подключиться: у страницы будет свой Origin. */
function isAllowedOrigin(origin, port) {
  if (!origin) return true;
  return [`http://localhost:${port}`, `http://127.0.0.1:${port}`].includes(origin);
}

const READ_ONLY = {
  "agents.create": "создать агента",
  "agents.delete": "удалить агента",
  "agents.update": "переименовать агента",
  "agents.files.set": "изменить файлы агента",
  "cron.add": "добавить задачу в расписание",
  "cron.remove": "удалить задачу из расписания",
  "cron.patch": "изменить расписание",
  "cron.run": "запустить задачу по расписанию",
  "skills.install": "установить навык",
  "skills.update": "изменить навык",
};

/** Имя файла из текста задания: без запрещённых в Windows знаков и путей. */
const fileTitle = (text) =>
  text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "") || "без названия";

const fileStamp = (ms) => {
  const d = new Date(ms);
  return `${localDay(ms)} ${String(d.getHours()).padStart(2, "0")}-${String(d.getMinutes()).padStart(2, "0")}`;
};

function createAdapter(options) {
  const { homes, port, toolsets = "todo", timeoutMs = 180000, stateDir, ask = askHermes } = options;
  const { taskToolsets = "web,todo", taskTimeoutMs = 600000, demoDelayMs = 12000 } = options;
  const resultsDir = options.resultsDir ?? path.join(stateDir, "Результаты заданий");
  const tasksFile = path.join(stateDir, "claw3d", "office-tasks.json");
  const sessionsFile = path.join(stateDir, "claw3d", "hermes-office-sessions.json");
  const officeSessions = readJson(sessionsFile) ?? {};
  // Claude подключает только запуск офиса (низ файла): тесты без него настоящую подписку не тратят.
  const { claude = null, taskModel = "claude-sonnet-5-6", meetingModel = "claude-haiku-5-5" } = options;
  const chatsFile = path.join(stateDir, "claw3d", "office-chats.json");
  const claudeUsageFile = path.join(stateDir, "claw3d", "claude-usage.jsonl");
  /** Разговоры офиса: { [agentId]: { model?, messages: [{ role, content, timestamp }] } } */
  const chats = readJson(chatsFile) ?? {};
  const clients = new Set();
  const runs = new Map();
  const live = new Map();

  const listAgents = () => loadAgents(homes);
  const findAgent = (id) => listAgents().find((agent) => agent.id === id);
  const broadcast = (event, payload) => {
    for (const send of clients) send({ type: "event", event, payload });
  };
  const ok = (id, payload = {}) => ({ type: "res", id, ok: true, payload });
  const fail = (id, code, message) => ({ type: "res", id, ok: false, error: { code, message } });

  function saveSessions() {
    fs.mkdirSync(path.dirname(sessionsFile), { recursive: true });
    fs.writeFileSync(sessionsFile, JSON.stringify(officeSessions, null, 2));
  }

  // ── Кто думает за агента ──────────────────────────────────────────────────────

  const claudeModels = [...new Set([taskModel, meetingModel])];
  const usesClaude = (agent) => Boolean(claude) && !agent.snapshotAt;
  /** Полный доступ (OFFICE_CHAT_TOOLS=full) есть только у Гермеса, поэтому такой чат идёт к нему. */
  const chatModels = (agent) => (usesClaude(agent) && toolsets !== "full" ? [...claudeModels, agent.model] : [agent.model]);
  const chatModel = (agent) => {
    const models = chatModels(agent);
    return models.includes(chats[agent.id]?.model) ? chats[agent.id].model : models[0];
  };
  const providerOf = (model) => (claude && claudeModels.includes(model) ? "claude" : "hermes");
  /** «claude-sonnet-5-6» → «Claude Sonnet 5.6», «gemini-3.5-flash-lite» → «Gemini». */
  const modelName = (model) => {
    const [, family, version = ""] = model.match(/^claude-([a-z]+)-?([\d-]*)$/) ?? [];
    if (family) return `Claude ${family[0].toUpperCase()}${family.slice(1)} ${version.replace("-", ".")}`.trim();
    return /gemini/i.test(model) ? "Gemini" : `Гермес (${model})`;
  };

  function saveChats() {
    fs.mkdirSync(path.dirname(chatsFile), { recursive: true });
    fs.writeFileSync(chatsFile, JSON.stringify(chats, null, 2));
  }

  const history = (agent) =>
    chats[agent.id]?.messages ?? (officeSessions[agent.id] ? readMessages(agent, officeSessions[agent.id], MAX_SAVED_MESSAGES) : []);

  function remember(agent, question, answer, askedAt) {
    const messages = [
      ...history(agent),
      { role: "user", content: question, timestamp: askedAt },
      { role: "assistant", content: answer, timestamp: Date.now() },
    ].slice(-MAX_SAVED_MESSAGES);
    chats[agent.id] = { ...chats[agent.id], messages };
    saveChats();
  }

  /** Роль агента для Claude: его характер и память из профиля Гермеса плюс правила этой комнаты. */
  function rolePrompt(agent, note) {
    const memory = ["MEMORY.md", "USER.md"].map((name) => readText(path.join(agent.dir, "memories", name))?.trim()).filter(Boolean);
    return [
      readText(path.join(agent.dir, "SOUL.md"))?.trim() || `Ты — ${agent.name}. ${agent.role}`,
      memory.length ? `# Что ты помнишь\n\n${memory.join("\n\n")}` : "",
      `# Где ты сейчас\n\nСегодня ${new Date().toLocaleDateString("ru-RU", { dateStyle: "full" })}. Ты в 3D-офисе Санжара, с тобой говорит сам владелец. ${note}`,
    ].filter(Boolean).join("\n\n");
  }

  function withContext(agent, text) {
    const past = history(agent).slice(-CONTEXT_MESSAGES).map(({ role, content }) =>
      `${role === "user" ? "Владелец" : "Ты"}: ${content.length > CONTEXT_CHARS ? `${content.slice(0, CONTEXT_CHARS)}…` : content}`
    );
    return past.length ? `Раньше в офисе вы говорили:\n\n${past.join("\n\n")}\n\n---\n\nСейчас владелец пишет:\n\n${text}` : text;
  }

  function saveClaudeUsage(agent, model, usage, startedMs) {
    const line = JSON.stringify({ agentId: agent.id, model, startedMs, endedMs: Date.now(), ...usage });
    fs.mkdirSync(path.dirname(claudeUsageFile), { recursive: true });
    fs.appendFileSync(claudeUsageFile, `${line}\n`);
  }

  /** Ответы Claude для страницы расходов. Токены настоящие, доллары — ноль: это подписка. */
  const readClaudeUsage = (from, to) =>
    (readText(claudeUsageFile) ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line))
      .filter((row) => row.startedMs >= from && row.startedMs < to)
      .map((row, index) => {
        const totals = { ...emptyTotals(), input: row.input, output: row.output, cacheRead: row.cacheRead, cacheWrite: row.cacheWrite };
        totals.totalTokens = row.input + row.output + row.cacheRead + row.cacheWrite;
        totals.durationMs = row.endedMs - row.startedMs;
        return usageSession({
          key: `agent:${row.agentId}:claude-${row.startedMs}-${index}`, label: `3D-офис ${localDay(row.startedMs)}`,
          agentId: row.agentId, channel: "office", model: row.model, provider: "claude",
          totals, startedMs: row.startedMs, endedMs: row.endedMs, byRole: { user: 1, assistant: 1 }, toolCalls: 0, tools: [],
        });
      });

  /**
   * Спрашивает Claude, а если он не ответил — модель агента в Гермесе. Возвращает ответ и подпись,
   * кто ответил; note объясняет, почему пришлось звать запасного.
   */
  async function think({ agent, run, text, note, tools, waitMs, model }) {
    let claudeError = null;
    if (providerOf(model) === "claude") {
      const startedMs = Date.now();
      try {
        const { child, done } = claude({
          role: rolePrompt(agent, note), message: withContext(agent, text), model,
          web: tools.split(",").includes("web"), timeoutMs: waitMs,
        });
        run.child = child;
        const result = await done;
        saveClaudeUsage(agent, model, result.usage, startedMs);
        return { text: result.text, by: modelName(model) };
      } catch (error) {
        if (run.aborted) throw error;
        claudeError = redact(error.message);
        console.warn(`[мост] ${agent.id}: ${claudeError}, спрашиваю запасного (${agent.model})`);
      }
    }
    try {
      const { child, done } = ask({
        agent, toolsets: tools, timeoutMs: waitMs,
        message: `${OFFICE_PREFIX} ${note}\n\n${text}`,
        sessionId: officeSessions[agent.id],
      });
      run.child = child;
      const result = await done;
      if (result.sessionId) {
        officeSessions[agent.id] = result.sessionId;
        saveSessions();
      }
      return { text: result.text, by: modelName(agent.model), ...(claudeError && { byNote: `Ответил запасной: ${claudeError}.` }) };
    } catch (error) {
      throw claudeError ? new Error(`${claudeError}, и запасной тоже не ответил. ${error.message}`) : error;
    }
  }

  function statusSummary() {
    const byAgent = listAgents().map((agent) => ({
      agentId: agent.id,
      recent: [{ key: sessionKeyOf(agent.id), updatedAt: lastActivity(agent).at }],
    }));
    return { sessions: { recent: byAgent.flatMap((entry) => entry.recent).filter((r) => r.updatedAt), byAgent } };
  }

  const lifecycle = (agentId, runId, phase) =>
    broadcast("agent", { runId, sessionKey: sessionKeyOf(agentId), stream: "lifecycle", data: { phase } });

  /** Если агент реально работает (Telegram, расписание, kanban), его персонаж в офисе оживает. */
  function pollActivity() {
    if (clients.size === 0) return;
    for (const agent of listAgents()) {
      const { id } = lastActivity(agent);
      const known = live.get(agent.id);
      if (!known) {
        live.set(agent.id, { lastId: id, runId: null, seenAt: 0 });
      } else if (id > known.lastId) {
        known.lastId = id;
        known.seenAt = Date.now();
        const busyWithOffice = [...runs.values()].some((run) => run.agentId === agent.id);
        if (!known.runId && !busyWithOffice) {
          known.runId = `live-${randomId()}`;
          lifecycle(agent.id, known.runId, "start");
        }
      } else if (known.runId && Date.now() - known.seenAt > ACTIVITY_QUIET_MS) {
        lifecycle(agent.id, known.runId, "end");
        known.runId = null;
        broadcast("presence", statusSummary());
      }
    }
  }

  const isBusy = (agentId) => [...runs.values()].some((run) => run.agentId === agentId);

  /** Общий путь чата и заданий: персонаж садится за стол, агент отвечает, разговор запоминается. */
  async function runAgent({ agent, runId, text, note, tools, waitMs, model, demoText, demoMs = demoDelayMs }) {
    const sessionKey = sessionKeyOf(agent.id);
    const run = { agentId: agent.id, sessionKey, aborted: false, child: null };
    const askedAt = Date.now();
    runs.set(runId, run);
    const emit = (state, extra) => broadcast("chat", { runId, sessionKey, state, ...extra });
    await new Promise((resolve) => setImmediate(resolve));
    lifecycle(agent.id, runId, "start");
    emit("delta", { message: { role: "assistant", content: "…" } });
    try {
      let result;
      if (demoText) {
        await new Promise((resolve) => setTimeout(resolve, demoMs));
        result = { text: demoText };
      } else {
        result = await think({ agent, run, text, note, tools, waitMs, model });
      }
      if (run.aborted) return { aborted: true };
      const answer = result.byNote ? `${result.text}\n\n_${result.byNote}_` : result.text;
      if (!demoText) remember(agent, text, answer, askedAt);
      emit("final", { stopReason: "end_turn", message: { role: "assistant", content: answer } });
      return result;
    } catch (error) {
      if (run.aborted) return { aborted: true };
      const errorMessage = redact(error.message);
      emit("error", { errorMessage });
      return { error: errorMessage };
    } finally {
      runs.delete(runId);
      const known = live.get(agent.id);
      if (known) known.lastId = lastActivity(agent).id;
      lifecycle(agent.id, runId, "end");
      broadcast("presence", statusSummary());
      setImmediate(pumpTasks);
    }
  }

  function startChat(params) {
    const agent = findAgent(agentIdOf(params.sessionKey));
    if (!agent) throw new Error("Такого агента нет среди профилей Гермеса.");
    if (agent.snapshotAt) {
      throw new Error("Это копия офиса для показа. Живые агенты работают на компьютере Санжара и отсюда не отвечают.");
    }
    const text = String(params.message ?? "").trim();
    const runId = params.idempotencyKey || randomId();
    if (!text) return { status: "no-op", runId };
    if (text.length > MAX_MESSAGE_CHARS) throw new Error(`Сообщение длиннее ${MAX_MESSAGE_CHARS} символов.`);
    if (isBusy(agent.id)) throw new Error(`${agent.name} ещё занят прошлым вопросом или заданием.`);
    if (runs.size >= MAX_PARALLEL_CHATS) throw new Error("Сейчас уже работают два агента, подожди немного.");
    const note =
      toolsets === "full"
        ? "Пишет владелец."
        : "Пишет владелец. Это разговор: рабочие инструменты отключены, поэтому отвечай словами и не говори, что что-то выполнил.";
    void runAgent({ agent, runId, text, note, tools: toolsets, waitMs: timeoutMs, model: chatModel(agent) });
    return { status: "started", runId };
  }

  // ── Задания: очередь, результат в файл ────────────────────────────────────────

  const savedTasks = readJson(tasksFile);
  const tasks = Array.isArray(savedTasks) ? savedTasks : [];
  // После перезапуска старое само не продолжаем: владелец мог давно передумать.
  for (const task of tasks) {
    if (CLOSED_TASK.has(task.status)) continue;
    Object.assign(task, { status: "error", error: "Офис закрыли, пока задание выполнялось. Дай его ещё раз.", finishedAt: Date.now() });
  }

  function saveTasks() {
    while (tasks.length > MAX_SAVED_TASKS && CLOSED_TASK.has(tasks[0].status)) tasks.shift();
    fs.mkdirSync(path.dirname(tasksFile), { recursive: true });
    fs.writeFileSync(tasksFile, JSON.stringify(tasks, null, 2));
  }

  /** Записывает результат рядом с проектом. Два одинаковых имени не затирают друг друга. */
  function saveResult(name, text) {
    fs.mkdirSync(resultsDir, { recursive: true });
    for (let i = 1; ; i++) {
      const file = path.join(resultsDir, `${name}${i > 1 ? ` (${i})` : ""}.md`);
      try {
        fs.writeFileSync(file, text, { flag: "wx" });
        return file;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
  }

  const TASK_NOTE =
    "Владелец дал тебе задание из 3D-офиса. Здесь у тебя есть только поиск в интернете: файлов, терминала, Telegram и Instagram нет, " +
    "поэтому не говори, что что-то отправил, сохранил или опубликовал. Не задавай уточняющих вопросов — сделай разумное предположение. " +
    "Верни готовый результат целиком одним сообщением на языке задания, офис сам сохранит его в файл.";
  const MEETING_NOTE =
    "Владелец собрал всех агентов на собрание в 3D-офисе. Выскажись по теме со стороны своей роли: 1–2 коротких предложения, " +
    "не длиннее 200 знаков, простым языком, без списков и разметки. Не выдумывай сделанную работу.";

  async function runTask(task) {
    const agent = findAgent(task.agentId);
    Object.assign(task, { status: "running", startedAt: Date.now() });
    const meeting = task.kind === "meeting";
    const result = agent
      ? await runAgent({
          agent, runId: task.runId, text: meeting ? `Тема собрания: ${task.text}` : task.text,
          note: meeting ? MEETING_NOTE : TASK_NOTE, tools: meeting ? "todo" : taskToolsets, waitMs: taskTimeoutMs,
          // Полный доступ (OFFICE_TASK_TOOLS=full) умеет только Гермес.
          model: !usesClaude(agent) || (!meeting && taskToolsets === "full") ? agent.model : meeting ? meetingModel : taskModel,
          demoMs: meeting ? demoDelayMs / 10 : demoDelayMs,
          demoText: agent.snapshotAt
            ? meeting
              ? `ДЕМО. Я — ${agent.name}. ${agent.role}`.slice(0, 200)
              : `ДЕМО: это копия офиса для показа, живого агента здесь нет. На компьютере Санжара ${agent.name} выполнил бы задание «${task.text.slice(0, 200)}» и вернул бы сюда готовый текст.`
            : null,
        })
      : { error: "Такого агента больше нет среди профилей Гермеса." };
    task.finishedAt = Date.now();
    if (result.aborted) task.status = "cancelled";
    else if (result.error) Object.assign(task, { status: "error", error: result.error });
    else {
      Object.assign(task, { status: "done", result: result.text, by: result.by, byNote: result.byNote });
      if (!meeting && !agent.snapshotAt) {
        try {
          task.file = saveResult(
            `${fileStamp(task.finishedAt)} ${fileTitle(agent.name)} — ${fileTitle(task.text)}`,
            `# ${agent.name}: задание из 3D-офиса\n\n**Задание:** ${task.text}\n\n**Готово:** ${new Date(task.finishedAt).toLocaleString("ru-RU")}\n\n**Ответил:** ${result.by}. ${result.byNote ?? ""}\n\n---\n\n${result.text}\n`
          );
        } catch (error) {
          task.fileError = `Результат есть, но файл не записался: ${error.message}`;
        }
      }
    }
    if (meeting) finishMeeting(task.batchId, Boolean(agent?.snapshotAt));
    saveTasks();
  }

  /** Когда высказались все, складываем ответы в один протокол. */
  function finishMeeting(batchId, demo) {
    const batch = tasks.filter((task) => task.kind === "meeting" && task.batchId === batchId);
    if (demo || batch.some((task) => !CLOSED_TASK.has(task.status)) || !batch.some((task) => task.result)) return;
    const lines = batch.map((task) => `**${task.agentName}:** ${task.result ?? `не ответил — ${task.error ?? "собрание отменили"}`}`);
    try {
      const file = saveResult(
        `${fileStamp(Date.now())} Собрание — ${fileTitle(batch[0].text)}`,
        `# Собрание: ${batch[0].text}\n\n${new Date().toLocaleString("ru-RU")}\n\n${lines.join("\n\n")}\n`
      );
      for (const task of batch) task.file = file;
    } catch (error) {
      for (const task of batch) task.fileError = `Протокол не записался: ${error.message}`;
    }
  }

  function pumpTasks() {
    for (const task of tasks) {
      const limit = task.kind === "meeting" ? MAX_PARALLEL_MEETING : MAX_PARALLEL_CHATS;
      if (runs.size >= limit) continue;
      if (task.status === "queued" && !isBusy(task.agentId)) {
        runTask(task).catch((error) => {
          console.error(`[мост] задание ${task.id}: ${redact(error.message)}`);
          Object.assign(task, { status: "error", error: redact(error.message), finishedAt: Date.now() });
        });
      }
    }
  }

  function createTasks(params) {
    const text = String(params.text ?? "").trim();
    if (!text) throw new Error("Напиши, что нужно сделать.");
    if (text.length > MAX_MESSAGE_CHARS) throw new Error(`Задание длиннее ${MAX_MESSAGE_CHARS} символов.`);
    const ids = [...new Set(Array.isArray(params.agentIds) ? params.agentIds : [])];
    const agents = listAgents().filter((agent) => ids.includes(agent.id));
    if (agents.length === 0 || agents.length !== ids.length) throw new Error("Выбери агентов из списка.");
    const kind = params.kind === "meeting" ? "meeting" : "task";
    const batchId = String(params.batchId || randomId()).slice(0, 80);
    const created = agents.map((agent) => {
      const id = randomId();
      return {
        id, batchId, runId: `task-${id}`, kind, agentId: agent.id, agentName: agent.name, text,
        status: "queued", demo: Boolean(agent.snapshotAt), createdAt: Date.now(),
      };
    });
    tasks.push(...created);
    saveTasks();
    pumpTasks();
    return { batchId, tasks: created };
  }

  function cancelTasks(match) {
    let cancelled = 0;
    for (const task of tasks) {
      if (CLOSED_TASK.has(task.status) || !match(task)) continue;
      cancelled++;
      if (task.status === "running") abortChat({ runId: task.runId });
      else Object.assign(task, { status: "cancelled", finishedAt: Date.now() });
    }
    saveTasks();
    return { cancelled };
  }

  function abortChat(params) {
    let aborted = 0;
    for (const [runId, run] of runs) {
      if (params.runId ? runId !== params.runId : run.sessionKey !== params.sessionKey) continue;
      run.aborted = true;
      run.child?.kill();
      broadcast("chat", { runId, sessionKey: run.sessionKey, state: "aborted" });
      aborted++;
    }
    return { ok: true, aborted };
  }

  function usageBetween(params) {
    const from = Date.parse(`${params.startDate ?? "1970-01-01"}T00:00:00`);
    const to = Date.parse(`${params.endDate ?? localDay(Date.now())}T00:00:00`) + 86400000;
    return [...listAgents().flatMap((agent) => readUsage(agent, from, to)), ...readClaudeUsage(from, to)];
  }

  async function handle(method, params, id) {
    if (READ_ONLY[method]) {
      return fail(id, "READ_ONLY", `Офис показывает настоящих агентов Гермеса только для просмотра — ${READ_ONLY[method]} отсюда нельзя.`);
    }
    switch (method) {
      case "agents.list": {
        const agents = listAgents();
        return ok(id, {
          defaultId: agents[0]?.id ?? "", mainKey: MAIN_KEY,
          agents: agents.map((agent) => ({
            id: agent.id, name: agent.name, workspace: agent.dir,
            identity: { name: agent.name },
            role: agent.alive || agent.snapshotAt ? agent.role : `Шлюз выключен · ${agent.role}`,
          })),
        });
      }
      case "agents.files.get": {
        const agent = findAgent(params.agentId);
        const file = { "SOUL.md": "SOUL.md", "MEMORY.md": "memories/MEMORY.md", "USER.md": "memories/USER.md" }[params.name];
        const filePath = agent && file ? path.join(agent.dir, file) : null;
        const content = filePath ? readText(filePath) : null;
        return ok(id, { workspace: agent?.dir, file: content === null ? { missing: true } : { content, path: filePath } });
      }
      case "config.get":
        return ok(id, { config: { gateway: { reload: { mode: "hot" } } }, hash: "hermes-profiles", exists: true, path: "" });
      case "config.set":
      case "config.patch":
        return ok(id, { hash: "hermes-profiles" });
      case "sessions.list": {
        const sessions = listAgents()
          .filter((agent) => !params.agentId || agent.id === params.agentId)
          .map((agent) => ({
            key: sessionKeyOf(agent.id), agentId: agent.id, updatedAt: lastActivity(agent).at, displayName: "Main",
            origin: { label: agent.name, provider: "hermes" }, model: chatModel(agent), modelProvider: providerOf(chatModel(agent)),
          }));
        return ok(id, { sessions });
      }
      case "sessions.preview": {
        const previews = (params.keys ?? []).map((key) => {
          const agent = findAgent(agentIdOf(key));
          const items = agent ? readMessages(agent, agent.snapshotAt ? officeSessions[agent.id] : null, params.limit ?? 8) : [];
          return {
            key, status: items.length ? "ok" : "empty",
            items: items.map((m) => ({ role: m.role, text: m.content.slice(0, params.maxChars ?? 240), timestamp: m.timestamp })),
          };
        });
        return ok(id, { ts: Date.now(), previews });
      }
      case "sessions.patch": {
        const agent = findAgent(agentIdOf(params.key));
        if (!agent) return fail(id, "NOT_FOUND", "Такого агента нет среди профилей Гермеса.");
        if (params.model !== undefined) {
          // Список в чате присылает «claude/имя» или «hermes/имя»; пусто — вернуть модель по умолчанию.
          const model = params.model === null ? undefined : String(params.model).replace(/^(claude|hermes)\//, "");
          if (model && !chatModels(agent).includes(model)) return fail(id, "MODEL_REJECTED", `${agent.name} так не умеет: выбери ${chatModels(agent).map(modelName).join(" или ")}.`);
          chats[agent.id] = { ...chats[agent.id], messages: history(agent), model };
          saveChats();
        }
        return ok(id, { ok: true, key: params.key, entry: {}, resolved: { model: chatModel(agent), modelProvider: providerOf(chatModel(agent)) } });
      }
      case "sessions.reset":
        // Забываем только разговор офиса. История самого агента остаётся в его базе.
        delete officeSessions[agentIdOf(params.key)];
        saveSessions();
        if (chats[agentIdOf(params.key)]) chats[agentIdOf(params.key)].messages = [];
        saveChats();
        return ok(id, { ok: true });
      case "sessions.usage": {
        const sessions = usageBetween(params);
        const totals = sessions.reduce((sum, s) => addTotals(sum, s.usage), emptyTotals());
        return ok(id, { sessions: sessions.slice(0, params.limit ?? 1000), totals });
      }
      case "usage.cost": {
        const days = new Map();
        for (const s of usageBetween(params)) {
          if (!days.has(s.date)) days.set(s.date, emptyTotals());
          addTotals(days.get(s.date), s.usage);
        }
        return ok(id, { daily: [...days].sort().map(([date, totals]) => ({ date, ...totals })) });
      }
      case "chat.send":
        try {
          return ok(id, startChat(params));
        } catch (error) {
          return fail(id, "CHAT_REJECTED", error.message);
        }
      case "chat.abort":
        return ok(id, abortChat(params));
      case "chat.history": {
        const agent = findAgent(agentIdOf(params.sessionKey));
        const limit = Math.min(params.limit ?? 100, 200);
        const messages = agent ? (chats[agent.id]?.messages?.slice(-limit) ?? readMessages(agent, officeSessions[agent.id], limit)) : [];
        return ok(id, { sessionKey: params.sessionKey, messages });
      }
      case "agent.wait": {
        const until = Date.now() + (params.timeoutMs ?? 30000);
        while (runs.has(params.runId) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
        return ok(id, { status: runs.has(params.runId) ? "running" : "done" });
      }
      case "exec.approvals.get":
        return ok(id, { path: "", exists: true, hash: "hermes-profiles", file: { version: 1, defaults: { security: "full", ask: "off", autoAllowSkills: true }, agents: {} } });
      case "exec.approvals.set":
      case "exec.approval.resolve":
      case "wake":
        return ok(id, { ok: true, hash: "hermes-profiles" });
      case "status":
        return ok(id, statusSummary());
      case "skills.status": {
        const agent = findAgent(params.agentId) ?? listAgents()[0];
        return ok(id, agent ? readSkills(agent) : { workspaceDir: "", managedSkillsDir: "", skills: [] });
      }
      case "models.list":
        return ok(id, {
          models: [...new Set(listAgents().flatMap(chatModels))].map((model) => ({
            id: model, name: modelName(model), provider: providerOf(model), ...(providerOf(model) === "claude" && { reasoning: false }),
          })),
        });
      case "cron.list": {
        const jobs = listAgents().flatMap(readCron);
        return ok(id, { jobs: params.includeDisabled === false ? jobs.filter((job) => job.enabled) : jobs });
      }
      case "office.tasks.list":
        return ok(id, { tasks: tasks.slice(-60).reverse(), resultsDir, tools: taskToolsets });
      case "office.tasks.create":
        try {
          return ok(id, createTasks(params));
        } catch (error) {
          return fail(id, "TASK_REJECTED", error.message);
        }
      case "office.tasks.cancel":
        return ok(id, cancelTasks((task) => (params.id ? task.id === params.id : Boolean(params.batchId) && task.batchId === params.batchId)));
      case "office.tasks.clear": {
        // Убираем из списка только законченное. Файлы с результатами остаются.
        const open = tasks.filter((task) => !CLOSED_TASK.has(task.status));
        tasks.splice(0, tasks.length, ...open);
        saveTasks();
        return ok(id, {});
      }
      case "tasks.list": {
        const known = new Set(listAgents().map((agent) => agent.id));
        return ok(id, { tasks: homes.flatMap((home) => readTasks(home, known)) });
      }
      default:
        return fail(id, "METHOD_NOT_FOUND", `unknown method: ${method}`);
    }
  }

  function start() {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Мост Гермес → Claw3D работает. Агентов: ${listAgents().length}\n`);
    });
    const wss = new WebSocketServer({ server, verifyClient: ({ origin }) => isAllowedOrigin(origin, server.address().port) });
    wss.on("connection", (ws) => {
      let connected = false;
      let seq = 0;
      const send = (frame) => {
        if (ws.readyState !== ws.OPEN) return;
        ws.send(JSON.stringify(frame.type === "event" ? { seq: seq++, ...frame } : frame));
      };
      send({ type: "event", event: "connect.challenge", payload: { nonce: randomId() } });
      ws.on("message", async (raw) => {
        let frame;
        try {
          frame = JSON.parse(raw.toString("utf8"));
        } catch {
          return;
        }
        if (frame?.type !== "req" || typeof frame.id !== "string" || typeof frame.method !== "string") return;
        if (frame.method === "connect") {
          connected = true;
          clients.add(send);
          const agents = listAgents();
          return send(
            ok(frame.id, {
              type: "hello-ok", protocol: 3, adapterType: "hermes",
              features: {
                methods: ["agents.list", "agents.files.get", "sessions.list", "sessions.preview", "sessions.patch", "sessions.reset",
                  "sessions.usage", "usage.cost", "chat.send", "chat.abort", "chat.history", "agent.wait", "status", "config.get",
                  "exec.approvals.get", "skills.status", "models.list", "tasks.list", "cron.list",
                  "office.tasks.list", "office.tasks.create", "office.tasks.cancel", "office.tasks.clear"],
                events: ["chat", "agent", "presence"],
              },
              snapshot: {
                health: { agents: agents.map((a, i) => ({ agentId: a.id, name: a.name, isDefault: i === 0 })), defaultAgentId: agents[0]?.id },
                sessionDefaults: { mainKey: MAIN_KEY },
              },
              auth: { role: "operator", scopes: ["operator.read", "operator.write"] },
              policy: { tickIntervalMs: 30000 },
            })
          );
        }
        if (!connected) return send(fail(frame.id, "not_connected", "Сначала connect."));
        try {
          send(await handle(frame.method, frame.params ?? {}, frame.id));
        } catch (error) {
          console.error(`[мост] ${frame.method}: ${redact(error.message)}`);
          send(fail(frame.id, "internal_error", redact(error.message)));
        }
      });
      ws.on("close", () => clients.delete(send));
      ws.on("error", () => clients.delete(send));
    });
    const timer = setInterval(pollActivity, ACTIVITY_POLL_MS);
    return new Promise((resolve, reject) => {
      server.on("error", reject);
      server.listen(port, "127.0.0.1", () =>
        resolve({
          port: server.address().port,
          close: () => {
            clearInterval(timer);
            for (const run of runs.values()) run.child?.kill();
            wss.clients.forEach((ws) => ws.terminate());
            server.close();
          },
        })
      );
    });
  }

  return { start, handle, listAgents, chatModel };
}

module.exports = { createAdapter, isAllowedOrigin, parseDescription, splitDescription, redact };

if (require.main === module) {
  loadDotenv(path.join(process.cwd(), ".env.local"));
  loadDotenv(path.join(process.cwd(), ".env"));
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const homes = (process.env.HERMES_HOMES || [path.join(local, "hermes"), path.join(local, "hermes-kurator")].join(";"))
    .split(";")
    .map((home) => home.trim())
    .filter((home) => home && fs.existsSync(home));
  const adapter = createAdapter({
    homes,
    claude: process.env.OFFICE_BRAIN === "hermes" ? null : askClaude,
    taskModel: process.env.OFFICE_CLAUDE_TASK_MODEL || undefined,
    meetingModel: process.env.OFFICE_CLAUDE_MEETING_MODEL || undefined,
    port: Number(process.env.HERMES_ADAPTER_PORT || 18789),
    toolsets: process.env.OFFICE_CHAT_TOOLS || "todo",
    timeoutMs: Number(process.env.OFFICE_CHAT_TIMEOUT || 180) * 1000,
    taskToolsets: process.env.OFFICE_TASK_TOOLS || "web,todo",
    taskTimeoutMs: Number(process.env.OFFICE_TASK_TIMEOUT || 600) * 1000,
    resultsDir: path.resolve(process.env.OFFICE_RESULTS_DIR || "Результаты заданий"),
    stateDir: process.env.OPENCLAW_STATE_DIR || path.join(process.cwd(), ".state"),
  });
  adapter.start().then(
    ({ port }) => {
      console.log(`[мост] работает: ws://localhost:${port}`);
      for (const agent of adapter.listAgents()) {
        console.log(`[мост]   ${agent.name} (${agent.id}) — шлюз ${agent.alive ? "работает" : "выключен"}, в офисе думает ${adapter.chatModel(agent)}, в Гермесе ${agent.model}`);
      }
    },
    (error) => {
      console.error(`[мост] не запустился: ${error.message}`);
      process.exit(1);
    }
  );
}
