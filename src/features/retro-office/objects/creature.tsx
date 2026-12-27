import { useMemo } from "react";
import * as THREE from "three";

import type { CreatureLook } from "@/lib/avatars/creatures";

/** Объёмная модель бубрика. Анимацию (руки, ноги, глаза, рот) ведёт AgentModel. */

const BODY_BOTTOM = 0.1;
const BODY_HEIGHT = 0.46;
const BODY_RADIUS = 0.16;
const BODY_DEPTH = 0.9;

export const CREATURE_ARM_X = 0.145;
export const CREATURE_ARM_Y = 0.3;
/** Насколько вперёд вынести вещи в руках: живот у бубрика больше, чем у человечка. */
export const CREATURE_PROP_OFFSET = 0.045;

/** Радиус тела на высоте y: внизу шире, к макушке сужается. */
const radiusAt = (y: number) => {
  const t = Math.min(1, Math.max(0, (y - BODY_BOTTOM) / BODY_HEIGHT));
  return BODY_RADIUS * Math.sqrt(Math.max(0, 1 - (2 * t ** 0.8 - 1) ** 2));
};
/** Глубина поверхности спереди в точке (x, y) — чтобы вещи лежали на теле, а не внутри. */
const frontAt = (x: number, y: number) => BODY_DEPTH * Math.sqrt(Math.max(0, radiusAt(y) ** 2 - x ** 2));

type Vec = [number, number, number];

function Ball({ at, radius, scale = [1, 1, 1], turn = [0, 0, 0], color }: { at: Vec; radius: number; scale?: Vec; turn?: Vec; color: string }) {
  return (
    <mesh position={at} scale={scale} rotation={turn}>
      <sphereGeometry args={[radius, 18, 14]} />
      <meshLambertMaterial color={color} />
    </mesh>
  );
}

function Cone({ at, radius, height, turn = [0, 0, 0], color }: { at: Vec; radius: number; height: number; turn?: Vec; color: string }) {
  return (
    <mesh position={at} rotation={turn}>
      <coneGeometry args={[radius, height, 16]} />
      <meshLambertMaterial color={color} />
    </mesh>
  );
}

const SIDES = [-1, 1] as const;

function Ears({ look }: { look: CreatureLook }) {
  const { body, belly, accent } = look;
  switch (look.ears) {
    case "horns":
      return SIDES.map((side) => (
        <group key={side} position={[side * 0.075, 0.525, 0]} rotation={[0, 0, side * -0.45]}>
          <Ball at={[0, 0.02, 0]} radius={0.03} scale={[1, 1.2, 1]} color="#fef3c7" />
          <Cone at={[side * -0.008, 0.075, 0]} radius={0.027} height={0.1} turn={[0, 0, side * 0.35]} color="#fef3c7" />
        </group>
      ));
    case "tufts":
      return SIDES.map((side) => (
        <group key={side}>
          <Cone at={[side * 0.085, 0.555, 0]} radius={0.045} height={0.13} turn={[0, 0, side * -0.5]} color={body} />
          <Cone at={[side * 0.1, 0.525, -0.01]} radius={0.03} height={0.09} turn={[0, 0, side * -1]} color={belly} />
        </group>
      ));
    case "antennae":
      return SIDES.map((side) => (
        <group key={side} position={[side * 0.04, 0.54, 0]} rotation={[0.1, 0, side * -0.42]}>
          <mesh position={[0, 0.065, 0]}>
            <cylinderGeometry args={[0.007, 0.009, 0.14, 8]} />
            <meshLambertMaterial color={accent} />
          </mesh>
          <Ball at={[0, 0.145, 0]} radius={0.026} color={accent} />
        </group>
      ));
    case "cat":
      return SIDES.map((side) => (
        <group key={side} position={[side * 0.085, 0.545, 0]} rotation={[0, 0, side * -0.32]}>
          <Cone at={[0, 0, 0]} radius={0.05} height={0.11} color={body} />
          <Cone at={[0, -0.005, 0.022]} radius={0.031} height={0.075} color={belly} />
        </group>
      ));
    case "crest":
      return [0.55, 0.05, -0.5, -1.05, -1.6].map((angle, index) => (
        <group key={angle} position={[0, 0.36, 0]} rotation={[angle, 0, 0]}>
          <Cone at={[0, index < 3 ? 0.225 : 0.185, 0]} radius={0.032} height={index === 1 ? 0.12 : 0.09} color={accent} />
        </group>
      ));
    case "sprout":
      return (
        <group position={[0, 0.55, 0]}>
          <mesh position={[0, 0.045, 0]}>
            <cylinderGeometry args={[0.007, 0.01, 0.1, 8]} />
            <meshLambertMaterial color={accent} />
          </mesh>
          {SIDES.map((side) => (
            <Ball key={side} at={[side * 0.05, 0.11, 0]} radius={0.055} scale={[1, 0.22, 0.6]} turn={[0, 0, side * 0.45]} color={accent} />
          ))}
        </group>
      );
    case "rabbit":
      return SIDES.map((side) => (
        <group key={side} position={[side * 0.05, 0.64, -0.01]} rotation={[0, 0, side * -0.16]}>
          <Ball at={[0, 0, 0]} radius={0.12} scale={[0.29, 1, 0.24]} color={body} />
          <Ball at={[0, 0.005, 0.016]} radius={0.085} scale={[0.22, 1, 0.2]} color="#fda4af" />
        </group>
      ));
    case "bear":
      return SIDES.map((side) => (
        <group key={side} position={[side * 0.1, 0.525, 0]}>
          <Ball at={[0, 0, 0]} radius={0.047} scale={[1, 1, 0.65]} color={body} />
          <Ball at={[0, 0, 0.018]} radius={0.028} scale={[1, 1, 0.6]} color={belly} />
        </group>
      ));
  }
}

function Extra({ look }: { look: CreatureLook }) {
  const { accent, body, belly } = look;
  switch (look.extra) {
    case "bowtie":
      return (
        <group position={[0, 0.342, frontAt(0, 0.342) + 0.008]}>
          {SIDES.map((side) => (
            <Cone key={side} at={[side * 0.028, 0, 0]} radius={0.028} height={0.05} turn={[0, 0, side * (Math.PI / 2)]} color={accent} />
          ))}
          <Ball at={[0, 0, 0.006]} radius={0.014} color="#7f1d1d" />
        </group>
      );
    case "scarf":
      return (
        <>
          <mesh position={[0, 0.342, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[1, BODY_DEPTH, 1.25]}>
            <torusGeometry args={[radiusAt(0.342), 0.019, 10, 28]} />
            <meshLambertMaterial color={accent} />
          </mesh>
          <mesh position={[0.06, 0.285, frontAt(0.06, 0.285) + 0.012]} rotation={[-0.08, 0.3, 0.1]}>
            <boxGeometry args={[0.042, 0.1, 0.014]} />
            <meshLambertMaterial color={accent} />
          </mesh>
        </>
      );
    case "spots":
      return ([[-0.085, 0.43, -1], [0.07, 0.49, -1], [0.02, 0.36, -1], [-0.06, 0.24, -1], [0.1, 0.27, -1], [0.04, 0.525, 1]] as const).map(([x, y, side]) => (
        <Ball key={`${x}:${y}`} at={[x, y, side * frontAt(x, y)]} radius={0.027} scale={[1, 1, 0.35]} color={accent} />
      ));
    case "beret":
      return (
        <group position={[0.015, 0.572, 0]} rotation={[-0.12, 0, -0.16]}>
          <Ball at={[0, 0, 0]} radius={0.095} scale={[1, 0.3, 0.95]} color={accent} />
          <Ball at={[0, 0.034, 0]} radius={0.012} color={accent} />
        </group>
      );
    case "tail":
      return (
        <>
          <Cone at={[0, 0.17, -0.185]} radius={0.06} height={0.17} turn={[-1.75, 0, 0]} color={body} />
          <Cone at={[0, 0.2, -0.27]} radius={0.036} height={0.07} turn={[-1.1, 0, 0]} color={accent} />
        </>
      );
    case "badge":
      return (
        <group position={[0.075, 0.33, frontAt(0.075, 0.33) + 0.004]} rotation={[-0.1, 0.5, 0]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.03, 0.03, 0.012, 20]} />
            <meshLambertMaterial color="#ffffff" />
          </mesh>
          <mesh position={[-0.009, -0.004, 0.008]} rotation={[0, 0, 0.75]}>
            <boxGeometry args={[0.007, 0.018, 0.004]} />
            <meshLambertMaterial color={accent} />
          </mesh>
          <mesh position={[0.005, 0.001, 0.008]} rotation={[0, 0, -0.65]}>
            <boxGeometry args={[0.007, 0.032, 0.004]} />
            <meshLambertMaterial color={accent} />
          </mesh>
        </group>
      );
    case "headphones":
      return (
        <>
          <mesh position={[0, 0.44, 0]}>
            <torusGeometry args={[0.138, 0.01, 8, 26, Math.PI]} />
            <meshLambertMaterial color={accent} />
          </mesh>
          {SIDES.map((side) => (
            <Ball key={side} at={[side * 0.135, 0.43, 0]} radius={0.038} scale={[0.5, 1, 0.9]} color={accent} />
          ))}
        </>
      );
    case "flower":
      return (
        <group position={[0.055, 0.545, 0.05]} rotation={[0.6, 0.2, -0.3]}>
          {[0, 1, 2, 3, 4].map((index) => {
            const angle = (index / 5) * Math.PI * 2;
            return <Ball key={index} at={[Math.cos(angle) * 0.021, Math.sin(angle) * 0.021, 0]} radius={0.015} scale={[1, 1, 0.5]} color={accent} />;
          })}
          <Ball at={[0, 0, 0.005]} radius={0.012} color={belly} />
        </group>
      );
  }
}

export function CreatureBody({ look }: { look: CreatureLook }) {
  const profile = useMemo(
    () =>
      Array.from({ length: 25 }, (_, index) => {
        // Чаще точки у макушки и у дна: там кривая круче.
        const t = (1 - Math.cos((index / 24) * Math.PI)) / 2;
        const y = BODY_BOTTOM + BODY_HEIGHT * t;
        return new THREE.Vector2(radiusAt(y), y);
      }),
    [],
  );
  return (
    <>
      <mesh scale={[1, 1, BODY_DEPTH]}>
        <latheGeometry args={[profile, 30]} />
        <meshLambertMaterial color={look.body} />
      </mesh>
      <Ball at={[0, 0.235, 0.045]} radius={0.1} scale={[1, 1.02, 1.08]} color={look.belly} />
      {SIDES.map((side) => (
        <Ball key={side} at={[side * 0.083, 0.378, frontAt(0.083, 0.378)]} radius={0.017} scale={[1, 0.7, 0.3]} color="#fb8fa0" />
      ))}
      <Ears look={look} />
      <Extra look={look} />
    </>
  );
}

export function CreatureArm({ look }: { look: CreatureLook }) {
  return (
    <>
      <mesh position={[0, -0.07, 0]}>
        <capsuleGeometry args={[0.026, 0.11, 6, 12]} />
        <meshLambertMaterial color={look.body} />
      </mesh>
      <Ball at={[0, -0.155, 0]} radius={0.034} color={look.belly} />
    </>
  );
}

export function CreatureLeg({ look }: { look: CreatureLook }) {
  return (
    <>
      <mesh position={[0, 0, 0]}>
        <capsuleGeometry args={[0.034, 0.08, 6, 12]} />
        <meshLambertMaterial color={look.body} />
      </mesh>
      <Ball at={[0, -0.078, 0.022]} radius={0.045} scale={[0.95, 0.5, 1.35]} color={look.belly} />
    </>
  );
}

/** Глаз целиком: белок, зрачок. Моргание — масштаб по высоте снаружи. */
export function CreatureEye() {
  return (
    <>
      <sphereGeometry args={[0.036, 20, 16]} />
      <meshLambertMaterial color="#ffffff" />
      <mesh position={[0, -0.003, 0.02]}>
        <sphereGeometry args={[0.021, 16, 12]} />
        <meshBasicMaterial color="#1a1a2e" />
      </mesh>
    </>
  );
}

/** Стоящий бубрик без анимации — для окна «внешность». */
export function CreatureFigure({ look }: { look: CreatureLook }) {
  return (
    <group scale={[look.size[0], look.size[1], look.size[0]]}>
      <CreatureBody look={look} />
      {SIDES.map((side) => (
        <group key={side}>
          <group position={[side * 0.045, 0.1, 0]}>
            <CreatureLeg look={look} />
          </group>
          <group position={[side * CREATURE_ARM_X, CREATURE_ARM_Y, 0]} rotation={[0, 0, side * 0.2]}>
            <CreatureArm look={look} />
          </group>
          <mesh position={[side * 0.045, 0.425, 0.108]}>
            <CreatureEye />
          </mesh>
          <Ball at={[side * 0.045 + 0.008, 0.433, 0.15]} radius={0.006} color="#ffffff" />
        </group>
      ))}
      <mesh position={[0, 0.376, frontAt(0, 0.376) + 0.002]}>
        <boxGeometry args={[0.05, 0.008, 0.008]} />
        <meshBasicMaterial color="#3b1220" />
      </mesh>
    </group>
  );
}
