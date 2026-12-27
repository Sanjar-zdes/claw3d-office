"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { GatewayClient } from "@/lib/gateway/GatewayClient";

/** Задание агенту или его ответ на собрании. Хранит и выполняет их мост (server/hermes-profiles-adapter.js). */
export type OfficeTask = {
  id: string;
  batchId: string;
  kind: "task" | "meeting";
  agentId: string;
  agentName: string;
  text: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  demo: boolean;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  result?: string;
  /** Кто думал за агента: «Claude Sonnet 5.6», «Gemini»… */
  by?: string;
  /** Почему ответил запасной. Пусто, если ответил Claude. */
  byNote?: string;
  error?: string;
  file?: string;
  fileError?: string;
};

export const isTaskOpen = (task: OfficeTask) => task.status === "queued" || task.status === "running";

export type OfficeTasksController = {
  /** Мост умеет выполнять задания. В лобби и у чужих подключений — нет. */
  supported: boolean;
  tasks: OfficeTask[];
  resultsDir: string;
  error: string | null;
  create: (params: { agentIds: string[]; text: string; kind?: OfficeTask["kind"]; batchId?: string }) => Promise<boolean>;
  cancel: (match: { id?: string; batchId?: string }) => Promise<void>;
  clearFinished: () => Promise<void>;
};

const POLL_BUSY_MS = 1500;
const POLL_IDLE_MS = 8000;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Мост не ответил.");

export const useOfficeTasks = (params: {
  client: GatewayClient;
  connected: boolean;
}): OfficeTasksController => {
  const { client, connected } = params;
  const [supported, setSupported] = useState(false);
  const [tasks, setTasks] = useState<OfficeTask[]>([]);
  const [resultsDir, setResultsDir] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const payload = await client.call<{ tasks: OfficeTask[]; resultsDir: string }>("office.tasks.list", {});
      setTasks(payload.tasks);
      setResultsDir(payload.resultsDir);
      setSupported(true);
    } catch {
      // Другое подключение (лобби, OpenClaw) заданий не знает — панель просто скрывает эту часть.
      setSupported(false);
      setTasks([]);
    }
  }, [client]);

  const busy = tasks.some(isTaskOpen);
  useEffect(() => {
    if (!connected) return;
    const first = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(), busy ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [busy, connected, refresh]);

  const run = useCallback(
    async (method: string, body: Record<string, unknown>) => {
      try {
        await client.call(method, body);
        setError(null);
        await refresh();
        return true;
      } catch (cause) {
        setError(messageOf(cause));
        return false;
      }
    },
    [client, refresh],
  );

  return useMemo(
    () => ({
      supported: supported && connected,
      tasks,
      resultsDir,
      error,
      create: (body) => run("office.tasks.create", body),
      cancel: async (match) => {
        await run("office.tasks.cancel", match);
      },
      clearFinished: async () => {
        await run("office.tasks.clear", {});
      },
    }),
    [connected, error, resultsDir, run, supported, tasks],
  );
};
