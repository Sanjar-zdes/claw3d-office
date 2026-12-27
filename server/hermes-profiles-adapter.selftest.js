"use strict";

/** Проверка моста на выдуманных агентах: node --test server/hermes-profiles-adapter.selftest.js */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { WebSocket } = require("ws");
const { createAdapter, parseDescription, splitDescription, redact } = require("./hermes-profiles-adapter.js");
const { claudeArgs, cleanEnv, parseClaudeResult } = require("./claude-brain.js");
const { isLocalRequest } = require("./local-guard.js");

let root;
let home;
let adapter;
let server;
let asked;
let answer;

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "claw3d-test-"));
  home = path.join(root, "hermes");
  const dir = path.join(home, "profiles", "kurator");
  fs.mkdirSync(path.join(dir, "cron"), { recursive: true });
  fs.writeFileSync(path.join(dir, "config.yaml"), "model:\n  provider: gemini\n  default: test-model\n");
  fs.writeFileSync(path.join(dir, "profile.yaml"), "description: 'Куратор: следит за\n  группой.'\ndescription_auto: false\n");
  fs.writeFileSync(path.join(dir, "SOUL.md"), "Ты — Куратор");
  fs.writeFileSync(
    path.join(dir, "cron", "jobs.json"),
    JSON.stringify({ jobs: [{ id: "a", name: "утро", enabled: true, prompt: "сводка", schedule: { kind: "cron", expr: "0 8 * * *" } }] })
  );
  const db = new DatabaseSync(path.join(dir, "state.db"));
  db.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_name TEXT, timestamp REAL)");
  db.prepare("INSERT INTO messages (session_id, role, content, timestamp) VALUES ('s1','user',?,1700000000)").run(
    "[3D-офис Claw3D] Пишет владелец.\n\nпривет"
  );
  db.close();
  answer = async () => ({ text: "Я Куратор", sessionId: "s1" });
  adapter = createAdapter({
    homes: [home], port: 0, stateDir: path.join(root, "state"), demoDelayMs: 5,
    ask: (params) => {
      asked = params;
      return { child: { kill() {} }, done: answer() };
    },
  });
  server = await adapter.start();
});

after(() => {
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const call = async (method, params = {}) => adapter.handle(method, params, "1");

function connect(origin) {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`, origin ? { origin } : {});
  const frames = [];
  ws.on("message", (raw) => frames.push(JSON.parse(raw)));
  const waitFor = async (match) => {
    for (let i = 0; i < 100; i++) {
      const found = frames.find(match);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("не дождался сообщения");
  };
  return { ws, waitFor };
}

test("имя и роль берутся из profile.yaml, даже если строка перенесена", () => {
  assert.equal(parseDescription("description: 'Куратор: следит за\n  группой.'\nx: 1"), "Куратор: следит за группой.");
  assert.deepEqual(splitDescription("Куратор: следит", "id"), { name: "Куратор", role: "следит" });
  assert.deepEqual(splitDescription("", "id"), { name: "id", role: "" });
});

test("агент виден в офисе, выключенный шлюз подписан", async () => {
  const { payload } = await call("agents.list");
  assert.equal(payload.agents.length, 1);
  assert.equal(payload.agents[0].name, "Куратор");
  assert.match(payload.agents[0].role, /^Шлюз выключен/);
});

test("история, файлы и расписание читаются из профиля", async () => {
  const history = await call("chat.history", { sessionKey: "agent:kurator:main" });
  assert.equal(history.payload.messages[0].content, "привет");
  const soul = await call("agents.files.get", { agentId: "kurator", name: "SOUL.md" });
  assert.equal(soul.payload.file.content, "Ты — Куратор");
  const cron = await call("cron.list");
  assert.deepEqual(cron.payload.jobs[0].schedule, { kind: "cron", expr: "0 8 * * *" });
});

test("менять агентов и расписание из офиса нельзя", async () => {
  for (const method of ["agents.create", "agents.delete", "agents.files.set", "cron.run", "cron.remove", "skills.install"]) {
    const result = await call(method, { agentId: "kurator", name: "SOUL.md", content: "взлом" });
    assert.equal(result.ok, false, method);
  }
  assert.equal(fs.readFileSync(path.join(home, "profiles", "kurator", "SOUL.md"), "utf8"), "Ты — Куратор");
});

test("чужой сайт не подключится к мосту", async () => {
  const { ws } = connect("https://evil.example");
  const error = await new Promise((resolve) => ws.on("error", resolve));
  assert.match(error.message, /401/);
});

test("чужой сайт и подмена имени не пройдут в офис", () => {
  const request = (host, origin) => isLocalRequest({ headers: { host, origin } });
  assert.equal(request("localhost:3000", "http://localhost:3000"), true);
  assert.equal(request("localhost:3000", undefined), true);
  assert.equal(request("localhost:3000", "https://evil.example"), false);
  assert.equal(request("evil.example:3000", "http://evil.example:3000"), false);
  assert.equal(request("localhost:3000", "null"), false);
});

test("чат: ответ доходит, инструменты отключены, второй вопрос подряд ждёт", async () => {
  let release;
  answer = () => new Promise((resolve) => (release = () => resolve({ text: "Я Куратор", sessionId: "s1" })));
  const { ws, waitFor } = connect();
  await waitFor((f) => f.event === "connect.challenge");
  ws.send(JSON.stringify({ type: "req", id: "c", method: "connect", params: {} }));
  await waitFor((f) => f.id === "c" && f.ok);
  const started = await call("chat.send", { sessionKey: "agent:kurator:main", message: "ты кто?", idempotencyKey: "r1" });
  assert.equal(started.payload.status, "started");
  await waitFor((f) => f.event === "agent" && f.payload.data.phase === "start");
  const second = await call("chat.send", { sessionKey: "agent:kurator:main", message: "ещё" });
  assert.equal(second.ok, false);
  assert.equal(asked.toolsets, "todo");
  assert.match(asked.message, /инструменты отключены[\s\S]*ты кто\?$/);
  release();
  const final = await waitFor((f) => f.event === "chat" && f.payload.state === "final");
  assert.equal(final.payload.message.content, "Я Куратор");
  await waitFor((f) => f.event === "agent" && f.payload.data.phase === "end");
  ws.close();
});

test("секреты не попадают в текст ошибки", () => {
  const token = `1234567890:${"A".repeat(35)}`;
  assert.equal(redact(`ошибка ${token}`), "ошибка ***");
  assert.equal(redact(`Bearer abc.def`), "Bearer ***");
});

const taskList = async () => (await call("office.tasks.list")).payload.tasks;
async function settled(batchId) {
  for (let i = 0; i < 100; i++) {
    const batch = (await taskList()).filter((task) => task.batchId === batchId);
    if (batch.length && batch.every((task) => ["done", "error", "cancelled"].includes(task.status))) return batch;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("задание не закончилось");
}

test("задание: только поиск в интернете, результат записан в файл", async () => {
  answer = async () => ({ text: "Три идеи для ролика", sessionId: "s1" });
  const created = await call("office.tasks.create", { agentIds: ["kurator"], text: "Придумай: ../../3 идеи?" });
  const [task] = await settled(created.payload.batchId);
  assert.equal(task.status, "done");
  assert.equal(asked.toolsets, "web,todo");
  assert.match(asked.message, /только поиск в интернете[\s\S]*Придумай: \.\.\/\.\.\/3 идеи\?$/);
  assert.equal(path.dirname(task.file), path.join(root, "state", "Результаты заданий"));
  assert.match(fs.readFileSync(task.file, "utf8"), /Три идеи для ролика/);
});

test("задания одному агенту идут по очереди, отменить можно оба", async () => {
  answer = () => new Promise(() => {});
  const first = await call("office.tasks.create", { agentIds: ["kurator"], text: "первое", batchId: "b1" });
  await call("office.tasks.create", { agentIds: ["kurator"], text: "второе", batchId: "b1" });
  assert.equal(first.ok, true);
  const batch = (await taskList()).filter((task) => task.batchId === "b1");
  assert.deepEqual(batch.map((task) => task.status), ["queued", "running"]);
  const chat = await call("chat.send", { sessionKey: "agent:kurator:main", message: "привет" });
  assert.match(chat.error.message, /занят/);
  const cancelled = await call("office.tasks.cancel", { batchId: "b1" });
  assert.equal(cancelled.payload.cancelled, 2);
});

test("пустое задание и чужой агент отклоняются", async () => {
  assert.equal((await call("office.tasks.create", { agentIds: ["kurator"], text: "  " })).ok, false);
  assert.equal((await call("office.tasks.create", { agentIds: ["kurator", "чужой"], text: "тест" })).ok, false);
  assert.equal((await call("office.tasks.create", { agentIds: [], text: "тест" })).ok, false);
});

/** Второй мост рядом: отдельная папка состояния, чтобы тесты не мешали друг другу. */
function makeAdapter(name, extra = {}) {
  const seen = [];
  const other = createAdapter({
    homes: [home], port: 0, stateDir: path.join(root, name), demoDelayMs: 5, ...extra.options,
    ask: (params) => {
      seen.push(params);
      return { child: { kill() {} }, done: extra.answer?.() ?? Promise.resolve({ text: "Я за!", sessionId: "s1" }) };
    },
  });
  const request = async (method, params = {}) => (await other.handle(method, params, "1")).payload;
  const finish = async (batchId) => {
    for (let i = 0; i < 100; i++) {
      const { tasks } = await request("office.tasks.list");
      const batch = tasks.filter((task) => task.batchId === batchId);
      if (batch.length && batch.every((task) => ["done", "error"].includes(task.status))) return batch;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("не закончилось");
  };
  return { request, finish, seen };
}

test("собрание: агент отвечает по теме без инструментов, ответы сложены в протокол", async () => {
  const { request, finish, seen } = makeAdapter("meeting");
  await request("office.tasks.create", { agentIds: ["kurator"], text: "Новый канал", kind: "meeting", batchId: "m1" });
  const [task] = await finish("m1");
  assert.equal(seen[0].toolsets, "todo");
  assert.match(seen[0].message, /Тема собрания: Новый канал$/);
  assert.match(path.basename(task.file), /Собрание — Новый канал\.md$/);
  assert.match(fs.readFileSync(task.file, "utf8"), /\*\*Куратор:\*\* Я за!/);
});

test("после перезапуска брошенное задание помечено, а не запущено заново", async () => {
  const file = path.join(root, "restart", "claw3d", "office-tasks.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([{ id: "x", batchId: "x", runId: "x", agentId: "kurator", status: "running", text: "старое" }]));
  const { request, seen } = makeAdapter("restart");
  const { tasks } = await request("office.tasks.list");
  assert.equal(tasks[0].status, "error");
  assert.equal(seen.length, 0);
});

test("на копии для показа живой агент не запускается, ответ помечен как ДЕМО", async () => {
  const mark = path.join(home, "snapshot.json");
  fs.writeFileSync(mark, JSON.stringify({ createdAt: "2026-12-24" }));
  try {
    const { request, finish, seen } = makeAdapter("copy");
    await request("office.tasks.create", { agentIds: ["kurator"], text: "сделай", batchId: "d1" });
    const [task] = await finish("d1");
    assert.match(task.result, /^ДЕМО/);
    assert.equal(task.file, undefined);
    assert.equal(seen.length, 0);
  } finally {
    fs.rmSync(mark);
  }
});

// ── Claude ──────────────────────────────────────────────────────────────────────

const claudeUsage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 100 };
/** Мост с подставным Claude: настоящую подписку тест не тратит. */
function withClaude(name, reply = async () => ({ text: "Ответ Claude", usage: claudeUsage }), extra = {}) {
  const asks = [];
  const claude = (params) => {
    asks.push(params);
    return { child: { kill() {} }, done: reply(asks.length) };
  };
  return { ...makeAdapter(name, { ...extra, options: { claude, ...extra.options } }), asks };
}
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("Claude: задание — Sonnet с поиском, собрание — Haiku без инструментов, Гермес не тронут", async () => {
  const { request, finish, seen, asks } = withClaude("claude-ok");
  await request("office.tasks.create", { agentIds: ["kurator"], text: "Три идеи", batchId: "t" });
  const [task] = await finish("t");
  await request("office.tasks.create", { agentIds: ["kurator"], text: "Планы", kind: "meeting", batchId: "m" });
  const [meeting] = await finish("m");
  assert.deepEqual(asks.map(({ model, web }) => [model, web]), [["claude-sonnet-5-6", true], ["claude-haiku-5-5", false]]);
  assert.match(asks[0].role, /^Ты — Куратор[\s\S]*только поиск в интернете/);
  assert.match(asks[1].message, /Владелец: Три идеи[\s\S]*Ты: Ответ Claude[\s\S]*Тема собрания: Планы$/);
  assert.equal(task.by, "Claude Sonnet 5.6");
  assert.equal(task.byNote, undefined);
  assert.equal(meeting.by, "Claude Haiku 5.5");
  assert.match(fs.readFileSync(task.file, "utf8"), /\*\*Ответил:\*\* Claude Sonnet 5\.6/);
  assert.equal(seen.length, 0);
  const usage = await request("sessions.usage");
  assert.equal(usage.sessions.filter((session) => session.modelProvider === "claude").length, 2);
});

test("Claude упёрся в лимит — отвечает запасной, и причина видна", async () => {
  const { request, finish, seen } = withClaude("claude-limit", async () => { throw new Error("у Claude кончился лимит подписки"); });
  await request("office.tasks.create", { agentIds: ["kurator"], text: "Три идеи", batchId: "t" });
  const [task] = await finish("t");
  assert.equal(task.status, "done");
  assert.equal(task.result, "Я за!");
  assert.equal(task.by, "Гермес (test-model)");
  assert.match(task.byNote, /кончился лимит подписки/);
  assert.equal(seen[0].toolsets, "web,todo");
  const { messages } = await request("chat.history", { sessionKey: "agent:kurator:main" });
  assert.match(messages.at(-1).content, /Ответил запасной: у Claude кончился лимит/);
});

test("не ответили ни Claude, ни запасной — видны обе причины", async () => {
  const { request, finish } = withClaude("claude-both", async () => { throw new Error("в Claude Code нет входа"); }, {
    answer: () => Promise.reject(new Error("Гермес не дал ответа")),
  });
  await request("office.tasks.create", { agentIds: ["kurator"], text: "Три идеи", batchId: "t" });
  const [task] = await finish("t");
  assert.equal(task.status, "error");
  assert.match(task.error, /нет входа[\s\S]*Гермес не дал ответа/);
});

test("отменённое задание не уходит запасному", async () => {
  let stop;
  const { request, seen, asks } = withClaude("claude-cancel", () => new Promise((_, reject) => (stop = reject)));
  await request("office.tasks.create", { agentIds: ["kurator"], text: "Три идеи", batchId: "t" });
  while (!asks.length) await nap(5);
  await request("office.tasks.cancel", { batchId: "t" });
  stop(new Error("процесс остановлен"));
  await nap(50);
  assert.equal((await request("office.tasks.list")).tasks[0].status, "cancelled");
  assert.equal(seen.length, 0);
});

test("чат: модель выбирается в списке и действует, чужую не поставить", async () => {
  const { request, seen, asks } = withClaude("claude-chat");
  const key = "agent:kurator:main";
  const { models } = await request("models.list");
  assert.deepEqual(models.map(({ name, provider }) => `${provider}: ${name}`), ["claude: Claude Sonnet 5.6", "claude: Claude Haiku 5.5", "hermes: Гермес (test-model)"]);
  const session = async () => (await request("sessions.list")).sessions[0];
  assert.deepEqual([(await session()).modelProvider, (await session()).model], ["claude", "claude-sonnet-5-6"]);
  const ask = async (runId) => {
    await request("chat.send", { sessionKey: key, message: "ты кто?", idempotencyKey: runId });
    await request("agent.wait", { runId });
  };
  await ask("r1");
  assert.deepEqual([asks.length, asks[0].web, seen.length], [1, false, 0]);
  await request("sessions.patch", { key, model: "hermes/test-model" });
  await ask("r2");
  assert.deepEqual([asks.length, seen.length], [1, 1]);
  await request("sessions.patch", { key, model: "claude/claude-opus-9" });
  assert.equal((await session()).model, "test-model");
  assert.equal((await request("chat.history", { sessionKey: key })).messages.length, 4);
  await request("sessions.reset", { key });
  assert.equal((await request("chat.history", { sessionKey: key })).messages.length, 0);
});

test("на копии для показа Claude не запускается", async () => {
  const mark = path.join(home, "snapshot.json");
  fs.writeFileSync(mark, JSON.stringify({ createdAt: "2026-12-25" }));
  try {
    const { request, finish, asks } = withClaude("claude-copy");
    await request("office.tasks.create", { agentIds: ["kurator"], text: "сделай", batchId: "d" });
    assert.match((await finish("d"))[0].result, /^ДЕМО/);
    assert.equal(asks.length, 0);
  } finally {
    fs.rmSync(mark);
  }
});

test("Claude запускается без файлов, терминала, хуков и ключей API", () => {
  const chat = claudeArgs({ model: "m", web: false });
  assert.equal(chat[chat.indexOf("--tools") + 1], "");
  assert.equal(chat.includes("--allowedTools"), false);
  const task = claudeArgs({ model: "m", web: true });
  assert.equal(task[task.indexOf("--tools") + 1], "WebSearch,WebFetch");
  for (const flag of ["--safe-mode", "--strict-mcp-config", "--no-session-persistence"]) assert.ok(task.includes(flag));
  assert.deepEqual(cleanEnv({ PATH: "p", ANTHROPIC_API_KEY: "k", CLAUDE_EFFORT: "xhigh", CLAUDE_CONFIG_DIR: "c" }), { PATH: "p", CLAUDE_CONFIG_DIR: "c" });
});

test("ответ Claude разбирается, ошибка объясняется по-русски", () => {
  const json = (data) => JSON.stringify({ type: "result", ...data });
  assert.equal(parseClaudeResult(json({ result: " Да ", usage: { input_tokens: 3 } }), "", 0).text, "Да");
  assert.throws(() => parseClaudeResult(json({ is_error: true, result: "You've hit your session limit · resets 9pm" }), "", 1), /лимит подписки/);
  assert.throws(() => parseClaudeResult(json({ is_error: true, result: "Not logged in · Please run /login" }), "", 1), /нет входа/);
  assert.throws(() => parseClaudeResult("", "сбой", 1), /Claude не ответил \(сбой\)/);
});
