export function recordMatchRevision(match, nextState, audit, now = new Date()) {
  const before = {
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    status: match.status,
  };
  const after = {
    homeScore: nextState.homeScore,
    awayScore: nextState.awayScore,
    status: nextState.status,
  };
  if (JSON.stringify(before) === JSON.stringify(after)) return null;

  const revision = {
    id: `REV-${match.id}-${now.getTime()}`,
    changedAt: now.toISOString(),
    actor: audit.actor,
    reason: audit.reason,
    from: before,
    to: after,
  };
  match.homeScore = after.homeScore;
  match.awayScore = after.awayScore;
  match.status = after.status;
  match.liveMinute = nextState.liveMinute ?? null;
  match.history ||= [];
  match.history.push(revision);
  return revision;
}

export function restoreMatchesToFrozenInput(matches, frozenInput, audit, now = new Date()) {
  const frozenByMatchId = new Map(frozenInput.map((item) => [item.matchId, item]));
  const revisions = [];
  matches.forEach((match) => {
    const frozen = frozenByMatchId.get(match.id);
    const nextState = frozen
      ? {
        homeScore: frozen.homeScore,
        awayScore: frozen.awayScore,
        status: frozen.status,
        liveMinute: null,
      }
      : {
        homeScore: 0,
        awayScore: 0,
        status: 'scheduled',
        liveMinute: null,
      };
    const revision = recordMatchRevision(match, nextState, audit, now);
    if (revision) revisions.push(revision);
  });
  return revisions;
}
