"use strict";

/**
 * Делает копию агентов Гермеса для показа на другом компьютере.
 *
 * Копируем: имена, роли, инструкции (SOUL.md), расписание, доску задач, число сообщений и расход токенов.
 * НЕ копируем: ключи, токены ботов, .env, auth.json, память агентов и тексты переписок с людьми.
 * Тексты остаются только у разговоров, которые владелец вёл из самого офиса.
 *
 * Запуск: node scripts/export-snapshot.js <куда>
 */
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const OFFICE_PREFIX = "[3D-офис Claw3D]";
const SESSION_COLUMNS = [
  "id", "source", "model", "billing_provider", "started_at", "ended_at", "last_activity_at", "tool_call_count",
  "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "estimated_cost_usd", "actual_cost_usd",
];

/** Прячет ключи, почту, телефоны и номера аккаунтов. */
const hide = (value) =>
  String(value ?? "")
    .replace(/\b\d{8,12}:[A-Za-z0-9_-]{20,}/g, "[токен скрыт]")
    .replace(/\b(AIza|EAA|ghp_|sk[-_])[A-Za-z0-9_-]{10,}/g, "[ключ скрыт]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[почта скрыта]")
    .replace(/\+\d[\d\s()-]{8,}\d/g, "[телефон скрыт]")
    .replace(/-?\b\d{8,}\b/g, "[номер скрыт]");

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function exportState(from, to) {
  const source = new DatabaseSync(from, { readOnly: true });
  const target = new DatabaseSync(to);
  try {
    source.exec("PRAGMA busy_timeout = 3000");
    target.exec(`CREATE TABLE sessions (${SESSION_COLUMNS.join(", ")}, title);
      CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id, role, content, tool_name, timestamp);
      CREATE INDEX messages_by_session ON messages (session_id, role);
      BEGIN`);
    const office = new Set(
      source
        .prepare("SELECT DISTINCT session_id FROM messages WHERE role = 'user' AND substr(content, 1, ?) = ?")
        .all(OFFICE_PREFIX.length, OFFICE_PREFIX)
        .map((row) => row.session_id)
    );
    const addSession = target.prepare(`INSERT INTO sessions VALUES (${SESSION_COLUMNS.map(() => "?").join(",")}, NULL)`);
    for (const row of source.prepare(`SELECT ${SESSION_COLUMNS.join(", ")} FROM sessions`).iterate()) {
      addSession.run(...SESSION_COLUMNS.map((column) => row[column]));
    }
    const addMessage = target.prepare("INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)");
    const messages = source.prepare("SELECT id, session_id, role, content, tool_name, timestamp FROM messages");
    let count = 0;
    for (const row of messages.iterate()) {
      const visible = office.has(row.session_id) && (row.role === "user" || row.role === "assistant");
      addMessage.run(row.id, row.session_id, row.role, visible ? hide(row.content) : null, row.tool_name, row.timestamp);
      count++;
    }
    target.exec("COMMIT");
    return { count, office: office.size };
  } finally {
    source.close();
    target.close();
  }
}

function exportKanban(from, to) {
  const source = new DatabaseSync(from, { readOnly: true });
  const target = new DatabaseSync(to);
  const columns = ["id", "title", "body", "assignee", "status", "created_at", "started_at", "completed_at", "last_heartbeat_at", "result", "last_failure_error"];
  const texts = new Set(["title", "body", "result", "last_failure_error"]);
  try {
    target.exec(`CREATE TABLE tasks (${columns.join(", ")})`);
    const add = target.prepare(`INSERT INTO tasks VALUES (${columns.map(() => "?").join(",")})`);
    for (const row of source.prepare(`SELECT ${columns.join(", ")} FROM tasks`).iterate()) {
      add.run(...columns.map((c) => (texts.has(c) && row[c] !== null ? hide(row[c]) : row[c])));
    }
  } finally {
    source.close();
    target.close();
  }
}

function exportHome(home, target) {
  write(path.join(target, "snapshot.json"), JSON.stringify({ createdAt: new Date().toISOString() }));
  if (fs.existsSync(path.join(home, "kanban.db"))) exportKanban(path.join(home, "kanban.db"), path.join(target, "kanban.db"));
  for (const entry of fs.readdirSync(path.join(home, "profiles"), { withFileTypes: true })) {
    const from = path.join(home, "profiles", entry.name);
    const config = entry.isDirectory() ? read(path.join(from, "config.yaml")) : null;
    if (config === null) continue;
    const to = path.join(target, "profiles", entry.name);
    // Из настроек берём только имя модели: в остальном файле могут быть ключи.
    const model = config.match(/^model:\s*\r?\n(?:[ \t]+.*\r?\n)*?[ \t]+default:[ \t]*["']?([^"'\r\n#]+)/m)?.[1].trim() ?? "hermes";
    write(path.join(to, "config.yaml"), `model:\n  default: ${model}\n`);
    for (const name of ["profile.yaml", "SOUL.md"]) {
      const text = read(path.join(from, name));
      if (text !== null) write(path.join(to, name), hide(text));
    }
    const cron = JSON.parse(read(path.join(from, "cron", "jobs.json")) ?? "[]");
    const jobs = (Array.isArray(cron) ? cron : (cron.jobs ?? [])).map((job) => ({
      id: job.id, name: job.name, prompt: hide(job.prompt), schedule: job.schedule, enabled: job.enabled, created_at: job.created_at,
      next_run_at: job.next_run_at, last_run_at: job.last_run_at, last_status: job.last_status,
    }));
    write(path.join(to, "cron", "jobs.json"), JSON.stringify({ jobs }, null, 2));
    const skills = path.join(from, "skills");
    for (const file of fs.existsSync(skills) ? fs.readdirSync(skills, { recursive: true }) : []) {
      if (path.basename(file) !== "SKILL.md" || file.split(path.sep).some((part) => part.startsWith("."))) continue;
      const head = read(path.join(skills, file)).split(/^---\s*$/m)[1] ?? "";
      write(path.join(to, "skills", file), `---${hide(head)}---\n`);
    }
    const state = path.join(from, "state.db");
    const result = fs.existsSync(state) ? exportState(state, path.join(to, "state.db")) : { count: 0, office: 0 };
    console.log(`${entry.name}: сообщений ${result.count} (без текста), разговоров из офиса ${result.office}`);
  }
}

module.exports = { exportHome, hide };

if (require.main === module) {
  const target = process.argv[2];
  if (!target) throw new Error("Укажи папку: node scripts/export-snapshot.js <куда>");
  process.loadEnvFile(path.join(__dirname, "..", ".env"));
  for (const home of process.env.HERMES_HOMES.split(";")) exportHome(home, path.join(target, path.basename(home)));
}
