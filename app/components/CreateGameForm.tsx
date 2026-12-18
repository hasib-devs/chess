// app/components/CreateGameForm.tsx
import { useState } from "react";
import { useNavigation } from "react-router";
import { TIME_CONTROLS } from "../lib/time-controls";
import {
  buildCreateGameBody,
  type SideChoice,
} from "../lib/create-game-request";
import { writePlayerId } from "../lib/game-seat";
import type { SessionUser } from "./AuthButton";

interface CreateGameFormProps {
  user?: SessionUser | null;
}

const cardBase =
  "py-3 px-2 text-sm font-medium rounded-lg border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const cardIdle =
  "bg-white dark:bg-gray-700 border-gray-200 dark:border-gray-600 text-gray-800 dark:text-gray-200 hover:border-blue-400";
const cardActive = "bg-blue-600 border-blue-600 text-white";

export function CreateGameForm({ user }: CreateGameFormProps) {
  const signedIn = Boolean(user);
  const [key, setKey] = useState("10+0");
  const [baseMinutes, setBaseMinutes] = useState(7);
  const [incrementSeconds, setIncrementSeconds] = useState(0);
  const [side, setSide] = useState<SideChoice>("random");
  const [error, setError] = useState("");
  const navigation = useNavigation();

  const body = buildCreateGameBody({
    key,
    baseMinutes,
    incrementSeconds,
    side,
    signedIn,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body) {
      setError("Pick 1–60 minutes and 0–60 seconds.");
      return;
    }
    setError("");
    let res: Response;
    try {
      res = await fetch("/api/games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      setError("Could not reach the server — try again.");
      return;
    }
    const data = (await res.json().catch(() => ({}))) as {
      gameId?: string;
      whitePlayerId?: string;
      blackPlayerId?: string;
      yourColor?: "w" | "b";
      error?: string;
    };
    if (!res.ok || !data.gameId || !data.whitePlayerId || !data.blackPlayerId) {
      setError(data.error ?? "Could not create the game — try again.");
      return;
    }
    // The sessionStorage handle must be the creator's own seat, not white's,
    // and it is scoped to this game so it can never seat on another.
    const handle =
      data.yourColor === "b" ? data.blackPlayerId : data.whitePlayerId;
    writePlayerId(data.gameId, handle);
    window.location.href = `/challenge/${data.gameId}`;
  };

  return (
    <section className="w-full max-w-md mx-auto bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8">
      <div>
        <h1 className="text-3xl font-bold text-center mb-2 text-gray-900 dark:text-white">
          Challenge a friend
        </h1>
        <p className="text-center text-sm text-gray-500 dark:text-gray-400 mb-8">
          Pick a time control, share the link, and play.
        </p>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Time control
            </span>
            <div className="grid grid-cols-3 gap-2">
              {TIME_CONTROLS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={key === t.key}
                  onClick={() => setKey(t.key)}
                  className={`${cardBase} ${key === t.key ? cardActive : cardIdle}`}
                >
                  {t.label}
                </button>
              ))}
              <button
                type="button"
                aria-pressed={key === "custom"}
                onClick={() => setKey("custom")}
                className={`${cardBase} ${key === "custom" ? cardActive : cardIdle}`}
              >
                Custom
              </button>
            </div>
          </div>

          {key === "custom" && (
            <div className="flex gap-3">
              <label className="flex-1 text-sm text-gray-700 dark:text-gray-300">
                Minutes
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={baseMinutes}
                  onChange={(e) => setBaseMinutes(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                />
              </label>
              <label className="flex-1 text-sm text-gray-700 dark:text-gray-300">
                Increment (s)
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={incrementSeconds}
                  onChange={(e) => setIncrementSeconds(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                />
              </label>
            </div>
          )}

          {signedIn && (
            <div>
              <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Your side
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(["white", "random", "black"] as SideChoice[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={side === s}
                    onClick={() => setSide(s)}
                    className={`${cardBase} capitalize ${side === s ? cardActive : cardIdle}`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {key === "custom" && !body && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              Pick 1–60 minutes and 0–60 seconds.
            </p>
          )}

          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={!body || navigation.state === "submitting"}
            className="w-full py-3 px-4 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-gray-800 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {navigation.state === "submitting" ? "Creating..." : "Create game"}
          </button>
        </form>
        <p className="mt-6 text-center text-sm text-gray-600 dark:text-gray-400">
          {signedIn
            ? "Share the game link with a friend to play."
            : "Sign in to choose your side. Share the game link with a friend to play."}
        </p>
      </div>
    </section>
  );
}
