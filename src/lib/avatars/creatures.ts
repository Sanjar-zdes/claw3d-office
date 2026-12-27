/**
 * Бубрики — свои персонажи офиса: круглые зверьки, у каждого агента свой цвет, ушки и вещь.
 * Здесь только описание и портрет для чата; объёмная модель — в features/retro-office/objects/creature.tsx.
 */
export type CreatureEars = "horns" | "tufts" | "antennae" | "cat" | "crest" | "sprout" | "rabbit" | "bear";
export type CreatureExtra = "bowtie" | "scarf" | "spots" | "beret" | "tail" | "badge" | "headphones" | "flower";

export type CreatureLook = {
  id: string;
  label: string;
  body: string;
  belly: string;
  accent: string;
  ears: CreatureEars;
  extra: CreatureExtra;
  /** Толщина и рост относительно обычного бубрика. */
  size: [number, number];
};

export const HUMAN_CREATURE_ID = "human";

export const CREATURE_LOOKS: CreatureLook[] = [
  { id: "horns", label: "Рожки", body: "#8b5cf6", belly: "#ddd6fe", accent: "#ef4444", ears: "horns", extra: "bowtie", size: [1.06, 1.1] },
  { id: "owl", label: "Совёнок", body: "#0f9f94", belly: "#ccfbf1", accent: "#f97316", ears: "tufts", extra: "scarf", size: [1.1, 0.98] },
  { id: "bug", label: "Жучок", body: "#e4572e", belly: "#ffe4d3", accent: "#4a1d12", ears: "antennae", extra: "spots", size: [1, 0.9] },
  { id: "cat", label: "Котик", body: "#ec6aa8", belly: "#fde7f2", accent: "#312e81", ears: "cat", extra: "beret", size: [0.94, 1.02] },
  { id: "dragon", label: "Дракончик", body: "#3b82f6", belly: "#dbeafe", accent: "#1e3a8a", ears: "crest", extra: "tail", size: [1, 1.06] },
  { id: "sprout", label: "Росток", body: "#4fae5b", belly: "#e3f8df", accent: "#15803d", ears: "sprout", extra: "badge", size: [1.04, 0.92] },
  { id: "rabbit", label: "Зайка", body: "#cdd5e0", belly: "#ffffff", accent: "#1f2937", ears: "rabbit", extra: "headphones", size: [0.94, 0.96] },
  { id: "bear", label: "Мишка", body: "#9a5f3a", belly: "#f3dcc4", accent: "#fb7185", ears: "bear", extra: "flower", size: [1.1, 1] },
];

/** Восемь агентов владельца: у каждого свой бубрик, без повторов. */
const CREATURE_BY_AGENT: Record<string, string> = {
  orchestrator: "horns",
  kurator: "owl",
  debugger: "bug",
  designer: "cat",
  frontend: "dragon",
  tester: "sprout",
  editor: "rabbit",
  "marketing-instagram": "bear",
};

/** Новый агент получает бубрика по своему имени. Уборщики остаются людьми. */
export const creatureIdForSeed = (seed: string, hash: number): string => {
  if (seed.startsWith("janitor:")) return HUMAN_CREATURE_ID;
  return CREATURE_BY_AGENT[seed] ?? CREATURE_LOOKS[(hash >>> 22) % CREATURE_LOOKS.length].id;
};

export const isCreatureId = (value: unknown): value is string =>
  value === HUMAN_CREATURE_ID || CREATURE_LOOKS.some((look) => look.id === value);

/** null — рисуем обычного человечка. */
export const findCreatureLook = (id: string | undefined): CreatureLook | null =>
  CREATURE_LOOKS.find((look) => look.id === id) ?? null;

const EARS_SVG: Record<CreatureEars, (look: CreatureLook) => string> = {
  horns: () => `<path d="M24 27Q14 20 17 9Q25 14 32 21ZM56 27Q66 20 63 9Q55 14 48 21Z" fill="#fef3c7"/>`,
  tufts: ({ body }) => `<path d="M20 32L15 10L34 21ZM60 32L65 10L46 21Z" fill="${body}"/>`,
  antennae: ({ accent }) =>
    `<path d="M33 22Q31 12 24 9M47 22Q49 12 56 9" stroke="${accent}" stroke-width="2.5" fill="none"/><circle cx="24" cy="9" r="4" fill="${accent}"/><circle cx="56" cy="9" r="4" fill="${accent}"/>`,
  cat: ({ body, belly }) =>
    `<path d="M20 33L18 11L36 21ZM60 33L62 11L44 21Z" fill="${body}"/><path d="M23 26L22 17L30 22ZM57 26L58 17L50 22Z" fill="${belly}"/>`,
  crest: ({ accent }) => `<path d="M26 24L28 11L35 19L40 6L45 19L52 11L54 24Z" fill="${accent}"/>`,
  sprout: ({ accent }) =>
    `<path d="M40 22V11" stroke="${accent}" stroke-width="2.5"/><ellipse cx="33" cy="10" rx="8" ry="4" transform="rotate(20 33 10)" fill="${accent}"/><ellipse cx="47" cy="10" rx="8" ry="4" transform="rotate(-20 47 10)" fill="${accent}"/>`,
  rabbit: ({ body }) =>
    `<ellipse cx="30" cy="15" rx="5.5" ry="14" transform="rotate(-8 30 15)" fill="${body}"/><ellipse cx="50" cy="15" rx="5.5" ry="14" transform="rotate(8 50 15)" fill="${body}"/><ellipse cx="30" cy="15" rx="2.5" ry="9" transform="rotate(-8 30 15)" fill="#fda4af"/><ellipse cx="50" cy="15" rx="2.5" ry="9" transform="rotate(8 50 15)" fill="#fda4af"/>`,
  bear: ({ body, belly }) =>
    `<circle cx="22" cy="25" r="8" fill="${body}"/><circle cx="58" cy="25" r="8" fill="${body}"/><circle cx="22" cy="25" r="4" fill="${belly}"/><circle cx="58" cy="25" r="4" fill="${belly}"/>`,
};

const EXTRA_SVG: Record<CreatureExtra, (look: CreatureLook) => string> = {
  bowtie: ({ accent }) => `<path d="M40 57L31 52V62ZM40 57L49 52V62Z" fill="${accent}"/><circle cx="40" cy="57" r="2.5" fill="${accent}"/>`,
  scarf: ({ accent }) => `<path d="M17 54Q40 65 63 54L62 60Q40 71 18 60Z" fill="${accent}"/>`,
  spots: ({ accent }) => `<g fill="${accent}"><circle cx="20" cy="48" r="3.5"/><circle cx="60" cy="48" r="3.5"/><circle cx="40" cy="25" r="3"/></g>`,
  beret: ({ accent }) => `<ellipse cx="44" cy="20" rx="15" ry="6" transform="rotate(8 44 20)" fill="${accent}"/><circle cx="45" cy="13" r="2" fill="${accent}"/>`,
  tail: ({ accent }) => `<path d="M62 68Q75 66 74 52Q68 60 60 60Z" fill="${accent}"/>`,
  badge: ({ accent }) => `<circle cx="40" cy="64" r="6" fill="#fff"/><path d="M37 64L39.5 66.5L43.5 61.5" stroke="${accent}" stroke-width="2" fill="none"/>`,
  headphones: ({ accent }) =>
    `<path d="M18 42C18 16 62 16 62 42" stroke="${accent}" stroke-width="3" fill="none"/><rect x="14" y="38" width="7" height="13" rx="3.5" fill="${accent}"/><rect x="59" y="38" width="7" height="13" rx="3.5" fill="${accent}"/>`,
  flower: ({ accent }) =>
    `<g fill="${accent}"><circle cx="54" cy="17" r="3"/><circle cx="59" cy="20" r="3"/><circle cx="57" cy="25" r="3"/><circle cx="51" cy="25" r="3"/><circle cx="49" cy="20" r="3"/></g><circle cx="54" cy="21.5" r="2.5" fill="#fef9c3"/>`,
};

export const buildCreaturePortraitSvg = (look: CreatureLook): string => {
  const eye = (x: number) =>
    `<circle cx="${x}" cy="41" r="6.5" fill="#fff"/><circle cx="${x}" cy="42" r="3.6" fill="#1a1a2e"/><circle cx="${x + 1.4}" cy="40.4" r="1.2" fill="#fff"/>`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" role="img" aria-label="${look.label}">`,
    `<rect width="80" height="80" rx="18" fill="#0b1220"/>`,
    EARS_SVG[look.ears](look),
    `<path d="M40 19C54 19 65 36 65 54C65 68 55 76 40 76C25 76 15 68 15 54C15 36 26 19 40 19Z" fill="${look.body}"/>`,
    `<ellipse cx="40" cy="63" rx="15" ry="12" fill="${look.belly}"/>`,
    eye(31),
    eye(49),
    `<circle cx="24" cy="49" r="3" fill="#fb7185" opacity="0.45"/><circle cx="56" cy="49" r="3" fill="#fb7185" opacity="0.45"/>`,
    `<path d="M36 49Q40 53 44 49" stroke="#3b1220" stroke-width="2" stroke-linecap="round" fill="none"/>`,
    EXTRA_SVG[look.extra](look),
    `</svg>`,
  ].join("");
};
