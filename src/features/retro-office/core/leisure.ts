import { getItemBaseSize } from "@/features/retro-office/core/geometry";
import type {
  FurnitureItem,
  LeisureActivity,
  LeisureSpot,
  RenderAgent,
} from "@/features/retro-office/core/types";

/**
 * Чем заняты свободные агенты. Места берутся из мебели: подвинул диван в редакторе — агенты сядут там же.
 * У своей мебели «перёд» смотрит на +Z, поэтому facing предмета и поворот агента совпадают.
 */
const SEATED_ITEMS: Record<string, { activity: LeisureActivity; offsets: number[]; height: number }> = {
  lounge_sofa: { activity: "tv", offsets: [-46, 0, 46], height: 0.02 },
  game_pouf: { activity: "console", offsets: [0], height: -0.1 },
  reading_chair: { activity: "book", offsets: [0], height: 0.02 },
  phone_chair: { activity: "phone", offsets: [0], height: 0.02 },
};
/** Насколько перед местом агент останавливается, прежде чем сесть. */
const APPROACH_DISTANCE = 36;

/** Сколько секунд длится занятие: от и до. */
const DURATION_SEC: Record<LeisureActivity, [number, number]> = {
  tv: [60, 130],
  console: [60, 120],
  book: [60, 120],
  phone: [40, 90],
  coffee: [15, 30],
};

export const getLeisureSpots = (items: FurnitureItem[]): LeisureSpot[] => {
  const spots: LeisureSpot[] = [];
  for (const item of items) {
    const { width, height } = getItemBaseSize(item);
    const centerX = item.x + width / 2;
    const centerY = item.y + height / 2;
    const seat = SEATED_ITEMS[item.type];
    if (seat) {
      const facing = ((item.facing ?? 0) * Math.PI) / 180;
      seat.offsets.forEach((offset, index) => {
        const x = centerX + Math.cos(facing) * offset;
        const y = centerY - Math.sin(facing) * offset;
        spots.push({
          key: `${item._uid}:${index}`,
          activity: seat.activity,
          x,
          y,
          facing,
          seated: true,
          height: seat.height,
          approachX: x + Math.sin(facing) * APPROACH_DISTANCE,
          approachY: y + Math.cos(facing) * APPROACH_DISTANCE,
        });
      });
    } else if (item.type === "coffee_machine") {
      const x = centerX;
      const y = centerY + 40;
      spots.push({
        key: `${item._uid}:0`, activity: "coffee", x, y, facing: Math.PI, seated: false, height: 0, approachX: x, approachY: y,
      });
    }
  }
  return spots;
};

/** Свободное место для отдыха. Прошлое занятие не повторяем, если есть выбор. */
export const pickLeisureSpot = (
  spots: LeisureSpot[],
  takenKeys: Set<string>,
  previous: LeisureActivity | undefined,
  random: () => number = Math.random,
): LeisureSpot | null => {
  const free = spots.filter((spot) => !takenKeys.has(spot.key));
  const fresh = free.filter((spot) => spot.activity !== previous);
  const pool = fresh.length > 0 ? fresh : free;
  if (pool.length === 0) return null;
  // Сначала выбираем занятие, потом место: иначе из-за трёх мест на диване почти все смотрели бы ТВ.
  const activities = [...new Set(pool.map((spot) => spot.activity))];
  const activity = activities[Math.floor(random() * activities.length)];
  const options = pool.filter((spot) => spot.activity === activity);
  return options[Math.floor(random() * options.length)] ?? null;
};

export const leisureDurationMs = (activity: LeisureActivity, random: () => number = Math.random) => {
  const [from, to] = DURATION_SEC[activity];
  return Math.round((from + (to - from) * random()) * 1000);
};

const LEISURE_LABEL: Record<LeisureActivity, string> = {
  tv: "смотрит ТВ",
  console: "играет в PS5",
  book: "читает книгу",
  phone: "в телефоне",
  coffee: "пьёт кофе",
};

/** Короткая подпись «что делает» — одна и та же на табличке над агентом и в панели «Команда». */
export const describeAgentActivity = (
  agent: Pick<RenderAgent, "state" | "status" | "interactionTarget" | "leisure" | "pingPongUntil">,
): string => {
  if (agent.status === "error") return "ошибка";
  const walking = agent.state === "walking";
  switch (agent.interactionTarget) {
    case "meeting_room":
      return walking ? "идёт на собрание" : "на собрании";
    case "gym":
      return "в спортзале";
    case "qa_lab":
      return "в лаборатории";
    case "server_room":
      return "в серверной";
    case "sms_booth":
    case "phone_booth":
      return "звонит";
  }
  if (agent.status === "working") return walking ? "идёт к столу" : "работает";
  if (agent.pingPongUntil !== undefined) return "пинг-понг";
  if (agent.leisure) return agent.leisure.until ? LEISURE_LABEL[agent.leisure.spot.activity] : "идёт отдыхать";
  return "свободен";
};
