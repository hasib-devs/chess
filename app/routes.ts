import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("auth", "routes/auth/+page.tsx"),
  route("auth/google", "routes/auth/google.tsx"),
  route("auth/callback", "routes/auth/callback.tsx"),
  route("auth/logout", "routes/auth/logout.tsx"),
  route("profile", "routes/profile.tsx"),
  route("history", "routes/history.tsx"),
  route("live", "routes/live.tsx"),
  route("api/games", "routes/api/games.ts"),
  route("api/games/history", "routes/api/games.history.ts"),
  route("api/games/live", "routes/api/games.live.ts"),
  route("api/games/:id", "routes/api/games.$id.ts"),
  route("api/quickplay/join", "routes/api/quickplay/join.ts"),
  route("api/quickplay/status", "routes/api/quickplay/status.ts"),
  route("api/quickplay/cancel", "routes/api/quickplay/cancel.ts"),
  route("play", "routes/play.tsx"),
  route("challenge/:id", "routes/challenge.$id.tsx"),
  route("game/:id", "routes/game.$id.tsx"),
] satisfies RouteConfig;