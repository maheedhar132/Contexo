import { findSessionsByPrefix, getSession, listSessions, type SessionRow } from "./db.js";

export class AmbiguousSessionPrefixError extends Error {
  readonly matches: string[];
  constructor(prefix: string, matches: string[]) {
    super(
      `Ambiguous session prefix "${prefix}" matches ${matches.length} sessions: ${matches
        .slice(0, 5)
        .map((id) => id.slice(0, 12))
        .join(", ")}. Provide more characters.`,
    );
    this.name = "AmbiguousSessionPrefixError";
    this.matches = matches;
  }
}

export function resolveSessionByIdOrPrefix(idOrPrefix: string): SessionRow | undefined {
  const trimmed = idOrPrefix.trim();
  if (!trimmed) return undefined;
  const exact = getSession(trimmed);
  if (exact) return exact;
  const matches = findSessionsByPrefix(trimmed, 10);
  if (matches.length === 0) return undefined;
  if (matches.length > 1) {
    throw new AmbiguousSessionPrefixError(
      trimmed,
      matches.map((m) => m.id),
    );
  }
  return matches[0];
}

export function resolveTargetSession(
  idOrPrefix?: string,
  opts: { projectRoot?: string | null; allProjects?: boolean } = {},
): SessionRow | undefined {
  if (idOrPrefix) return resolveSessionByIdOrPrefix(idOrPrefix);
  return listSessions(1, opts)[0];
}
