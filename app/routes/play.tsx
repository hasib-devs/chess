// GET /play — Quick Play entry page. Guests are redirected to sign-in; authed
// users pick a time control, then this page becomes the "Searching…" waiting
// screen (polling /api/quickplay/status) until the MatchQueue pairs them.
// Every non-matched outcome ends the search with a message instead of hanging.
import { useEffect, useRef, useState } from "react"
import { redirect, useLoaderData } from "react-router"
import { env } from "cloudflare:workers"
import type { Route } from "./+types/play"
import { getSessionFromCookie, verifySession } from "../lib/auth"
import { classifyJoin, classifyStatus, type MatchPayload, type QueuePayload } from "../lib/quickplay"
import { TIME_CONTROLS, isQuickPlayEligible } from "../lib/time-controls"
import { matchQueueStub } from "../lib/match-queue"
import { writePlayerId } from "../lib/game-seat"

const POLL_MS = 1500
const CANCEL_FAILED = "Cancel failed — you may still be queued; refresh to check."

export async function loader({ request }: Route.LoaderArgs) {
  const token = getSessionFromCookie(request.headers.get("Cookie"))
  if (token) {
    try {
      const payload = await verifySession(token, env.AUTH_SECRET)
      const user = { sub: payload.sub, email: payload.email, name: payload.name, avatar: payload.avatar }
      // A live match from an earlier search (e.g. the page was reloaded) sends
      // the player straight back into their game instead of showing the picker.
      const match = await liveMatch(Number(payload.sub))
      return { user, match }
    } catch {
      // expired or tampered token — fall through to the sign-in redirect
    }
  }
  throw redirect(`/auth/google?redirect=${encodeURIComponent("/play")}`)
}

/** Best-effort: a status lookup failure still leaves the picker usable. */
async function liveMatch(userId: number): Promise<MatchPayload | null> {
  try {
    const res = await matchQueueStub(env).fetch("https://internal/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    })
    const data = (await res.json()) as QueuePayload
    return data.status === "matched" && data.gameId && data.yourPlayerId
      ? { gameId: data.gameId, yourPlayerId: data.yourPlayerId }
      : null
  } catch {
    return null
  }
}

export default function Play() {
  const { user, match } = useLoaderData<typeof loader>()
  const [view, setView] = useState<"picker" | "searching">("picker")
  const [message, setMessage] = useState("")
  const [waitTimeMs, setWaitTimeMs] = useState(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const entered = useRef(false)

  useEffect(() => {
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [])

  // Loader found a live match (e.g. the page was reloaded mid-search) —
  // go straight back into the game instead of showing the picker.
  useEffect(() => {
    if (match && !entered.current) {
      entered.current = true
      enterGame(match)
    }
  }, [match])

  const stopPolling = () => {
    if (timer.current) {
      clearInterval(timer.current)
      timer.current = null
    }
  }

  const enterGame = (match: MatchPayload) => {
    stopPolling()
    writePlayerId(match.gameId, match.yourPlayerId)
    window.location.href = `/game/${match.gameId}`
  }

  const stopSearching = (reason: string) => {
    stopPolling()
    setMessage(reason)
    setView("picker")
  }

  // JSON body on 2xx, null otherwise — the classifier handles the rest
  const readJson = async (res: Response): Promise<QueuePayload | null> =>
    res.ok ? ((await res.json().catch(() => null)) as QueuePayload | null) : null

  const poll = async () => {
    try {
      const res = await fetch("/api/quickplay/status")
      const outcome = classifyStatus(res.status, await readJson(res))
      if (outcome.kind === "matched") enterGame(outcome)
      else if (outcome.kind === "stop") stopSearching(outcome.message)
      else if (outcome.kind === "retry") setWaitTimeMs(outcome.waitTimeMs)
      // "retry" — keep polling
    } catch {
      // transient network error — keep polling
    }
  }

  const join = async (timeControl: string) => {
    setMessage("")
    try {
      const res = await fetch("/api/quickplay/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timeControl }),
      })
      const outcome = classifyJoin(res.status, await readJson(res))
      if (outcome.kind === "matched") return enterGame(outcome)
      if (outcome.kind === "stop") return stopSearching(outcome.message)
      setView("searching")
      setWaitTimeMs(0)
      timer.current = setInterval(poll, POLL_MS)
    } catch {
      stopSearching("Could not start the search — try again.")
    }
  }

  const cancel = async () => {
    stopPolling()
    try {
      const res = await fetch("/api/quickplay/cancel", { method: "POST" })
      if (!res.ok) setMessage(CANCEL_FAILED)
    } catch {
      setMessage(CANCEL_FAILED)
    }
    setView("picker")
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
      <div className="w-full max-w-sm bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 text-center">
        <h1 className="text-2xl font-bold mb-2 text-gray-900 dark:text-white">Quick Play</h1>
        <p className="mb-6 text-sm text-gray-500 dark:text-gray-400">Signed in as {user.name}</p>

        {view === "picker" ? (
          <>
            <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
              Pick a time control and we&apos;ll pair you with another signed-in player.
            </p>
            {message ? (
              <p className="mb-4 text-sm text-red-600 dark:text-red-400">{message}</p>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              {TIME_CONTROLS.filter((t) => isQuickPlayEligible(t.key)).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => join(t.key)}
                  className="w-full py-2 px-4 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700"
                >
                  {t.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <p className="mb-2 text-sm text-gray-600 dark:text-gray-400">
              Searching for an opponent&hellip;
            </p>
            <p className="mb-4 text-sm text-gray-900 dark:text-white font-medium">
              Waiting {Math.floor(waitTimeMs / 1000)}s
            </p>
            <div className="mb-6 flex justify-center" aria-label="Searching for an opponent">
              <span className="animate-pulse h-3 w-3 rounded-full bg-blue-600" />
            </div>
            <button
              type="button"
              onClick={cancel}
              className="text-sm text-gray-500 dark:text-gray-400 hover:underline"
            >
              Cancel
            </button>
          </>
        )}
      </div>
    </main>
  )
}