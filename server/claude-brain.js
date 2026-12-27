"use strict";

/**
 * Ответ агента через Claude Code, по подписке владельца (без ключей API).
 *
 * Запускается «claude -p» в пустой временной папке. Безопасность:
 *   - инструменты: никаких, для заданий — только поиск в интернете. Файлов, терминала, Telegram нет;
 *   - настройки, хуки, навыки и MCP владельца не подключаются (--safe-mode, --strict-mcp-config);
 *   - разговор не пишется в историю Claude Code: память офиса ведёт сам мост;
 *   - ключи API из окружения не передаются, поэтому платный счёт не включится;
 *   - вопрос идёт через stdin, роль — через файл: в командную строку текст владельца не попадает.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const WEB_TOOLS = "WebSearch,WebFetch";

function findClaude() {
  const bin = process.platform === "win32" ? "claude.exe" : "claude";
  const candidates = [
    process.env.OFFICE_CLAUDE_PATH,
    process.env.APPDATA && path.join(process.env.APPDATA, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", bin),
    path.join(os.homedir(), ".local", "bin", bin),
  ];
  return candidates.find((file) => file && fs.existsSync(file)) ?? null;
}

/** Без переменных Claude: ни ключей API, ни настроек сессии, из которой запустили офис. */
const cleanEnv = (env) =>
  Object.fromEntries(Object.entries(env).filter(([key]) => key === "CLAUDE_CONFIG_DIR" || !/^(CLAUDE|ANTHROPIC)/i.test(key)));

const claudeArgs = ({ model, web }) => [
  "-p", "--output-format", "json", "--model", model,
  "--safe-mode", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
  "--system-prompt-file", "role.md",
  "--tools", web ? WEB_TOOLS : "",
  ...(web ? ["--allowedTools", WEB_TOOLS] : []),
];

function explainClaudeFailure(reason) {
  if (/limit|429|out of extra usage/i.test(reason)) return "у Claude кончился лимит подписки";
  if (/log ?in|auth|401|403|credential/i.test(reason)) return "в Claude Code нет входа";
  if (/overloaded|529|5\d\d/i.test(reason)) return "сервер Claude перегружен";
  return `Claude не ответил (${reason.slice(0, 160)})`;
}

/** Разбирает ответ «claude -p --output-format json». Ошибка — исключение с понятной причиной. */
function parseClaudeResult(out, err, code) {
  let data = null;
  try {
    data = JSON.parse(out);
  } catch {}
  const text = typeof data?.result === "string" ? data.result.trim() : "";
  if (!data || data.is_error || !text) {
    throw new Error(explainClaudeFailure(text || err.trim().split(/\r?\n/).at(-1) || `код выхода ${code}`));
  }
  const usage = data.usage ?? {};
  return {
    text,
    usage: {
      input: usage.input_tokens ?? 0,
      output: usage.output_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      cacheWrite: usage.cache_creation_input_tokens ?? 0,
    },
  };
}

/** Один вопрос Claude. Возвращает { child, done }, как и askHermes. */
function askClaude({ role, message, model, web, timeoutMs }) {
  const exe = findClaude();
  if (!exe) return { child: null, done: Promise.reject(new Error("Claude Code не найден на этом компьютере")) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claw3d-claude-"));
  fs.writeFileSync(path.join(dir, "role.md"), role);
  const child = spawn(exe, claudeArgs({ model, web }), {
    cwd: dir, env: cleanEnv(process.env), windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  const done = new Promise((resolve, reject) => {
    let out = "";
    let err = "";
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      child.kill();
    }, timeoutMs);
    const finish = (run) => {
      clearTimeout(timer);
      fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
      try {
        resolve(run());
      } catch (error) {
        reject(error);
      }
    };
    child.stdout.setEncoding("utf8").on("data", (chunk) => (out += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (err = (err + chunk).slice(-4000)));
    // Процесс мог закрыться раньше, чем прочитал вопрос: причину увидим в «close».
    child.stdin.on("error", () => {});
    child.on("error", (error) => finish(() => { throw error; }));
    child.on("close", (code) =>
      finish(() => {
        if (late) throw new Error(`Claude не ответил за ${Math.round(timeoutMs / 1000)} с`);
        return parseClaudeResult(out, err, code);
      })
    );
    child.stdin.end(message);
  });
  return { child, done };
}

module.exports = { askClaude, claudeArgs, cleanEnv, parseClaudeResult };
