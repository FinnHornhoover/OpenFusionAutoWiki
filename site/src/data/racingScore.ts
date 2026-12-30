export interface RacingScoreCoefficients {
  maxScore: number;
  podCount: number;
  podFactor: number;
  scaleFactor: number;
  timeFactor: number;
  timeLimitSeconds: number;
}

export function racingScoreFloat(
  coefficients: RacingScoreCoefficients,
  pods: number,
  elapsedSeconds: number,
): number {
  return Math.exp(
    (coefficients.podFactor * pods) / coefficients.podCount
    - (coefficients.timeFactor * elapsedSeconds) / coefficients.timeLimitSeconds
    + coefficients.scaleFactor,
  );
}

export function racingScoreUncapped(
  coefficients: RacingScoreCoefficients,
  pods: number,
  elapsedSeconds: number,
): number {
  return Math.trunc(racingScoreFloat(coefficients, pods, elapsedSeconds));
}

export function racingScore(
  coefficients: RacingScoreCoefficients,
  pods: number,
  elapsedSeconds: number,
): number {
  const rawScore = racingScoreUncapped(coefficients, pods, elapsedSeconds);

  return coefficients.maxScore > 0
    ? Math.min(rawScore, coefficients.maxScore)
    : rawScore;
}

/** Latest whole-second finish that still reaches the requested capped score. */
export function latestRacingTimeForScore(coefficients: RacingScoreCoefficients, pods: number, minimumScore: number): number | null {
  if (!Number.isFinite(minimumScore) || coefficients.podCount <= 0 || !Number.isSafeInteger(coefficients.timeLimitSeconds) || coefficients.timeLimitSeconds <= 0 || coefficients.timeFactor < 0 || racingScore(coefficients, pods, 0) < minimumScore) return null;
  let low = 0, high = coefficients.timeLimitSeconds;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (racingScore(coefficients, pods, middle) >= minimumScore) low = middle;
    else high = middle - 1;
  }
  return low;
}
