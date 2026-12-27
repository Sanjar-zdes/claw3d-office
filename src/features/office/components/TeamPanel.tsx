"use client";

import { Camera, Copy, Eye, MessageSquare, Send, Square, Users, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AgentAvatar } from "@/features/agents/components/AgentAvatar";
import { isTaskOpen, type OfficeTask, type OfficeTasksController } from "@/features/office/hooks/useOfficeTasks";
import type { OfficeStandupController } from "@/features/office/hooks/useOfficeStandupController";
import type { AgentAvatarProfile } from "@/lib/avatars/profile";

export type TeamPanelTab = "team" | "tasks" | "meeting";

export type TeamPanelAgent = {
  id: string;
  name: string;
  color: string;
  status: "working" | "idle" | "error";
  avatarProfile?: AgentAvatarProfile | null;
};

type TeamPanelProps = {
  agents: TeamPanelAgent[];
  /** Что агент делает прямо сейчас: «читает книгу», «работает»… */
  activityByAgentId: Record<string, string>;
  tasks: OfficeTasksController;
  standup: OfficeStandupController;
  tab: TeamPanelTab;
  onTabChange: (tab: TeamPanelTab) => void;
  onClose: () => void;
  onOpenChat: (agentId: string) => void;
  onShowAgent: (agentId: string) => void;
  onFollowAgent: (agentId: string) => void;
  followAgentId: string | null;
  onStartMeeting: (topic: string) => Promise<void>;
  onEndMeeting: () => Promise<void>;
};

const STATUS_LABEL: Record<OfficeTask["status"], string> = {
  queued: "в очереди",
  running: "работает",
  done: "готово",
  error: "не вышло",
  cancelled: "отменено",
};
const STATUS_CLASS: Record<OfficeTask["status"], string> = {
  queued: "bg-white/10 text-white/70",
  running: "bg-emerald-500/20 text-emerald-200",
  done: "bg-sky-500/20 text-sky-200",
  error: "bg-red-500/20 text-red-200",
  cancelled: "bg-white/10 text-white/50",
};
const TOPIC_IDEAS = ["Что улучшить на этой неделе?", "Идеи для нового контента", "Какие проблемы вы видите?"];

const DOT_CLASS = { working: "bg-emerald-400", idle: "bg-amber-400", error: "bg-red-400" };
const BUTTON =
  "rounded-lg border border-amber-900/40 px-2.5 py-1.5 text-[11px] font-semibold text-amber-100 transition-colors hover:border-amber-500/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40";
const PRIMARY =
  "flex items-center justify-center gap-2 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-[#1c1206] transition-colors hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40";
const FIELD =
  "w-full resize-none rounded-lg border border-amber-900/40 bg-black/35 px-3 py-2 text-[13px] leading-5 text-amber-50 placeholder:text-amber-100/35 focus:border-amber-500/60 focus:outline-none";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

const seconds = (from: number, to: number) => {
  const total = Math.max(0, Math.round((to - from) / 1000));
  return total < 60 ? `${total} с` : `${Math.floor(total / 60)} мин ${total % 60} с`;
};

/** Подпись «кто ответил». Запасной виден сразу: жёлтым и с причиной. */
function AnsweredBy({ task }: { task: OfficeTask }) {
  if (!task.by) return null;
  return (
    <p className={`mt-1.5 text-[10px] ${task.byNote ? "text-amber-300" : "text-amber-100/45"}`}>
      Ответил: {task.by}
      {task.byNote ? ` · ${task.byNote}` : ""}
    </p>
  );
}

function TaskCard({ task, now, onCancel }: { task: OfficeTask; now: number; onCancel: () => void }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const body = task.result ?? task.error;
  return (
    <article className="rounded-xl border border-amber-900/30 bg-black/25 p-3">
      <div className="flex items-center gap-2">
        <span className="text-xs font-bold text-amber-100">{task.agentName}</span>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_CLASS[task.status]}`}>
          {STATUS_LABEL[task.status]}
          {task.status === "running" && task.startedAt ? ` · ${seconds(task.startedAt, now)}` : ""}
        </span>
        {task.demo ? <span className="text-[10px] font-bold text-violet-300">ДЕМО</span> : null}
        <span className="ml-auto text-[10px] text-amber-100/40">
          {new Date(task.createdAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
        </span>
        {isTaskOpen(task) ? (
          <button type="button" title="Отменить задание" onClick={onCancel} className="text-amber-100/50 hover:text-red-300">
            <X size={14} />
          </button>
        ) : null}
      </div>
      <p className="mt-1.5 line-clamp-2 text-xs text-amber-100/70">{task.text}</p>
      {body ? (
        <>
          <p
            className={`mt-2 whitespace-pre-wrap break-words text-[13px] leading-5 ${task.error ? "text-red-200" : "text-amber-50"} ${open ? "max-h-72 overflow-y-auto" : "line-clamp-3"}`}
          >
            {body}
          </p>
          <AnsweredBy task={task} />
          <div className="mt-2 flex items-center gap-2">
            {body.length > 140 ? (
              <button type="button" onClick={() => setOpen((value) => !value)} className={BUTTON}>
                {open ? "Свернуть" : "Читать всё"}
              </button>
            ) : null}
            <button
              type="button"
              className={`${BUTTON} flex items-center gap-1.5`}
              onClick={() => {
                void navigator.clipboard.writeText(body).then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              <Copy size={11} /> {copied ? "Скопировано" : "Копировать"}
            </button>
          </div>
          {task.file || task.fileError ? (
            <p className={`mt-2 break-all text-[10px] ${task.fileError ? "text-red-200" : "text-amber-100/45"}`}>
              {task.fileError ?? `Файл: ${task.file}`}
            </p>
          ) : null}
        </>
      ) : null}
    </article>
  );
}

export function TeamPanel({
  agents,
  activityByAgentId,
  tasks,
  standup,
  tab,
  onTabChange,
  onClose,
  onOpenChat,
  onShowAgent,
  onFollowAgent,
  followAgentId,
  onStartMeeting,
  onEndMeeting,
}: TeamPanelProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [topic, setTopic] = useState("");
  const [sending, setSending] = useState(false);
  const [meetingError, setMeetingError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const running = tasks.tasks.some((task) => task.status === "running");
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const taskItems = useMemo(() => tasks.tasks.filter((task) => task.kind === "task"), [tasks.tasks]);
  const openCount = taskItems.filter(isTaskOpen).length;
  const meeting = standup.meeting;
  const meetingActive = meeting?.phase === "gathering" || meeting?.phase === "in_progress";
  const meetingTasks = useMemo(
    () => (meeting ? tasks.tasks.filter((task) => task.kind === "meeting" && task.batchId === meeting.id).reverse() : []),
    [meeting, tasks.tasks],
  );
  const answered = meetingTasks.filter((task) => !isTaskOpen(task)).length;
  const targets = selected.filter((id) => agents.some((agent) => agent.id === id));

  const toggle = (agentId: string) =>
    setSelected((current) => (current.includes(agentId) ? current.filter((id) => id !== agentId) : [...current, agentId]));

  const send = async () => {
    if (!text.trim() || targets.length === 0 || sending) return;
    setSending(true);
    const sent = await tasks.create({ agentIds: targets, text: text.trim() });
    setSending(false);
    if (!sent) return;
    setText("");
    setSelected([]);
    onTabChange("tasks");
  };

  const meetingAction = async (action: () => Promise<void>) => {
    setSending(true);
    setMeetingError(null);
    try {
      await action();
    } catch (error) {
      setMeetingError(error instanceof Error ? error.message : "Собрание не получилось.");
    } finally {
      setSending(false);
    }
  };

  return (
    <aside
      aria-label="Команда"
      className="pointer-events-auto fixed bottom-16 right-12 top-16 z-30 flex w-[min(372px,calc(100vw-4rem))] flex-col overflow-hidden rounded-2xl border border-amber-900/40 bg-[#120e08]/95 shadow-2xl backdrop-blur"
    >
      <header className="flex items-center gap-1 border-b border-amber-900/30 p-2">
        {(
          [
            ["team", "Команда"],
            ["tasks", openCount ? `Задания · ${openCount}` : "Задания"],
            ["meeting", "Собрание"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => onTabChange(key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === key ? "bg-amber-400/15 text-amber-100" : "text-amber-100/55 hover:text-amber-100"
            }`}
          >
            {label}
          </button>
        ))}
        <button type="button" onClick={onClose} aria-label="Закрыть панель" className="ml-auto p-1.5 text-amber-100/60 hover:text-white">
          <X size={16} />
        </button>
      </header>

      {tab === "team" ? (
        <>
          <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
            {agents.map((agent) => {
              const checked = selected.includes(agent.id);
              return (
                <li
                  key={agent.id}
                  className={`flex items-center gap-2 rounded-xl border px-2 py-1.5 transition-colors ${
                    checked ? "border-amber-400/60 bg-amber-400/10" : "border-amber-900/25 bg-black/20"
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={checked}
                    title={checked ? "Убрать из получателей" : "Выбрать для задания"}
                    onClick={() => toggle(agent.id)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-[#120e08]"
                      style={{ backgroundColor: agent.color }}
                    >
                      {agent.avatarProfile ? (
                        <AgentAvatar seed={agent.id} name={agent.name} avatarProfile={agent.avatarProfile} size={32} />
                      ) : (
                        initials(agent.name)
                      )}
                      <span className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-[#120e08] ${DOT_CLASS[agent.status]}`} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-amber-50">{agent.name}</span>
                      <span className="block truncate text-[11px] text-amber-100/60">{activityByAgentId[agent.id] ?? "свободен"}</span>
                    </span>
                  </button>
                  <button type="button" title="Показать в офисе" onClick={() => onShowAgent(agent.id)} className="p-1.5 text-amber-100/50 hover:text-white">
                    <Eye size={14} />
                  </button>
                  <button
                    type="button"
                    title={followAgentId === agent.id ? "Перестать следить" : "Следить камерой"}
                    onClick={() => onFollowAgent(agent.id)}
                    className={`p-1.5 hover:text-white ${followAgentId === agent.id ? "text-amber-300" : "text-amber-100/50"}`}
                  >
                    <Camera size={14} />
                  </button>
                  <button type="button" title="Открыть чат" onClick={() => onOpenChat(agent.id)} className="p-1.5 text-amber-100/50 hover:text-white">
                    <MessageSquare size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="space-y-2 border-t border-amber-900/30 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-amber-100/70">
                {targets.length === 0 ? "Выбери, кому дать задание" : `Кому: ${targets.length} из ${agents.length}`}
              </span>
              <button
                type="button"
                className={BUTTON}
                onClick={() => setSelected(targets.length === agents.length ? [] : agents.map((agent) => agent.id))}
              >
                {targets.length === agents.length ? "Снять всех" : "Выбрать всех"}
              </button>
            </div>
            <textarea
              rows={3}
              value={text}
              aria-label="Текст задания"
              placeholder="Например: найди 5 идей для роликов про CS2 и коротко опиши каждую"
              onChange={(event) => setText(event.target.value)}
              className={FIELD}
            />
            <button type="button" onClick={() => void send()} disabled={!text.trim() || targets.length === 0 || sending || !tasks.supported} className={`${PRIMARY} w-full`}>
              <Send size={13} /> Дать задание
            </button>
            {tasks.error ? <p className="text-xs text-red-300">{tasks.error}</p> : null}
            <p className="text-[11px] leading-4 text-amber-100/45">
              {tasks.supported
                ? "Агент ищет в интернете и пишет текст. К твоим файлам, Telegram и Instagram отсюда доступа нет."
                : "Задания работают на этаже Hermes, когда мост подключён."}
            </p>
          </div>
        </>
      ) : null}

      {tab === "tasks" ? (
        <>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
            {taskItems.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-amber-100/55">Заданий пока нет. Выбери агента на вкладке «Команда» и напиши, что сделать.</p>
            ) : (
              taskItems.map((task) => <TaskCard key={task.id} task={task} now={now} onCancel={() => void tasks.cancel({ id: task.id })} />)
            )}
          </div>
          {taskItems.length > openCount ? (
            <footer className="border-t border-amber-900/30 p-2 text-right">
              <button type="button" className={BUTTON} onClick={() => void tasks.clearFinished()}>
                Убрать законченные из списка
              </button>
            </footer>
          ) : null}
        </>
      ) : null}

      {tab === "meeting" ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {meetingActive && meeting ? (
            <>
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/30 p-3">
                <p className="text-[13px] font-semibold text-emerald-50">{meeting.topic ?? "Быстрая планёрка"}</p>
                <p className="mt-1 text-xs text-emerald-100/70">
                  {meeting.phase === "gathering"
                    ? `Пришли ${meeting.arrivedAgentIds.length} из ${meeting.participantOrder.length}${meeting.topic ? ` · готовы ответы ${answered} из ${meetingTasks.length || meeting.participantOrder.length}` : ""}`
                    : `Говорит: ${meeting.cards.find((card) => card.agentId === meeting.currentSpeakerAgentId)?.agentName ?? "—"}`}
                </p>
              </div>
              <button type="button" onClick={() => void meetingAction(onEndMeeting)} className={`${BUTTON} flex w-full items-center justify-center gap-2`}>
                <Square size={11} /> Закончить собрание
              </button>
            </>
          ) : (
            <>
              <label className="block text-xs text-amber-100/70" htmlFor="meeting-topic">
                Тема. Каждый агент выскажется со стороны своей роли.
              </label>
              <textarea
                id="meeting-topic"
                rows={3}
                value={topic}
                placeholder="О чём поговорим?"
                onChange={(event) => setTopic(event.target.value)}
                className={FIELD}
              />
              <div className="flex flex-wrap gap-1.5">
                {TOPIC_IDEAS.map((idea) => (
                  <button key={idea} type="button" className={BUTTON} onClick={() => setTopic(idea)}>
                    {idea}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => void meetingAction(() => onStartMeeting(topic.trim()))} disabled={sending || agents.length === 0} className={`${PRIMARY} w-full`}>
                <Users size={13} /> Собрать всех в переговорной
              </button>
              {tasks.error ? <p className="text-xs text-red-300">{tasks.error}</p> : null}
              <p className="text-[11px] leading-4 text-amber-100/45">Без темы — быстрая планёрка: каждый показывает своё последнее сообщение, вопросы агентам не уходят.</p>
            </>
          )}
          {meetingError ? <p className="text-xs text-red-300">{meetingError}</p> : null}
          {meetingTasks.some((task) => !isTaskOpen(task)) ? (
            <ul className="space-y-2">
              {meetingTasks
                .filter((task) => !isTaskOpen(task))
                .map((task) => (
                  <li key={task.id} className="rounded-xl border border-amber-900/30 bg-black/25 p-2.5">
                    <p className="text-xs font-bold text-amber-100">{task.agentName}</p>
                    <p className={`mt-1 whitespace-pre-wrap text-[13px] leading-5 ${task.error ? "text-red-200" : "text-amber-50"}`}>
                      {task.result ?? task.error ?? "Собрание закончили раньше ответа."}
                    </p>
                    <AnsweredBy task={task} />
                  </li>
                ))}
              {meetingTasks[0]?.file ? <li className="break-all text-[10px] text-amber-100/45">Протокол: {meetingTasks[0].file}</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
