// app/lib/sounds.ts
// Move sounds synthesized with Web Audio — no binary assets, no dependencies.
// One lazy AudioContext, created on first play (browser autoplay rules require
// a user gesture, which playing a move always is). Safe on the server and in
// environments without AudioContext.
export type SoundName = "move" | "capture" | "check" | "gameEnd";

const TICKS: Record<SoundName, { freq: number; dur: number; type: OscillatorType }> = {
  move: { freq: 320, dur: 0.07, type: "triangle" },
  capture: { freq: 200, dur: 0.12, type: "square" },
  check: { freq: 520, dur: 0.15, type: "sine" },
  gameEnd: { freq: 440, dur: 0.4, type: "sine" },
};

let ctx: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  return ctx;
}

/** Play a tick; no-op when muted or when audio is unavailable. */
export function playSound(name: SoundName, muted: boolean): void {
  if (muted) return;
  const ac = audioContext();
  if (!ac) return;
  if (ac.state === "suspended") void ac.resume();
  const { freq, dur, type } = TICKS[name];
  const now = ac.currentTime;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.15, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start(now);
  osc.stop(now + dur);
}