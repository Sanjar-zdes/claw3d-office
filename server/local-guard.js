"use strict";

/**
 * Защита локального офиса. Без STUDIO_ACCESS_TOKEN любая открытая в браузере страница могла бы
 * подключиться к localhost:3000 и писать агентам. Пускаем только сам офис.
 */
const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

const parse = (value) => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

function isLocalRequest(req) {
  const host = parse(`http://${req.headers?.host ?? ""}`);
  if (!host || !LOCAL_NAMES.has(host.hostname)) return false;
  const origin = req.headers?.origin;
  if (!origin) return true;
  return parse(origin)?.host === host.host;
}

module.exports = { isLocalRequest };
