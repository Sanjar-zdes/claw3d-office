"use strict";

/**
 * Запускает офис одной командой: мост к Гермесу и сайт. Ctrl+C останавливает оба.
 * С ключом --open сам открывает браузер, когда офис готов.
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

const root = path.join(__dirname, "..");
process.loadEnvFile(path.join(root, ".env"));
const env = { ...process.env, NODE_ENV: "production", NODE_NO_WARNINGS: "1" };
const port = Number(env.PORT || 3000);
const parts = [];

const stop = (code) => {
  for (const part of parts) part.kill();
  process.exit(code);
};

const isOpen = (target) =>
  new Promise((resolve) => {
    const socket = net.connect(target, "127.0.0.1");
    socket.once("connect", () => socket.destroy(resolve(true)));
    socket.once("error", () => resolve(false));
  });

async function main() {
  for (const busy of [port, Number(env.HERMES_ADAPTER_PORT || 18789)]) {
    if (await isOpen(busy)) {
      console.error(`Порт ${busy} занят. Возможно, офис уже запущен: http://localhost:${port}`);
      process.exit(1);
    }
  }
  for (const file of ["hermes-profiles-adapter.js", "index.js"]) {
    const part = spawn(process.execPath, [path.join(root, "server", file)], { cwd: root, env, stdio: "inherit", windowsHide: true });
    part.on("exit", (code) => stop(code ?? 1));
    parts.push(part);
  }
  for (let i = 0; i < 240 && !(await isOpen(port)); i++) await new Promise((r) => setTimeout(r, 500));
  console.log(`\nОфис готов: http://localhost:${port}\nЧтобы выключить, закрой это окно.\n`);
  if (process.argv.includes("--open")) spawn("cmd", ["/c", "start", "", `http://localhost:${port}`], { windowsHide: true });
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
main();
