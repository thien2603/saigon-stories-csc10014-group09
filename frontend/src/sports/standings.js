export function calculateStandings(teams, matches) {
  return calculateStandingsDetails(teams, matches).rows;
}

export function calculateStandingsDetails(teams, matches) {
  const table = new Map(
    teams.map((team) => [
      team.id,
      {
        teamId: team.id,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDifference: 0,
        points: 0,
      },
    ]),
  );

  const confirmedMatches = matches.filter((match) => match.status === 'confirmed');

  confirmedMatches
    .forEach((match) => {
      const home = table.get(match.homeTeamId);
      const away = table.get(match.awayTeamId);
      if (!home || !away || !validScore(match.homeScore) || !validScore(match.awayScore)) return;

      home.played += 1;
      away.played += 1;
      home.goalsFor += match.homeScore;
      home.goalsAgainst += match.awayScore;
      away.goalsFor += match.awayScore;
      away.goalsAgainst += match.homeScore;

      if (match.homeScore > match.awayScore) {
        home.won += 1;
        away.lost += 1;
        home.points += 3;
      } else if (match.homeScore < match.awayScore) {
        away.won += 1;
        home.lost += 1;
        away.points += 3;
      } else {
        home.drawn += 1;
        away.drawn += 1;
        home.points += 1;
        away.points += 1;
      }
    });

  const rows = [...table.values()].map((row) => ({
      ...row,
      goalDifference: row.goalsFor - row.goalsAgainst,
      fairPlayPenalty: teams.find((team) => team.id === row.teamId)?.fairPlayPenalty ?? 0,
    }));

  const pointGroups = new Map();
  rows.forEach((row) => {
    if (!pointGroups.has(row.points)) pointGroups.set(row.points, []);
    pointGroups.get(row.points).push(row);
  });
  const tieBreakDecisions = [];
  const rankedRows = [];

  [...pointGroups.entries()]
    .sort(([firstPoints], [secondPoints]) => secondPoints - firstPoints)
    .forEach(([points, group]) => {
      if (group.length === 1) {
        rankedRows.push({ ...group[0], rankingPending: false });
        return;
      }

      const teamIds = new Set(group.map((row) => row.teamId));
      const mutualMatches = confirmedMatches.filter(
        (match) => teamIds.has(match.homeTeamId) && teamIds.has(match.awayTeamId),
      );
      const expectedPairs = (group.length * (group.length - 1)) / 2;
      const confirmedPairs = new Set(mutualMatches.map(pairKey));
      const missingMutualMatches = findMissingMutualMatches(group, matches, confirmedPairs);
      const headToHeadApplied = confirmedPairs.size === expectedPairs;
      const miniTable = headToHeadApplied ? buildMiniTable(group, mutualMatches) : new Map();

      const sportingTuple = (row) => {
        const mini = miniTable.get(row.teamId) || { points: 0, goalDifference: 0, goalsFor: 0 };
        return [
          ...(headToHeadApplied ? [mini.points, mini.goalDifference, mini.goalsFor] : []),
          row.goalDifference,
          row.goalsFor,
          -row.fairPlayPenalty,
        ];
      };

      const sortedGroup = [...group].sort((first, second) => {
        const tupleResult = compareTupleDesc(sportingTuple(first), sportingTuple(second));
        if (tupleResult !== 0) return tupleResult;
        const firstTeam = teams.find((team) => team.id === first.teamId);
        const secondTeam = teams.find((team) => team.id === second.teamId);
        return firstTeam.name.localeCompare(secondTeam.name, 'vi');
      });

      sortedGroup.forEach((row) => {
        const key = JSON.stringify(sportingTuple(row));
        const rankingPending = sortedGroup.some(
          (other) => other.teamId !== row.teamId && JSON.stringify(sportingTuple(other)) === key,
        );
        rankedRows.push({ ...row, rankingPending });
      });

      tieBreakDecisions.push({
        points,
        teamIds: group.map((row) => row.teamId),
        headToHeadApplied,
        missingMutualMatches,
        appliedCriteria: [
          ...(headToHeadApplied
            ? ['head_to_head_points', 'head_to_head_goal_difference', 'head_to_head_goals_for']
            : []),
          'overall_goal_difference',
          'overall_goals_for',
          'fair_play_penalty',
        ],
      });
    });

  return {
    rows: rankedRows.map((row, index) => ({ ...row, position: index + 1 })),
    tieBreakDecisions,
    includedMatchIds: confirmedMatches.map((match) => match.id),
    excludedMatchIds: matches.filter((match) => match.status !== 'confirmed').map((match) => match.id),
  };
}

function buildMiniTable(group, matches) {
  const mini = new Map(group.map((row) => [
    row.teamId,
    { points: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0 },
  ]));

  matches.forEach((match) => {
    const home = mini.get(match.homeTeamId);
    const away = mini.get(match.awayTeamId);
    home.goalsFor += match.homeScore;
    home.goalsAgainst += match.awayScore;
    away.goalsFor += match.awayScore;
    away.goalsAgainst += match.homeScore;
    if (match.homeScore > match.awayScore) home.points += 3;
    else if (match.homeScore < match.awayScore) away.points += 3;
    else { home.points += 1; away.points += 1; }
  });
  mini.forEach((row) => { row.goalDifference = row.goalsFor - row.goalsAgainst; });
  return mini;
}

function findMissingMutualMatches(group, matches, confirmedPairs) {
  const missing = [];
  for (let first = 0; first < group.length; first += 1) {
    for (let second = first + 1; second < group.length; second += 1) {
      const firstId = group[first].teamId;
      const secondId = group[second].teamId;
      const key = [firstId, secondId].sort().join(':');
      if (confirmedPairs.has(key)) continue;
      const match = matches.find((item) => pairKey(item) === key);
      missing.push(match?.id || key);
    }
  }
  return missing;
}

function pairKey(match) {
  return [match.homeTeamId, match.awayTeamId].sort().join(':');
}

function compareTupleDesc(first, second) {
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] !== second[index]) return second[index] - first[index];
  }
  return 0;
}

function validScore(value) {
  return Number.isInteger(value) && value >= 0;
}

