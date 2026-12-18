// Request-body composition for the invite form and the Quick Play picker.
// The UI owns presentation; this module owns exactly what gets POSTed, so the
// body shape (and guest/signed-in differences) stays testable without a DOM.

import { TIME_CONTROLS, parseCustomTimeControl } from "./time-controls";

export type SideChoice = "white" | "black" | "random";

export interface CreateGameSelection {
  key: string;
  baseMinutes?: number;
  incrementSeconds?: number;
  side?: SideChoice;
  signedIn: boolean;
}

export interface CreateGameBody {
  timeControl: string;
  baseMinutes?: number;
  incrementSeconds?: number;
  side: SideChoice;
}

/** Preset list for Quick Play — Unlimited never enters a pool. (Quick-play
 * eligibility lives in time-controls.ts as the single source.) */

/**
 * Body for POST /api/games, or null when the selection is invalid (the form
 * then shows an inline error instead of submitting). Guests always send
 * `side: "white"` — side choice is a signed-in creator privilege.
 */
export function buildCreateGameBody(input: CreateGameSelection): CreateGameBody | null {
  const side: SideChoice = input.signedIn ? input.side ?? "white" : "white";
  const isPreset = TIME_CONTROLS.some((t) => t.key === input.key);
  if (isPreset) return { timeControl: input.key, side };
  if (input.key === "custom") {
    const parsed = parseCustomTimeControl(input.baseMinutes ?? 0, input.incrementSeconds ?? 0);
    if (!parsed) return null;
    return { timeControl: "custom", baseMinutes: input.baseMinutes, incrementSeconds: input.incrementSeconds, side };
  }
  return null;
}