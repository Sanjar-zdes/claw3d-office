"use strict";

/**
 * Собирает папку, которая запускается на чужом Windows-ноутбуке без установки.
 * Запуск (после npm run build): node scripts/build-portable.js <папка>
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { stripTypeScriptTypes } = require("node:module");
const { exportHome } = require("./export-snapshot.js");

const root = path.join(__dirname, "..");
const target = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Укажи папку: node scripts/build-portable.js <папка>");
if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error(`Папка не пустая: ${target}`);
process.loadEnvFile(path.join(root, ".env"));

const copy = (name, to = name) => fs.cpSync(path.join(root, name), path.join(target, to), { recursive: true });

// Только то, что нужно готовому сайту: сборочные инструменты и 3D-библиотеки уже внутри .next.
const packages = new Set();
const addPackage = (name) => {
  const file = path.join(root, "node_modules", name, "package.json");
  if (packages.has(name) || !fs.existsSync(file)) return;
  packages.add(name);
  for (const dependency of Object.keys(JSON.parse(fs.readFileSync(file, "utf8")).dependencies ?? {})) addPackage(dependency);
};
for (const name of ["next", "react", "react-dom", "ws"]) addPackage(name);

fs.mkdirSync(path.join(target, "node"), { recursive: true });
fs.copyFileSync(process.execPath, path.join(target, "node", "node.exe"));
for (const name of packages) copy(`node_modules/${name}`);
for (const name of [".next", "public", "server", "LICENSE", "package.json"]) copy(name);
for (const name of ["cache", "types", "diagnostics"]) fs.rmSync(path.join(target, ".next", name), { recursive: true, force: true });
for (const name of ["office.js", "export-snapshot.js", "build-portable.js"]) copy(`scripts/${name}`);
// Настройки сайта переводим из TypeScript в обычный модуль: компилятора на флешке нет, а __dirname в .mjs не существует.
const config = stripTypeScriptTypes(fs.readFileSync(path.join(root, "next.config.ts"), "utf8"));
fs.writeFileSync(path.join(target, "next.config.mjs"), config.replaceAll("__dirname", "import.meta.dirname"));
// Состояние офиса с ПК не переносим: в карточках планёрки лежат последние сообщения живых агентов.
fs.mkdirSync(path.join(target, ".state", "claw3d"), { recursive: true });

const homes = process.env.HERMES_HOMES.split(";");
for (const home of homes) exportHome(home, path.join(target, "agents", path.basename(home)));

fs.writeFileSync(
  path.join(target, ".env"),
  `# Копия офиса для показа. Ключей и токенов здесь нет, все пути — внутри этой папки.
CLAW3D_GATEWAY_URL=ws://localhost:18789
CLAW3D_GATEWAY_ADAPTER_TYPE=hermes
UPSTREAM_ALLOWLIST=localhost,127.0.0.1
HOST=127.0.0.1
PORT=3000
NEXT_TELEMETRY_DISABLED=1
OPENCLAW_STATE_DIR=.state
HERMES_HOMES=${homes.map((home) => `agents/${path.basename(home)}`).join(";")}
HERMES_ADAPTER_PORT=18789
`
);
fs.writeFileSync(
  path.join(target, "ЗАПУСТИТЬ ОФИС.cmd"),
  ["@echo off", "chcp 65001 >nul", 'cd /d "%~dp0"', '"%~dp0node\\node.exe" scripts\\office.js --open', "pause", ""].join("\r\n")
);
// Исходный код, чтобы работу можно было продолжить на ноутбуке. Список даёт git: .env, .state и результаты заданий он пропускает.
const sources = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8" });
for (const name of sources.split("\0").filter((file) => file && fs.existsSync(path.join(root, file)))) copy(name, path.join("Исходники", name));
// Инструкции для Claude на ноутбуке.
const portable = path.join(__dirname, "portable");
for (const name of fs.readdirSync(portable)) fs.copyFileSync(path.join(portable, name), path.join(target, name));
console.log(`Готово: ${target}\nПакетов: ${packages.size}`);
