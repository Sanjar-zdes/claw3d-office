import { describe, expect, it } from "vitest";
import {
  astar,
  buildNavGrid,
  getDeskLocations,
  getMeetingSeatLocations,
  MEETING_OVERFLOW_LOCATIONS,
  ROAM_POINTS,
} from "@/features/retro-office/core/navigation";
import {
  ensureOfficeAtm,
  ensureOfficeGymRoom,
  ensureOfficeJukebox,
  ensureOfficeKanbanBoard,
  ensureOfficeLounge,
  ensureOfficeMeetingRoom,
  ensureOfficePhoneBooth,
  ensureOfficePingPongTable,
  ensureOfficeQaLab,
  ensureOfficeServerRoom,
  ensureOfficeSmsBooth,
  materializeDefaults,
} from "@/features/retro-office/core/furnitureDefaults";
import { describeAgentActivity, getLeisureSpots, pickLeisureSpot } from "@/features/retro-office/core/leisure";
import type { RenderAgent } from "@/features/retro-office/core/types";
import { applyAgentCollisionBumps } from "@/features/retro-office/systems/NavigationSystem";

/** Раньше столы закрывали вход в переговорную: планёрка висела на «0/8 arrived». */
describe("запасная сетка: агенты доходят до планёрки, столов и обратно", () => {
  const furniture = [
    ensureOfficePingPongTable,
    ensureOfficeAtm,
    ensureOfficeJukebox,
    ensureOfficeKanbanBoard,
    ensureOfficePhoneBooth,
    ensureOfficeSmsBooth,
    ensureOfficeServerRoom,
    ensureOfficeGymRoom,
    ensureOfficeQaLab,
    ensureOfficeMeetingRoom,
    ensureOfficeLounge,
  ].reduce((items, ensure) => ensure(items), materializeDefaults());
  const grid = buildNavGrid(furniture, true);
  const seats = [...getMeetingSeatLocations(furniture), ...MEETING_OVERFLOW_LOCATIONS];
  const spots = getLeisureSpots(furniture);
  const approaches = spots.map((spot) => ({ x: spot.approachX, y: spot.approachY }));
  const desks = getDeskLocations(furniture);
  const reachable = (from: { x: number; y: number }[], to: { x: number; y: number }[]) =>
    from.every((a) => to.every((b) => astar(a.x, a.y, b.x, b.y, grid).length > 0));

  it("из любой точки — к каждому месту планёрки", () => expect(reachable(ROAM_POINTS, seats)).toBe(true));
  it("от каждого стола — к каждому месту планёрки", () => expect(reachable(desks, seats)).toBe(true));
  it("с планёрки — обратно в офис", () => expect(reachable(seats, ROAM_POINTS)).toBe(true));
  it("в переговорной ровно 8 стульев, старого круглого стола нет", () => {
    expect(getMeetingSeatLocations(furniture)).toHaveLength(8);
    expect(furniture.filter((item) => item.type === "meeting_table")).toHaveLength(1);
    expect(furniture.some((item) => item.type === "round_table" && item.x < 290 && item.y < 235)).toBe(false);
  });
  it("комнаты ставятся один раз", () =>
    expect(ensureOfficeLounge(ensureOfficeMeetingRoom(furniture))).toHaveLength(furniture.length));
  it("мест для отдыха хватает всем восьми, занятия разные", () => {
    expect(spots.length).toBeGreaterThanOrEqual(9);
    expect(new Set(spots.map((spot) => spot.activity))).toEqual(new Set(["tv", "console", "book", "phone", "coffee"]));
  });
  it("от столов, с собрания и из зала — к каждому месту отдыха и обратно", () => {
    expect(reachable([...desks, ...seats, ...ROAM_POINTS], approaches)).toBe(true);
    expect(reachable(approaches, [...desks, ...seats, ...ROAM_POINTS])).toBe(true);
  });
  it("у каждого стола свой стул: агент сидит на нём лицом к столу", () => {
    expect(desks).toHaveLength(8);
    expect(new Set(desks.map((desk) => `${Math.round(desk.x)}:${Math.round(desk.y)}`)).size).toBe(8);
    for (const desk of desks) {
      expect(desk.y).toBeGreaterThan(desk.deskY + 25);
      expect(desk.facing).toBeCloseTo(Math.PI);
    }
  });
  it("из любой точки — к каждому столу", () => expect(reachable(ROAM_POINTS, desks)).toBe(true));
});

describe("свободное время", () => {
  const spots = getLeisureSpots([
    { _uid: "sofa", type: "lounge_sofa", x: 890, y: 384, facing: 180 },
    { _uid: "pouf", type: "game_pouf", x: 917, y: 322, facing: 180 },
  ]);
  it("занятое место не предлагается, прошлое занятие не повторяется", () => {
    expect(pickLeisureSpot(spots, new Set(["pouf:0"]), undefined, () => 0)?.activity).toBe("tv");
    expect(pickLeisureSpot(spots, new Set(), "tv", () => 0)?.activity).toBe("console");
    expect(pickLeisureSpot(spots, new Set(spots.map((spot) => spot.key)), undefined)).toBeNull();
  });
  it("на диване садятся лицом к телевизору, подходят спереди", () => {
    const seat = spots.find((spot) => spot.key === "sofa:1");
    expect(seat?.facing).toBeCloseTo(Math.PI);
    expect(seat && seat.approachY < seat.y).toBe(true);
  });
  it("подпись говорит, что агент делает", () => {
    const leisure = { spot: spots[0], until: 1 };
    expect(describeAgentActivity({ state: "relaxing", status: "idle", leisure })).toBe("смотрит ТВ");
    expect(describeAgentActivity({ state: "walking", status: "working", interactionTarget: "meeting_room" })).toBe("идёт на собрание");
    expect(describeAgentActivity({ state: "sitting", status: "working", interactionTarget: "desk" })).toBe("работает");
  });
});

describe("столкнувшись по дороге на планёрку, агент не забывает своё место", () => {
  const agent = (id: string, x: number, interactionTarget?: "meeting_room") =>
    ({ id, x, y: 288, targetX: 61, targetY: 84, state: "walking", path: [{ x: 61, y: 84 }], interactionTarget }) as unknown as RenderAgent;
  const bump = (target?: "meeting_room") =>
    applyAgentCollisionBumps({ agents: [agent("a", 300, target), agent("b", 310, target)], now: 1000 })[0];

  it("цель остаётся местом на планёрке", () =>
    expect(bump("meeting_room")).toMatchObject({ state: "standing", targetX: 61, targetY: 84 }));
  it("обычная прогулка по-прежнему меняет направление", () => expect(bump().targetX).not.toBe(61));
});
