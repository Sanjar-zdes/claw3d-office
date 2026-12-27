import { describe, expect, it } from "vitest";

import { CREATURE_LOOKS, HUMAN_CREATURE_ID } from "@/lib/avatars/creatures";
import { createDefaultAgentAvatarProfile, normalizeAgentAvatarProfile } from "@/lib/avatars/profile";
import { buildAgentAvatarPortraitSvg } from "@/lib/avatars/profilePortrait";

const OWNER_AGENTS = [
  "orchestrator", "kurator", "debugger", "designer", "frontend", "tester", "editor", "marketing-instagram",
];

describe("бубрики", () => {
  it("у восьми агентов владельца восемь разных персонажей", () => {
    const ids = OWNER_AGENTS.map((id) => createDefaultAgentAvatarProfile(id).creature);
    expect(new Set(ids).size).toBe(OWNER_AGENTS.length);
    const portraits = OWNER_AGENTS.map((id) => buildAgentAvatarPortraitSvg(createDefaultAgentAvatarProfile(id)));
    expect(new Set(portraits).size).toBe(OWNER_AGENTS.length);
  });

  it("новый агент всегда получает одного и того же бубрика, уборщик остаётся человеком", () => {
    const first = createDefaultAgentAvatarProfile("новый-агент").creature;
    expect(CREATURE_LOOKS.map((look) => look.id)).toContain(first);
    expect(createDefaultAgentAvatarProfile("новый-агент").creature).toBe(first);
    expect(createDefaultAgentAvatarProfile("janitor:a:0").creature).toBe(HUMAN_CREATURE_ID);
  });

  it("старая сохранённая внешность получает бубрика, выбор владельца сохраняется", () => {
    const old: Partial<ReturnType<typeof createDefaultAgentAvatarProfile>> = createDefaultAgentAvatarProfile("tester");
    delete old.creature;
    expect(normalizeAgentAvatarProfile(old, "tester").creature).toBe("sprout");
    expect(normalizeAgentAvatarProfile({ ...old, creature: HUMAN_CREATURE_ID }, "tester").creature).toBe(HUMAN_CREATURE_ID);
    expect(normalizeAgentAvatarProfile({ ...old, creature: "нет такого" }, "tester").creature).toBe("sprout");
  });
});
