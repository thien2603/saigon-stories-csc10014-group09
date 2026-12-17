import { calculateStandingsDetails } from './standings.js';

export function createStandingsSnapshot({ label, note, teams, matches, publishedAt = new Date(), publication = {} }) {
  const calculation = calculateStandingsDetails(teams, matches);
  const timestamp = publishedAt instanceof Date ? publishedAt.toISOString() : publishedAt;
  const frozenInput = matches.map((match) => ({
    matchId: match.id,
    revisionId: match.history?.at(-1)?.id || null,
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    status: match.status,
  }));
  const snapshot = {
    id: `PUB-${timestamp.replace(/\D/g, '').slice(0, 17)}`,
    version: 1,
    label,
    note,
    publishedAt: timestamp,
    ruleset: 'RULE-3-1-0-H2H-V1',
    rows: structuredClone(calculation.rows),
    tieBreakDecisions: structuredClone(calculation.tieBreakDecisions),
    includedMatchIds: calculation.includedMatchIds,
    excludedMatches: matches
      .filter((match) => match.status !== 'confirmed')
      .map((match) => ({ matchId: match.id, status: match.status })),
    frozenInput,
    publication: structuredClone(publication),
  };
  return deepFreeze({ ...snapshot, checksum: checksum(snapshot) });
}

export function compareStandings(currentRows, publishedRows) {
  return publishedRows.map((published) => {
    const current = currentRows.find((row) => row.teamId === published.teamId);
    return {
      teamId: published.teamId,
      publishedPosition: published.position,
      currentPosition: current?.position ?? null,
      positionChange: current ? published.position - current.position : null,
      publishedPoints: published.points,
      currentPoints: current?.points ?? null,
      pointsChange: current ? current.points - published.points : null,
    };
  });
}

function checksum(value) {
  const input = JSON.stringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}
