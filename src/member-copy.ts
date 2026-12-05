/** Human output uses member vocabulary. JSON identifiers stay stable. */
export function memberCopy(value: string): string {
  return value
    .replace(/\b(?:legacy\s+)?Celeste(?:\s+court)?\b/gi, 'legacy Disputes')
    .replace(/\b(?:Honey\/)?Kleros(?:\s+court)?\b/gi, 'Disputes')
    .replace(/\b(?:jurors|juries)\b/gi, 'Keepers')
    .replace(/\b(?:juror|jury)\b/gi, 'Keeper')
    .replace(/\bcourts?\b/gi, 'Disputes');
}
