/**
 * Glicko‑2 rating update (pure JS, no external deps).
 *
 * All rates are per‑pool (pool_key = "1+0", "3+0", etc.).
 *
 * Implements the standard Glicko‑2 algorithm as published in
 * "Glicko-2: A Bayesian Rating System for Chess and Other Games"
 * (Mark Glickman, 2000). Rating and RD are converted to the internal
 * Glicko‑2 scale by dividing by 173.7178.
 *
 * The public API is `updateRating` — it returns the new rating, RD, and volatility.
 */

const PI = Math.PI;
const CONVERSION_FACTOR = 173.7178;

/** g(σ) = 1 / sqrt(1 + 3σ²/π²) */
function g(sigma: number): number {
  return 1 / Math.sqrt(1 + 3 * sigma * sigma / (PI * PI));
}

/** Expected score E = 1 / (1 + exp(-g(σ_opp) * (μ - μ_opp))) */
function expectedScore(mu: number, muOpp: number, sigmaOpp: number): number {
  return 1 / (1 + Math.exp(-g(sigmaOpp) * (mu - muOpp)));
}

export interface RatingState {
  rating: number;   // Elo‑equivalent
  rd: number;       // Rating Deviation (uncertainty)
  volatility: number; // Volatility of the player
}

/**
 * Update a player’s Glicko‑2 state after a game against one opponent.
 *
 * @param current   The player’s pre‑game state
 * @param opponent  The opponent’s pre‑game state
 * @param result    1 = win, 0 = loss, 0.5 = draw (from the player’s perspective)
 * @returns         { rating, rd, volatility } post‑game state
 */
export function updateRating(
  current: RatingState,
  opponent: RatingState,
  result: number,
): RatingState {
  const tau = 0.5; // system constant (controls volatility change speed)
  const epsilon = 0.000001;

  // Step 1: Convert rating and RD to the Glicko‑2 internal scale.
  const mu = (current.rating - 1500) / CONVERSION_FACTOR;
  const phi = current.rd / CONVERSION_FACTOR;
  const sigma = current.volatility;

  const muOpp = (opponent.rating - 1500) / CONVERSION_FACTOR;
  const phiOpp = opponent.rd / CONVERSION_FACTOR;

  // Steps 2–3: Compute g(φ_opp) and the expected score E.
  const gOpp = g(phiOpp);
  const E = expectedScore(mu, muOpp, phiOpp);

  // Step 4: Compute v (the variance of the update).
  const v = 1 / (gOpp * gOpp * E * (1 - E));

  // Step 5: Compute Δ.
  const Delta = v * gOpp * (result - E);

  // Step 6: Compute the new volatility σ′ using the Illinois algorithm
  // to solve f(x) = 0 where x = ln(σ²).
  const a = Math.log(sigma * sigma);

  function f(x: number): number {
    const ex = Math.exp(x);
    const numerator = ex * (Delta * Delta - sigma * sigma - v - ex);
    const denominator = 2 * (sigma * sigma + v + ex) * (sigma * sigma + v + ex);
    return numerator / denominator - (x - a) / (tau * tau);
  }

  // Bracket the root.
  let A: number;
  let B: number;
  if (Delta * Delta > sigma * sigma + v) {
    A = Math.log(Delta * Delta - sigma * sigma - v);
    B = a;
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) k += 1;
    A = a - k * tau;
    B = a;
  }

  let fA = f(A);
  let fB = f(B);

  // Illinois iteration (regula falsi with Illinois modification).
  while (Math.abs(B - A) > epsilon) {
    const C = (A * fB - B * fA) / (fB - fA);
    const fC = f(C);

    if (fC * fB < 0) {
      A = B;
      fA = fB;
      B = C;
      fB = fC;
    } else {
      if (fC * fA < 0) {
        B = C;
        fB = fC;
      } else {
        A = C;
        fA = fC;
      }
      fA /= 2;
    }
  }

  const x = (A + B) / 2;
  const sigmaPrime = Math.exp(x / 2);

  // Step 7: Update the rating deviation φ* = sqrt(1 / (1/σ′² + 1/v)).
  const phiStar = Math.sqrt(1 / (1 / (sigmaPrime * sigmaPrime) + 1 / v));

  // Step 8: Update the rating μ′ = μ + φ*² * g(φ_opp) * (result − E).
  const muPrime = mu + phiStar * phiStar * gOpp * (result - E);

  // Step 9: Convert back to the normal scale.
  const newRating = muPrime * CONVERSION_FACTOR + 1500;
  const newRD = phiStar * CONVERSION_FACTOR;

  return {
    rating: Math.round(newRating * 100) / 100,
    rd: Math.round(newRD * 100) / 100,
    volatility: Math.round(sigmaPrime * 1000) / 1000,
  };
}

/** Convenience: create a default RatingState (used for new users). */
export function defaultRatingState(): RatingState {
  return { rating: 1500, rd: 350, volatility: 0.06 };
}
