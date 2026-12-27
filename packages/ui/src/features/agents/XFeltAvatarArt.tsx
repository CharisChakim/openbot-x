import type { ExpressionId } from "@norbert_bodziony/bloub";
import type { AvatarMood } from "@openbot/brand/bloub-avatar-motion";
import { createUniqueId, Show } from "solid-js";
import ember from "../../assets/x-felt/ember.webp";
import moss from "../../assets/x-felt/moss.webp";
import { type XFeltStyle, xFeltBaseExpression } from "./x-felt-style";
import "./x-felt-avatar.css";

const bodies = { moss, ember } as const;
const eyeInk = { moss: "#18261d", ember: "#421e22" } as const;
const eyesAt = { moss: 49, ember: 53 } as const;
const fill = "#fff4dc";

function face(mood: AvatarMood, expression: ExpressionId, wink: boolean) {
  if (mood === "asleep" || mood === "failed") return mood;
  if (wink) return "wink";
  if (mood === "waiting") return "alert";
  if (mood === "working" || mood === "connecting") return "focus";
  if (mood === "responded") return "bright";
  const resting = xFeltBaseExpression(expression);
  if (resting === "curieux") return "alert";
  if (resting === "attentif") return "focus";
  if (resting === "heureux") return "bright";
  return "rest";
}

const resting = "M-5.8-5.3 Q0-0.8 5.8 5.3 M-5.8 5.3 Q0 .8 5.8-5.3";
const bright = "M-5.8-4.8 Q0-3.5 5.8 4.8 M-5.8 4.8 Q0-3.5 5.8-4.8";
const alert = "M-5.5-6.2 Q0-1 5.5 6.2 M-5.5 6.2 Q0 1 5.5-6.2";
const focused = "M-6-4 Q0 .8 6 4 M-6 4 Q0 .8 6-4";

interface Props {
  styleName: Exclude<XFeltStyle, "sky">;
  color?: string | undefined;
  mood: AvatarMood;
  expression: ExpressionId;
  wink: boolean;
  still: boolean;
}

function tintChannel(color: string | undefined, index: number) {
  const value =
    color && /^#[0-9a-f]{6}$/i.test(color) ? Number.parseInt(color.slice(index * 2 + 1, index * 2 + 3), 16) / 255 : 0.5;
  return [0.015 + value * 0.15, value * 0.48 + 0.05, value * 0.75 + 0.095, value * 0.68 + 0.29, 0.96].join(" ");
}

export function XFeltAvatarArt(props: Props) {
  const id = createUniqueId();
  const pose = () => face(props.mood, props.expression, props.wink);
  const ink = () => (props.color ? "#29202b" : eyeInk[props.styleName]);
  const eye = (right: boolean) => {
    const lid = () => pose() === "asleep" || pose() === "failed" || (right && pose() === "wink");
    const path = () =>
      lid()
        ? pose() === "failed"
          ? "M-5-1 Q0-4 5-1"
          : "M-5 0 Q0 3.1 5 0"
        : pose() === "alert"
          ? alert
          : pose() === "focus"
            ? focused
            : pose() === "bright"
              ? bright
              : resting;
    return (
      <g transform={`translate(${right ? 62.3 : 37.7} ${eyesAt[props.styleName]})`}>
        <g class="x-felt-eyes" data-eye-side={right ? "right" : "left"} data-lid={lid() ? "closed" : "open"}>
          <path
            d={path()}
            transform="translate(0 1.05)"
            stroke={ink()}
            stroke-width={lid() ? 5.4 : 8.15}
            opacity=".26"
          />
          <path d={path()} stroke={ink()} stroke-width={lid() ? 4.7 : 7.45} />
          <path d={path()} class="x-felt-eye-fill" stroke={fill} stroke-width={lid() ? 2.5 : 4.95} />
        </g>
      </g>
    );
  };
  return (
    <svg
      class="bloub-avatar-svg x-felt-avatar"
      viewBox="0 0 100 100"
      data-x-felt-style={props.styleName}
      data-x-felt-pose={pose()}
      data-x-felt-still={props.still ? "" : undefined}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`${id}-shadow`}>
          <stop stop-color="#102037" stop-opacity=".48" />
          <stop offset="100%" stop-color="#102037" stop-opacity="0" />
        </radialGradient>
        <Show when={props.color}>
          <filter id={`${id}-tint`} x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncR type="table" tableValues={tintChannel(props.color, 0)} />
              <feFuncG type="table" tableValues={tintChannel(props.color, 1)} />
              <feFuncB type="table" tableValues={tintChannel(props.color, 2)} />
            </feComponentTransfer>
          </filter>
        </Show>
      </defs>
      <ellipse cx="50" cy="89" rx="39" ry="9" fill={`url(#${id}-shadow)`} />
      <image
        href={bodies[props.styleName]}
        width="100"
        height="100"
        filter={props.color ? `url(#${id}-tint)` : undefined}
      />
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        {eye(false)}
        {eye(true)}
      </g>
    </svg>
  );
}
