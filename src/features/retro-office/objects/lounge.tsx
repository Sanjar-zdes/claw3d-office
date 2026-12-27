import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import { SCALE } from "@/features/retro-office/core/constants";
import {
  getItemBaseSize,
  getItemRotationRadians,
  toWorld,
} from "@/features/retro-office/core/geometry";
import type { RenderAgent } from "@/features/retro-office/core/types";
import type { InteractiveFurnitureModelProps } from "@/features/retro-office/objects/types";

/**
 * Мебель комнаты отдыха и переговорной. Всё из простых фигур, без загружаемых моделей: работает и с флешки без интернета.
 * Начало координат предмета — его центр, перёд смотрит на +Z.
 */
function Placed({
  item,
  onPointerDown,
  onPointerOver,
  onPointerOut,
  onClick,
  children,
}: InteractiveFurnitureModelProps & { children: ReactNode }) {
  const { width, height } = getItemBaseSize(item);
  const [wx, , wz] = toWorld(item.x + width / 2, item.y + height / 2);
  const stop = (event: ThreeEvent<PointerEvent | MouseEvent>) => event.stopPropagation();
  return (
    <group
      position={[wx, 0, wz]}
      rotation={[0, getItemRotationRadians(item), 0]}
      onPointerDown={(event) => {
        stop(event);
        onPointerDown(item._uid);
      }}
      onPointerOver={(event) => {
        stop(event);
        onPointerOver(item._uid);
      }}
      onPointerOut={(event) => {
        stop(event);
        onPointerOut();
      }}
      onClick={(event) => {
        stop(event);
        onClick?.(item._uid);
      }}
    >
      {children}
    </group>
  );
}

const highlight = ({ isSelected, isHovered }: InteractiveFurnitureModelProps) => ({
  emissive: isSelected ? "#fbbf24" : "#69f0da",
  emissiveIntensity: isSelected ? 0.35 : isHovered ? 0.12 : 0,
});

function Box({
  at,
  size,
  color,
  roughness = 0.8,
  metalness = 0.05,
  emissive,
  emissiveIntensity,
}: {
  at: [number, number, number];
  size: [number, number, number];
  color: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
}) {
  return (
    <mesh position={at} castShadow receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        metalness={metalness}
        emissive={emissive ?? "#000000"}
        emissiveIntensity={emissiveIntensity ?? 0}
      />
    </mesh>
  );
}

const SCREEN_W = 384;
const SCREEN_H = 208;

function useScreen() {
  const screen = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = SCREEN_W;
    canvas.height = SCREEN_H;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return { ctx: canvas.getContext("2d"), texture };
  }, []);
  useEffect(() => () => screen.texture.dispose(), [screen]);
  return screen;
}

/** Платформер на экране, когда кто-то играет: герой бежит, прыгает через ящики и собирает монеты. */
function drawGame(ctx: CanvasRenderingContext2D, t: number) {
  const sky = ctx.createLinearGradient(0, 0, 0, SCREEN_H);
  sky.addColorStop(0, "#1e3a8a");
  sky.addColorStop(1, "#60a5fa");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  ctx.fillStyle = "#334e9e";
  for (let i = 0; i < 6; i += 1) {
    const x = ((i * 90 - t * 18) % 540 + 540) % 540 - 80;
    ctx.beginPath();
    ctx.moveTo(x, 160);
    ctx.lineTo(x + 55, 85);
    ctx.lineTo(x + 110, 160);
    ctx.fill();
  }
  ctx.fillStyle = "#166534";
  ctx.fillRect(0, 158, SCREEN_W, 50);
  ctx.fillStyle = "#22c55e";
  ctx.fillRect(0, 158, SCREEN_W, 9);
  const speed = 95;
  const heroX = 96;
  let jump = 0;
  for (let i = 0; i < 4; i += 1) {
    const x = ((i * 150 - t * speed) % 600 + 600) % 600 - 60;
    ctx.fillStyle = "#b45309";
    ctx.fillRect(x, 134, 24, 24);
    ctx.fillStyle = "#fbbf24";
    ctx.fillRect(x + 4, 138, 16, 4);
    ctx.beginPath();
    ctx.arc(x + 12, 92 + Math.sin(t * 5 + i) * 3, 7, 0, Math.PI * 2);
    ctx.fill();
    const distance = Math.abs(x + 12 - heroX);
    if (distance < 62) jump = Math.max(jump, Math.cos((distance / 62) * (Math.PI / 2)) * 52);
  }
  const heroY = 132 - jump;
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(heroX - 9, heroY - 14, 18, 8);
  ctx.fillStyle = "#fcd9b6";
  ctx.fillRect(heroX - 8, heroY - 6, 16, 10);
  ctx.fillStyle = "#1d4ed8";
  ctx.fillRect(heroX - 8, heroY + 4, 16, 14);
  ctx.fillStyle = "#111827";
  const step = jump > 2 ? 4 : Math.sin(t * 18) * 5;
  ctx.fillRect(heroX - 7 + step, heroY + 18, 6, 8);
  ctx.fillRect(heroX + 1 - step, heroY + 18, 6, 8);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 18px monospace";
  ctx.fillText(`СЧЁТ ${String(Math.floor(t * 12) % 100000).padStart(5, "0")}`, 14, 26);
  ctx.fillText("♥♥♥", SCREEN_W - 70, 26);
}

/** Спокойный фильм: закат над морем и лодка. */
function drawMovie(ctx: CanvasRenderingContext2D, t: number) {
  const sky = ctx.createLinearGradient(0, 0, 0, 130);
  sky.addColorStop(0, "#312e81");
  sky.addColorStop(0.6, "#db2777");
  sky.addColorStop(1, "#fb923c");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, SCREEN_W, 130);
  ctx.fillStyle = "#fde68a";
  ctx.beginPath();
  ctx.arc(250, 108 + Math.sin(t * 0.1) * 10, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1e3a5f";
  ctx.fillRect(0, 124, SCREEN_W, 84);
  ctx.fillStyle = "rgba(253,230,138,0.5)";
  for (let i = 0; i < 9; i += 1) {
    const width = 58 - i * 4 + Math.sin(t * 2 + i) * 12;
    ctx.fillRect(250 - width / 2, 130 + i * 8, width, 2);
  }
  const boat = ((t * 9) % (SCREEN_W + 120)) - 60;
  const wave = Math.sin(t * 1.6) * 3;
  ctx.fillStyle = "#0f172a";
  ctx.beginPath();
  ctx.moveTo(boat - 26, 148 + wave);
  ctx.lineTo(boat + 26, 148 + wave);
  ctx.lineTo(boat + 16, 162 + wave);
  ctx.lineTo(boat - 18, 162 + wave);
  ctx.fill();
  ctx.fillStyle = "#f8fafc";
  ctx.beginPath();
  ctx.moveTo(boat, 100 + wave);
  ctx.lineTo(boat, 144 + wave);
  ctx.lineTo(boat + 24, 144 + wave);
  ctx.fill();
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, SCREEN_W, 16);
  ctx.fillRect(0, SCREEN_H - 16, SCREEN_W, 16);
}

function drawStandby(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = "#0b1120";
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  const now = new Date();
  ctx.textAlign = "center";
  ctx.fillStyle = "#94a3b8";
  ctx.font = "bold 58px monospace";
  ctx.fillText(
    `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
    SCREEN_W / 2,
    122,
  );
  ctx.textAlign = "left";
}

export function TvUnitModel({
  agentsRef,
  ...props
}: InteractiveFurnitureModelProps & { agentsRef: RefObject<RenderAgent[]> }) {
  const { ctx, texture } = useScreen();
  const lastDrawRef = useRef(0);
  const glowRef = useRef<THREE.PointLight>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (!ctx || t - lastDrawRef.current < 0.08) return;
    lastDrawRef.current = t;
    const busy = (activity: string) =>
      (agentsRef.current ?? []).some(
        (agent) => agent.leisure?.until !== undefined && agent.leisure.spot.activity === activity,
      );
    // Приставка главнее фильма: телевизор один, как дома.
    const mode = busy("console") ? "game" : busy("tv") ? "movie" : "off";
    if (mode === "game") drawGame(ctx, t);
    else if (mode === "movie") drawMovie(ctx, t);
    else drawStandby(ctx);
    texture.needsUpdate = true;
    if (glowRef.current) {
      glowRef.current.intensity = mode === "off" ? 0 : 2.2 + Math.sin(t * 3) * 0.3;
      glowRef.current.color.set(mode === "game" ? "#60a5fa" : "#fb923c");
    }
  });
  const width = getItemBaseSize(props.item).width * SCALE;
  const glow = highlight(props);
  return (
    <Placed {...props}>
      <Box at={[0, 0.17, 0]} size={[width, 0.26, 0.38]} color="#3b2a20" {...glow} />
      <Box at={[0, 0.31, 0]} size={[width + 0.04, 0.03, 0.42]} color="#c89b6d" />
      <Box at={[0, 0.02, 0]} size={[width - 0.2, 0.04, 0.3]} color="#111827" />
      {[-0.62, 0, 0.62].map((x) => (
        <Box key={x} at={[x, 0.18, 0.195]} size={[0.56, 0.2, 0.012]} color="#4a3628" />
      ))}
      <Box at={[0, 0.4, -0.04]} size={[0.5, 0.16, 0.06]} color="#111827" metalness={0.4} />
      <Box at={[0, 0.95, -0.04]} size={[1.84, 1.02, 0.06]} color="#0a0a0f" roughness={0.35} metalness={0.5} />
      <mesh position={[0, 0.95, -0.006]}>
        <planeGeometry args={[1.76, 0.94]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
      {/* Подсветка за телевизором. */}
      <Box at={[0, 0.95, -0.085]} size={[1.92, 1.1, 0.02]} color="#7c3aed" emissive="#7c3aed" emissiveIntensity={1.4} />
      <pointLight ref={glowRef} position={[0, 0.9, 0.9]} distance={3.4} decay={2} intensity={0} />
      {/* PlayStation 5 */}
      <group position={[1.06, 0.33, 0.02]}>
        <Box at={[0, 0.17, 0]} size={[0.05, 0.3, 0.2]} color="#0b0b10" roughness={0.3} />
        <Box at={[-0.035, 0.18, 0]} size={[0.018, 0.34, 0.23]} color="#f8fafc" roughness={0.4} />
        <Box at={[0.035, 0.18, 0]} size={[0.018, 0.34, 0.23]} color="#f8fafc" roughness={0.4} />
        <Box at={[0, 0.2, 0.103]} size={[0.012, 0.24, 0.006]} color="#38bdf8" emissive="#38bdf8" emissiveIntensity={2} />
      </group>
      <Box at={[-1.02, 0.43, 0.02]} size={[0.16, 0.2, 0.16]} color="#111827" roughness={0.5} />
      <Box at={[-1.02, 0.43, 0.105]} size={[0.1, 0.1, 0.01]} color="#475569" />
    </Placed>
  );
}

export function LoungeSofaModel(props: InteractiveFurnitureModelProps) {
  const color = props.item.color ?? "#475569";
  const glow = highlight(props);
  return (
    <Placed {...props}>
      <Box at={[0, 0.12, 0.02]} size={[2.7, 0.16, 0.72]} color="#1f2937" />
      <Box at={[0, 0.42, -0.31]} size={[2.7, 0.52, 0.16]} color={color} {...glow} />
      <Box at={[-1.28, 0.3, 0.02]} size={[0.16, 0.36, 0.74]} color={color} />
      <Box at={[1.28, 0.3, 0.02]} size={[0.16, 0.36, 0.74]} color={color} />
      {[-0.8, 0, 0.8].map((x) => (
        <group key={x}>
          <Box at={[x, 0.23, 0.06]} size={[0.78, 0.1, 0.6]} color="#64748b" />
          <Box at={[x, 0.45, -0.2]} size={[0.74, 0.34, 0.1]} color="#64748b" />
        </group>
      ))}
      <mesh position={[-1.05, 0.38, 0]} rotation={[0.3, 0.4, 0.2]} castShadow>
        <boxGeometry args={[0.28, 0.28, 0.1]} />
        <meshStandardMaterial color="#f59e0b" roughness={0.9} />
      </mesh>
    </Placed>
  );
}

export function GamePoufModel(props: InteractiveFurnitureModelProps) {
  const color = props.item.color ?? "#2563eb";
  return (
    <Placed {...props}>
      <mesh position={[0, 0.09, 0]} scale={[1, 0.42, 1]} castShadow receiveShadow>
        <sphereGeometry args={[0.31, 24, 16]} />
        <meshStandardMaterial color={color} roughness={0.95} {...highlight(props)} />
      </mesh>
      <mesh position={[0, 0.24, -0.2]} rotation={[-0.35, 0, 0]} scale={[1, 1.1, 0.42]} castShadow>
        <sphereGeometry args={[0.24, 24, 16]} />
        <meshStandardMaterial color={color} roughness={0.95} />
      </mesh>
    </Placed>
  );
}

export function LoungeChairModel(props: InteractiveFurnitureModelProps) {
  const color = props.item.color ?? "#b45309";
  return (
    <Placed {...props}>
      {[-0.24, 0.24].flatMap((x) =>
        [-0.22, 0.24].map((z) => (
          <Box key={`${x}:${z}`} at={[x, 0.05, z]} size={[0.05, 0.1, 0.05]} color="#7c5a3a" />
        )),
      )}
      <Box at={[0, 0.17, 0.02]} size={[0.62, 0.16, 0.6]} color={color} {...highlight(props)} />
      <Box at={[0, 0.44, -0.26]} size={[0.62, 0.62, 0.12]} color={color} />
      <Box at={[-0.33, 0.28, 0.02]} size={[0.09, 0.28, 0.58]} color={color} />
      <Box at={[0.33, 0.28, 0.02]} size={[0.09, 0.28, 0.58]} color={color} />
    </Placed>
  );
}

const BOOK_COLORS = ["#dc2626", "#2563eb", "#16a34a", "#f59e0b", "#7c3aed", "#0e7490", "#f8fafc", "#be185d"];

export function BookWallModel(props: InteractiveFurnitureModelProps) {
  const width = getItemBaseSize(props.item).width * SCALE;
  const books = useMemo(() => {
    const result: { x: number; y: number; w: number; h: number; color: string }[] = [];
    for (let shelf = 0; shelf < 3; shelf += 1) {
      let x = -width / 2 + 0.08;
      let index = shelf * 5;
      while (x < width / 2 - 0.14) {
        // Псевдослучайно, но одинаково при каждой загрузке.
        const seed = Math.abs(Math.sin(index * 12.9898 + shelf * 78.233));
        const w = 0.045 + seed * 0.045;
        if (seed > 0.12) {
          const h = 0.19 + ((seed * 7) % 1) * 0.09;
          result.push({ x: x + w / 2, y: 0.09 + shelf * 0.35 + h / 2, w, h, color: BOOK_COLORS[index % BOOK_COLORS.length] });
        }
        x += w + 0.008;
        index += 1;
      }
    }
    return result;
  }, [width]);
  return (
    <Placed {...props}>
      <Box at={[0, 0.56, -0.13]} size={[width, 1.12, 0.03]} color="#5b3f2a" {...highlight(props)} />
      <Box at={[-width / 2, 0.56, 0]} size={[0.04, 1.12, 0.3]} color="#8a6240" />
      <Box at={[width / 2, 0.56, 0]} size={[0.04, 1.12, 0.3]} color="#8a6240" />
      {[0.06, 0.41, 0.76, 1.12].map((y) => (
        <Box key={y} at={[0, y, 0]} size={[width, 0.035, 0.3]} color="#8a6240" />
      ))}
      {books.map((book) => (
        <Box key={`${book.x}:${book.y}`} at={[book.x, book.y, 0]} size={[book.w, book.h, 0.2]} color={book.color} />
      ))}
    </Placed>
  );
}

export function FloorRugModel({ item }: InteractiveFurnitureModelProps) {
  const { width, height } = getItemBaseSize(item);
  const [wx, , wz] = toWorld(item.x + width / 2, item.y + height / 2);
  const color = item.color ?? "#27364f";
  return (
    <group position={[wx, 0, wz]} rotation={[-Math.PI / 2, 0, 0]}>
      <mesh position={[0, 0, 0.006]} receiveShadow>
        <planeGeometry args={[width * SCALE, height * SCALE]} />
        <meshStandardMaterial color="#e7d3ab" roughness={1} />
      </mesh>
      <mesh position={[0, 0, 0.009]} receiveShadow>
        <planeGeometry args={[width * SCALE - 0.14, height * SCALE - 0.14]} />
        <meshStandardMaterial color={color} roughness={1} />
      </mesh>
    </group>
  );
}

export function GlassWallModel(props: InteractiveFurnitureModelProps) {
  const width = getItemBaseSize(props.item).width * SCALE;
  return (
    <Placed {...props}>
      <Box at={[0, 0.03, 0]} size={[width, 0.06, 0.09]} color="#334155" metalness={0.6} roughness={0.4} />
      <Box at={[0, 1, 0]} size={[width, 0.04, 0.07]} color="#334155" metalness={0.6} roughness={0.4} />
      {[-width / 2, width / 2].map((x) => (
        <Box key={x} at={[x, 0.5, 0]} size={[0.05, 1, 0.07]} color="#334155" metalness={0.6} roughness={0.4} />
      ))}
      <mesh position={[0, 0.52, 0]}>
        <boxGeometry args={[width - 0.05, 0.92, 0.02]} />
        <meshStandardMaterial
          color="#a5d8ff"
          transparent
          opacity={0.2}
          roughness={0.05}
          metalness={0.1}
          depthWrite={false}
          {...highlight(props)}
        />
      </mesh>
    </Placed>
  );
}

export function MeetingTableModel(props: InteractiveFurnitureModelProps) {
  const { width, height } = getItemBaseSize(props.item);
  const w = width * SCALE;
  const d = height * SCALE;
  return (
    <Placed {...props}>
      <Box at={[0, 0.2, 0]} size={[w * 0.5, 0.4, d * 0.35]} color="#1f2937" metalness={0.3} />
      <Box at={[0, 0.44, 0]} size={[w - 0.3, 0.06, d]} color="#8a5a34" roughness={0.45} {...highlight(props)} />
      <Box at={[0, 0.44, 0]} size={[w, 0.06, d - 0.3]} color="#8a5a34" roughness={0.45} {...highlight(props)} />
      <Box at={[0, 0.474, 0]} size={[w * 0.72, 0.008, 0.1]} color="#111827" />
      {/* Блокноты и кружки у каждого места. */}
      {[-0.72, 0, 0.72].flatMap((x) =>
        [-1, 1].map((side) => (
          <group key={`${x}:${side}`} position={[x * (w / 2.3), 0.475, side * (d / 2 - 0.24)]}>
            <Box at={[0, 0.006, 0]} size={[0.2, 0.012, 0.15]} color="#f8fafc" />
            <mesh position={[0.17, 0.04, 0]} castShadow>
              <cylinderGeometry args={[0.032, 0.028, 0.08, 14]} />
              <meshStandardMaterial color={side > 0 ? "#f97316" : "#38bdf8"} roughness={0.5} />
            </mesh>
          </group>
        )),
      )}
    </Placed>
  );
}

export type MeetingScreenContent = { title: string; lines: string[] };

/** Экран переговорной: тема и кто сейчас говорит. */
export function MeetingScreenModel({
  content,
  ...props
}: InteractiveFurnitureModelProps & { content: MeetingScreenContent }) {
  const { ctx, texture } = useScreen();
  useEffect(() => {
    if (!ctx) return;
    const background = ctx.createLinearGradient(0, 0, SCREEN_W, SCREEN_H);
    background.addColorStop(0, "#0f172a");
    background.addColorStop(1, "#1e3a5f");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(22, 26, 6, 38);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 30px sans-serif";
    ctx.fillText(content.title, 40, 56, SCREEN_W - 60);
    ctx.font = "21px sans-serif";
    ctx.fillStyle = "#cbd5e1";
    let y = 100;
    for (const text of content.lines) {
      let line = "";
      for (const word of text.split(/\s+/)) {
        if (line && ctx.measureText(`${line} ${word}`).width > SCREEN_W - 60) {
          ctx.fillText(line, 30, y);
          y += 28;
          line = word;
        } else line = line ? `${line} ${word}` : word;
        if (y > SCREEN_H - 14) break;
      }
      if (y <= SCREEN_H - 14) ctx.fillText(line, 30, y);
      y += 32;
    }
    texture.needsUpdate = true;
  }, [content, ctx, texture]);
  return (
    <Placed {...props}>
      <Box at={[0, 0.62, 0]} size={[2.1, 1.16, 0.06]} color="#0a0a0f" roughness={0.35} metalness={0.5} />
      <mesh position={[0, 0.62, 0.035]}>
        <planeGeometry args={[2.0, 1.08]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </Placed>
  );
}
