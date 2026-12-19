import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { doc, getDoc, collection, getDocs, query, where } from "firebase/firestore";
import { db } from "./firebase";
import { sortAndNumberMatches } from "./matchOrder";

async function fetchPlayersByTeamIds(teamIds: string[]): Promise<Map<string, any[]>> {
  const map = new Map<string, any[]>();
  if (teamIds.length === 0) return map;

  const chunks: string[][] = [];
  for (let i = 0; i < teamIds.length; i += 10) {
    chunks.push(teamIds.slice(i, i + 10));
  }

  const snaps = await Promise.all(
    chunks.map((chunk) =>
      getDocs(query(collection(db, "players"), where("teamId", "in", chunk)))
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

export async function exportTournamentToPDF(tournamentId: string) {
  // Fetch independent top-level documents in parallel
  const [tournamentDoc, teamsSnap, matchesSnap] = await Promise.all([
    getDoc(doc(db, "tournaments", tournamentId)),
    getDocs(query(collection(db, "teams"), where("tournamentId", "==", tournamentId))),
    getDocs(query(collection(db, "matches"), where("tournamentId", "==", tournamentId))),
  ]);

  if (!tournamentDoc.exists()) throw new Error("Tournament not found");
  const tournament = tournamentDoc.data();

  const teams = teamsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
  const rawMatches = matchesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
  const matches = sortAndNumberMatches(rawMatches);

  // Fetch all players via chunked parallel queries instead of N+1 per team
  const playersByTeam = await fetchPlayersByTeamIds(teams.map((t) => t.id));

  const teamsWithPlayers = teams.map((t) => {
    t.fullPlayers = playersByTeam.get(t.id) || [];

    const teamMatches = matches.filter(
      (m) =>
        m.status === "completed" &&
        (m.teamAId === t.id || m.teamBId === t.id)
    );
    const won = teamMatches.filter((m) => m.winnerId === t.id).length;
    const lost = teamMatches.filter(
      (m) => m.winnerId && m.winnerId !== t.id && m.winnerId !== "tie"
    ).length;
    const tied = teamMatches.filter((m) => m.winnerId === "tie").length;

    let totalRunsScored = 0;
    let totalOversFaced = 0;
    let totalRunsConceded = 0;
    let totalOversBowled = 0;

    teamMatches.forEach((m) => {
      const isTeamA = m.teamAId === t.id;
      const ownScore = isTeamA ? m.score.teamA : m.score.teamB;
      const oppScore = isTeamA ? m.score.teamB : m.score.teamA;
      const maxOvers = m.maxOvers || 20;

      totalRunsScored += ownScore?.runs || 0;
      totalRunsConceded += oppScore?.runs || 0;

      if (ownScore?.wickets >= 10) {
        totalOversFaced += maxOvers;
      } else {
        totalOversFaced +=
          Math.floor(ownScore?.overs || 0) + (((ownScore?.overs || 0) % 1) * 10) / 6;
      }

      if (oppScore?.wickets >= 10) {
        totalOversBowled += maxOvers;
      } else {
        totalOversBowled +=
          Math.floor(oppScore?.overs || 0) + (((oppScore?.overs || 0) % 1) * 10) / 6;
      }
    });

    const nrrValue =
      totalOversFaced > 0 && totalOversBowled > 0
        ? totalRunsScored / totalOversFaced - totalRunsConceded / totalOversBowled
        : 0;

    t.standings = {
      played: teamMatches.length,
      won,
      lost,
      tied,
      points: won * 2 + tied * 1,
      nrr: nrrValue,
    };

    return t;
  });

  const docPdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
  });

  const pageWidth = docPdf.internal.pageSize.getWidth();

  // Header
  docPdf.setFillColor(245, 158, 11); // Amber-500 brand color
  docPdf.rect(0, 0, pageWidth, 40, "F");

  docPdf.setTextColor(17, 21, 29);
  docPdf.setFontSize(22);
  docPdf.setFont("helvetica", "bold");
  docPdf.text("Tournament Scorecard", pageWidth / 2, 19, { align: "center" });

  docPdf.setFontSize(12);
  docPdf.setFont("helvetica", "normal");
  docPdf.text(String(tournament.name || ""), pageWidth / 2, 29, { align: "center" });

  let yOffset = 50;

  docPdf.setTextColor(0, 0, 0);
  docPdf.setFontSize(15);
  docPdf.setFont("helvetica", "bold");
  docPdf.text("Standings", 14, yOffset);
  yOffset += 5;

  teamsWithPlayers.sort((a, b) => {
    if (a.standings.points !== b.standings.points) {
      return b.standings.points - a.standings.points;
    }
    return b.standings.nrr - a.standings.nrr;
  });

  const teamHeaders = [["Team", "Played", "Won", "Lost", "Points", "Net Run Rate"]];
  const teamData = teamsWithPlayers.map((t) => [
    t.name,
    t.standings.played || 0,
    t.standings.won || 0,
    t.standings.lost || 0,
    t.standings.points || 0,
    t.standings.nrr.toFixed(3),
  ]);

  autoTable(docPdf, {
    startY: yOffset,
    head: teamHeaders,
    body: teamData,
    theme: "striped",
    headStyles: { fillColor: [22, 27, 38], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [241, 245, 249] },
    margin: { top: 10, right: 14, bottom: 10, left: 14 },
  });

  yOffset = (docPdf as any).lastAutoTable.finalY + 15;

  docPdf.setFontSize(15);
  docPdf.setFont("helvetica", "bold");
  docPdf.text("Player Statistics", 14, yOffset);
  yOffset += 5;

  const playerHeaders = [["Player", "Team", "Runs", "Avg", "Wickets", "Econ"]];
  const playerData: any[] = [];

  teamsWithPlayers.forEach((t) => {
    (t.fullPlayers || []).forEach((p: any) => {
      playerData.push([
        p.name,
        t.shortName || t.name,
        p.totalRuns || 0,
        (p.battingAverage || 0).toFixed(1),
        p.totalWickets || 0,
        (p.economyRate || 0).toFixed(1),
      ]);
    });
  });

  autoTable(docPdf, {
    startY: yOffset,
    head: playerHeaders,
    body: playerData,
    theme: "striped",
    headStyles: { fillColor: [245, 158, 11], textColor: [17, 21, 29] },
    alternateRowStyles: { fillColor: [241, 245, 249] },
    margin: { top: 10, right: 14, bottom: 10, left: 14 },
  });

  yOffset = (docPdf as any).lastAutoTable.finalY + 15;

  if (matches.length > 0) {
    if (yOffset > docPdf.internal.pageSize.getHeight() - 40) {
      docPdf.addPage();
      yOffset = 20;
    }

    docPdf.setFontSize(15);
    docPdf.setFont("helvetica", "bold");
    docPdf.text("Matches", 14, yOffset);
    yOffset += 5;

    const matchHeaders = [["Match", "Teams", "Date", "Status", "Score"]];
    const matchData = matches.map((m) => {
      const scoreA = m.score?.teamA;
      const scoreB = m.score?.teamB;
      const scoreText =
        m.status === "scheduled"
          ? "—"
          : `${scoreA?.runs ?? 0}/${scoreA?.wickets ?? 0} (${scoreA?.overs ?? 0}) vs ${scoreB?.runs ?? 0}/${scoreB?.wickets ?? 0} (${scoreB?.overs ?? 0})`;
      const statusLabel =
        m.status === "completed"
          ? "Completed"
          : m.status === "live"
            ? "Live"
            : m.status === "innings_completed"
              ? "Innings break"
              : "Scheduled";
      const dateLabel = [m.matchDate || "", m.matchTime || ""].filter(Boolean).join(" ") || "Date not set";
      return [
        m.matchLabel,
        `${m.teamAName || "Team A"} vs ${m.teamBName || "Team B"}`,
        dateLabel,
        statusLabel,
        scoreText,
      ];
    });

    autoTable(docPdf, {
      startY: yOffset,
      head: matchHeaders,
      body: matchData,
      theme: "striped",
      headStyles: { fillColor: [22, 27, 38], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [241, 245, 249] },
      margin: { top: 10, right: 14, bottom: 10, left: 14 },
    });
  }

  docPdf.save(`Scorecard_${String(tournament.name || "tournament").replace(/\s+/g, "_")}.pdf`);
}
