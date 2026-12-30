import { doc, getDoc, collection, getDocs, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { sortAndNumberMatches } from './matchOrder';
import { computeStandings } from './standings';

async function fetchPlayersByTeamIds(teamIds: string[]): Promise<Map<string, any[]>> {
  const map = new Map<string, any[]>();
  if (teamIds.length === 0) return map;

  const snaps = await Promise.all(
    teamIds.map((teamId) =>
      getDocs(query(collection(db, 'players'), where('teamId', '==', teamId)))
    )
  );

  snaps.forEach((snap) => {
    snap.docs.forEach((p) => {
      const data = { id: p.id, ...(p.data() as any) };
      const list = map.get(data.teamId) || [];
      list.push(data);
      map.set(data.teamId, list);
    });
  });

  return map;
}

export async function exportTournamentToSheets(tournamentId: string, accessToken: string) {
  // Fetch independent top-level documents in parallel
  const [tournamentDoc, teamsSnap, matchesSnap] = await Promise.all([
    getDoc(doc(db, 'tournaments', tournamentId)),
    getDocs(query(collection(db, 'teams'), where('tournamentId', '==', tournamentId))),
    getDocs(query(collection(db, 'matches'), where('tournamentId', '==', tournamentId))),
  ]);

  if (!tournamentDoc.exists()) throw new Error('Tournament not found');
  const tournament = tournamentDoc.data();

  const teams = teamsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
  const matches = sortAndNumberMatches(matchesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));

  // Fetch all players via chunked parallel queries instead of N+1 per team
  const playersByTeam = await fetchPlayersByTeamIds(teams.map((t) => t.id));
  const teamsWithPlayers = teams.map((t) => ({
    ...t,
    fullPlayers: playersByTeam.get(t.id) || [],
  }));

  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title: `Tournament Stats: ${tournament.name}`,
      },
      sheets: [
        { properties: { title: 'Teams' } },
        { properties: { title: 'Matches' } },
        { properties: { title: 'Player Stats' } },
      ],
    }),
  });

  if (!createRes.ok) {
    const error = await createRes.json();
    throw new Error('Failed to create spreadsheet: ' + error.error?.message);
  }

  const sheetData = await createRes.json();
  const spreadsheetId = sheetData.spreadsheetId;
  const sheetUrl = sheetData.spreadsheetUrl;
  const teamsSheetId = sheetData.sheets[0].properties.sheetId;
  const matchesSheetId = sheetData.sheets[1].properties.sheetId;
  const playersSheetId = sheetData.sheets[2].properties.sheetId;

  const standings = computeStandings(teamsWithPlayers, matches);
  const teamsRows: any[][] = [['Team', 'Played', 'Won', 'Lost', 'Tied', 'Points', 'Net Run Rate']];
  standings.forEach((s) => {
    teamsRows.push([
      s.name,
      s.played,
      s.won,
      s.lost,
      s.tied,
      s.points,
      Number(s.nrr.toFixed(3)),
    ]);
  });

  const matchesRows: any[][] = [
    ['Match', 'Team A', 'Team B', 'Date', 'Time', 'Venue', 'Status', 'Team A Score', 'Team B Score', 'Result'],
  ];
  matches.forEach((m) => {
    const scoreA = m.score?.teamA;
    const scoreB = m.score?.teamB;
    const statusLabel =
      m.status === 'completed'
        ? 'Completed'
        : m.status === 'live'
          ? 'Live'
          : m.status === 'innings_completed'
            ? 'Innings break'
            : 'Scheduled';
    const result =
      m.status !== 'completed'
        ? ''
        : m.winnerId === 'tie'
          ? 'Tie'
          : m.winnerId === m.teamAId
            ? `${m.teamAName || 'Team A'} won`
            : m.winnerId === m.teamBId
              ? `${m.teamBName || 'Team B'} won`
              : '';
    matchesRows.push([
      m.matchLabel,
      m.teamAName || 'Team A',
      m.teamBName || 'Team B',
      m.matchDate || '',
      m.matchTime || '',
      m.venue || '',
      statusLabel,
      m.status === 'scheduled' ? '' : `${scoreA?.runs ?? 0}/${scoreA?.wickets ?? 0} (${scoreA?.overs ?? 0})`,
      m.status === 'scheduled' ? '' : `${scoreB?.runs ?? 0}/${scoreB?.wickets ?? 0} (${scoreB?.overs ?? 0})`,
      result,
    ]);
  });

  const playersRows = [
    ['Player', 'Team', 'Role', 'Matches', 'Runs', 'Highest Score', 'Batting Avg', 'Wickets', 'Bowling Avg', 'Economy'],
  ];
  teamsWithPlayers.forEach((t) => {
    (t.fullPlayers || []).forEach((p: any) => {
      playersRows.push([
        p.name,
        t.name,
        p.role,
        p.matchesPlayed || 0,
        p.totalRuns || 0,
        p.highestScore || 0,
        p.battingAverage || 0,
        p.totalWickets || 0,
        p.bowlingAverage || 0,
        p.economyRate || 0,
      ]);
    });
  });

  const getHeaderFormat = (sheetId: number) => ({
    repeatCell: {
      range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.96, green: 0.62, blue: 0.043 }, // #f59e0b amber brand
          textFormat: {
            bold: true,
            foregroundColor: { red: 0.07, green: 0.08, blue: 0.11 },
            fontSize: 12,
          },
          horizontalAlignment: 'CENTER',
          verticalAlignment: 'MIDDLE',
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
    },
  });

  const getBodyFormat = (sheetId: number) => ({
    repeatCell: {
      range: { sheetId, startRowIndex: 1 },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.067, green: 0.082, blue: 0.114 },
          textFormat: {
            foregroundColor: { red: 0.945, green: 0.96, blue: 0.976 },
            fontSize: 10,
          },
          horizontalAlignment: 'CENTER',
          verticalAlignment: 'MIDDLE',
          borders: {
            top: { style: 'SOLID', color: { red: 0.14, green: 0.16, blue: 0.21 } },
            bottom: { style: 'SOLID', color: { red: 0.14, green: 0.16, blue: 0.21 } },
            left: { style: 'SOLID', color: { red: 0.14, green: 0.16, blue: 0.21 } },
            right: { style: 'SOLID', color: { red: 0.14, green: 0.16, blue: 0.21 } },
          },
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,borders)',
    },
  });

  const requests: any[] = [];
  [teamsSheetId, matchesSheetId, playersSheetId].forEach((sheetId) => {
    requests.push(getHeaderFormat(sheetId));
    requests.push(getBodyFormat(sheetId));
    requests.push({
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: 0,
          endIndex: 12,
        },
      },
    });
  });

  const updateRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: [
        { range: "'Teams'!A1", values: teamsRows },
        { range: "'Matches'!A1", values: matchesRows },
        { range: "'Player Stats'!A1", values: playersRows },
      ],
    }),
  });

  if (!updateRes.ok) {
    throw new Error('Failed to update spreadsheet cells');
  }

  const formatRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!formatRes.ok) {
    console.error('Failed to apply spreadsheet formatting', await formatRes.json());
  }

  return sheetUrl;
}
