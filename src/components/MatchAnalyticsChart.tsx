import React, { useState, useMemo } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
  Cell,
  LabelList,
} from "recharts";
import { TrendingUp, Award, Shield, AlertCircle } from "lucide-react";
import MeasuredChartContainer from "./MeasuredChartContainer";
import { pluralize } from "@/src/lib/ballStats";

interface Ball {
  innings: number;
  over?: number;
  runs: number;
  extra?: number;
  isWicket: boolean;
  wicketType?: string;
  strikerName?: string;
  bowlerName?: string;
}

interface Match {
  teamAName: string;
  teamBName: string;
  score: {
    teamA: { runs: number; wickets: number; overs: number };
    teamB: { runs: number; wickets: number; overs: number };
  };
}

interface MatchAnalyticsChartProps {
  balls: Ball[];
  match: Match;
}

export default function MatchAnalyticsChart({ balls, match }: MatchAnalyticsChartProps) {
  const [chartMode, setChartMode] = useState<"over" | "cumulative">("over");

  const analytics = useMemo(() => {
    const inn1Balls = (balls || []).filter((b) => b.innings === 1);
    const inn2Balls = (balls || []).filter((b) => b.innings === 2);

    const getOversData = (innBalls: Ball[]) => {
      const oversMap: Record<number, { runs: number; wickets: number; balls: Ball[] }> = {};
      innBalls.forEach((ball, idx) => {
        const overNum = ball.over !== undefined ? ball.over : Math.floor(idx / 6);
        if (!oversMap[overNum]) {
          oversMap[overNum] = { runs: 0, wickets: 0, balls: [] };
        }
        oversMap[overNum].runs += (ball.runs || 0) + (ball.extra || 0);
        if (ball.isWicket) {
          oversMap[overNum].wickets += 1;
        }
        oversMap[overNum].balls.push(ball);
      });
      return oversMap;
    };

    const inn1Overs = getOversData(inn1Balls);
    const inn2Overs = getOversData(inn2Balls);
    const maxOver = Math.max(
      ...Object.keys(inn1Overs).map(Number),
      ...Object.keys(inn2Overs).map(Number),
      0
    );

    const chartData: any[] = [];
    let teamACumulative = 0;
    let teamBCumulative = 0;

    for (let i = 0; i <= maxOver; i++) {
      const inn1Over = inn1Overs[i];
      const inn2Over = inn2Overs[i];

      const teamARuns = inn1Over !== undefined ? inn1Over.runs : inn1Balls.length > 0 && i < Object.keys(inn1Overs).length ? 0 : null;
      const teamAWickets = inn1Over !== undefined ? inn1Over.wickets : inn1Balls.length > 0 && i < Object.keys(inn1Overs).length ? 0 : null;
      if (inn1Over) teamACumulative += inn1Over.runs;

      const teamBRuns = inn2Over !== undefined ? inn2Over.runs : inn2Balls.length > 0 && i < Object.keys(inn2Overs).length ? 0 : null;
      const teamBWickets = inn2Over !== undefined ? inn2Over.wickets : inn2Balls.length > 0 && i < Object.keys(inn2Overs).length ? 0 : null;
      if (inn2Over) teamBCumulative += inn2Over.runs;

      chartData.push({
        overIndex: i,
        overNumber: i + 1,
        overLabel: `Over ${i + 1}`,
        teamARuns: teamARuns !== null ? teamARuns : undefined,
        teamAWickets: teamAWickets !== null ? teamAWickets : undefined,
        teamACumulative: inn1Balls.length > 0 && i < Object.keys(inn1Overs).length ? teamACumulative : undefined,
        teamBRuns: teamBRuns !== null ? teamBRuns : undefined,
        teamBWickets: teamBWickets !== null ? teamBWickets : undefined,
        teamBCumulative: inn2Balls.length > 0 && i < Object.keys(inn2Overs).length ? teamBCumulative : undefined,
      });
    }

    const maxOverScoreTeamA = Math.max(...Object.values(inn1Overs).map((o) => o.runs), 0);
    const maxOverScoreTeamB = Math.max(...Object.values(inn2Overs).map((o) => o.runs), 0);
    const topOverTeamA = Object.keys(inn1Overs).find((k) => inn1Overs[Number(k)].runs === maxOverScoreTeamA);
    const topOverTeamB = Object.keys(inn2Overs).find((k) => inn2Overs[Number(k)].runs === maxOverScoreTeamB);

    let maxBestOverRuns = 0;
    let bestOverInfo: { overIndex: number; teamKey: "teamA" | "teamB" } | null = null;
    chartData.forEach((entry) => {
      if (entry.teamARuns !== undefined && entry.teamARuns > maxBestOverRuns) {
        maxBestOverRuns = entry.teamARuns;
        bestOverInfo = { overIndex: entry.overIndex, teamKey: "teamA" };
      }
      if (entry.teamBRuns !== undefined && entry.teamBRuns > maxBestOverRuns) {
        maxBestOverRuns = entry.teamBRuns;
        bestOverInfo = { overIndex: entry.overIndex, teamKey: "teamB" };
      }
    });

    return { inn1Balls, inn2Balls, chartData, maxOverScoreTeamA, maxOverScoreTeamB, topOverTeamA, topOverTeamB, bestOverInfo };
  }, [balls]);

  if (!balls || balls.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-10 bg-bg-secondary border border-dashed border-border-strong rounded-xl text-center">
        <AlertCircle size={36} className="text-text-dim mb-3" aria-hidden="true" />
        <h4 className="text-sm font-semibold text-text-primary mb-1">No stats yet</h4>
        <p className="text-xs text-text-dim max-w-sm">
          Run progression and wicket charts will appear once deliveries are recorded.
        </p>
      </div>
    );
  }

  const { inn1Balls, inn2Balls, chartData, maxOverScoreTeamA, maxOverScoreTeamB, topOverTeamA, topOverTeamB, bestOverInfo } = analytics;

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-bg-secondary border border-border-strong p-3.5 rounded-lg shadow-xl">
          <p className="text-xs font-semibold text-text-secondary mb-2">Over {label}</p>
          <div className="space-y-2">
            {payload.some((p: any) => p.dataKey === "teamARuns" || p.dataKey === "teamACumulative") && (
              <div className="flex items-center justify-between gap-6 min-w-[160px]">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-brand" />
                  <span className="text-xs font-medium text-text-primary max-w-[110px] truncate">
                    {match.teamAName}
                  </span>
                </div>
                <div className="text-right tabular-nums">
                  <span className="text-xs font-semibold text-amber-300">
                    {chartMode === "over"
                      ? pluralize(payload.find((p: any) => p.dataKey === "teamARuns")?.value || 0, "run")
                      : `${payload.find((p: any) => p.dataKey === "teamACumulative")?.value || 0} total`}
                  </span>
                  {chartMode === "over" && (
                    <span className="text-xs text-text-dim block">
                      {pluralize(chartData[label - 1]?.teamAWickets || 0, "wkt")}
                    </span>
                  )}
                </div>
              </div>
            )}

            {payload.some((p: any) => p.dataKey === "teamBRuns" || p.dataKey === "teamBCumulative") && (
              <div className="flex items-center justify-between gap-6 border-t border-border-main pt-2">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-sky-400" />
                  <span className="text-xs font-medium text-text-primary max-w-[110px] truncate">
                    {match.teamBName}
                  </span>
                </div>
                <div className="text-right tabular-nums">
                  <span className="text-xs font-semibold text-sky-300">
                    {chartMode === "over"
                      ? pluralize(payload.find((p: any) => p.dataKey === "teamBRuns")?.value || 0, "run")
                      : `${payload.find((p: any) => p.dataKey === "teamBCumulative")?.value || 0} total`}
                  </span>
                  {chartMode === "over" && (
                    <span className="text-xs text-text-dim block">
                      {pluralize(chartData[label - 1]?.teamBWickets || 0, "wkt")}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      );
    }
    return null;
  };

  const renderCustomWicketLabel = (props: any, teamKey: "teamAWickets" | "teamBWickets") => {
    const { x, y, width, index } = props;
    if (index === undefined) return null;
    const wickets = chartData[index]?.[teamKey];

    if (wickets && wickets > 0) {
      return (
        <g key={`wicket-pin-${teamKey}-${index}`}>
          <line x1={x + width / 2} y1={y} x2={x + width / 2} y2={y - 12} stroke="#ef4444" strokeWidth="1.5" />
          <circle cx={x + width / 2} cy={y - 12} r="7" fill="#ef4444" />
          <text
            x={x + width / 2}
            y={y - 9}
            fill="#fff"
            fontSize="9"
            fontWeight="700"
            textAnchor="middle"
          >
            W
          </text>
        </g>
      );
    }
    return null;
  };

  const renderTrophyBadge = (props: any, teamKey: "teamA" | "teamB") => {
    const { x, y, width, index } = props;
    if (index === undefined || !bestOverInfo) return null;

    if (bestOverInfo.overIndex === index && bestOverInfo.teamKey === teamKey) {
      const cx = x + width / 2;
      const cy = y - 16;
      return (
        <g key={`trophy-${teamKey}-${index}`} className="pointer-events-none select-none">
          <line x1={cx} y1={y} x2={cx} y2={cy} stroke="#f59e0b" strokeWidth="1.5" />
          <circle cx={cx} cy={cy} r="7.5" fill="#161b26" stroke="#f59e0b" strokeWidth="1.5" />
          <text x={cx} y={cy + 3} fill="#f59e0b" fontSize="9" fontWeight="700" textAnchor="middle">
            ★
          </text>
        </g>
      );
    }
    return null;
  };

  return (
    <div className="bg-bg-secondary border border-border-main rounded-xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-1.5 mb-0.5">
            <TrendingUp size={15} className="text-brand" aria-hidden="true" />
            <span className="text-xs font-medium text-text-dim">Innings progression</span>
          </div>
          <h3 className="text-lg font-semibold text-text-primary">
            Run comparison
          </h3>
        </div>

        <div className="bg-bg-main border border-border-main rounded-lg p-1 flex gap-1">
          <button
            type="button"
            onClick={() => setChartMode("over")}
            className={`min-h-[36px] px-3 text-xs font-semibold rounded-md transition-colors ${
              chartMode === "over"
                ? "bg-bg-surface text-text-primary"
                : "text-text-dim hover:text-text-primary"
            }`}
          >
            Over by over
          </button>
          <button
            type="button"
            onClick={() => setChartMode("cumulative")}
            className={`min-h-[36px] px-3 text-xs font-semibold rounded-md transition-colors ${
              chartMode === "cumulative"
                ? "bg-bg-surface text-text-primary"
                : "text-text-dim hover:text-text-primary"
            }`}
          >
            Cumulative
          </button>
        </div>
      </div>

      <MeasuredChartContainer className="w-full h-[280px] sm:h-[320px] bg-bg-elevated rounded-xl p-3 sm:p-4 border border-border-main">
        <BarChart data={chartData} margin={{ top: 24, right: 8, left: -16, bottom: 0 }} barGap={4}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
            <XAxis
              dataKey="overNumber"
              stroke="#64748b"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              dy={8}
            />
            <YAxis
              stroke="#64748b"
              fontSize={11}
              tickLine={false}
              axisLine={false}
            />
            <RechartsTooltip content={<CustomTooltip />} cursor={{ fill: "rgba(255, 255, 255, 0.05)" }} />
            <Legend
              verticalAlign="top"
              align="right"
              iconType="circle"
              iconSize={8}
              wrapperStyle={{ fontSize: 12, paddingBottom: 12 }}
            />

            {chartMode === "over" && (
              <>
                <Bar name={match.teamAName} dataKey="teamARuns" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={28}>
                  {chartData.map((entry, index) => (
                    <Cell
                      key={`cell-a-${index}`}
                      fill="#f59e0b"
                      fillOpacity={entry.teamARuns !== undefined ? 1 : 0.15}
                    />
                  ))}
                  <LabelList content={(props) => renderCustomWicketLabel(props, "teamAWickets")} />
                  <LabelList content={(props) => renderTrophyBadge(props, "teamA")} />
                </Bar>
                <Bar name={match.teamBName} dataKey="teamBRuns" fill="#38bdf8" radius={[4, 4, 0, 0]} maxBarSize={28}>
                  {chartData.map((entry, index) => (
                    <Cell
                      key={`cell-b-${index}`}
                      fill="#38bdf8"
                      fillOpacity={entry.teamBRuns !== undefined ? 1 : 0.15}
                    />
                  ))}
                  <LabelList content={(props) => renderCustomWicketLabel(props, "teamBWickets")} />
                  <LabelList content={(props) => renderTrophyBadge(props, "teamB")} />
                </Bar>
              </>
            )}

            {chartMode === "cumulative" && (
              <>
                <Bar name={match.teamAName} dataKey="teamACumulative" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={40}>
                  {chartData.map((entry, index) => (
                    <Cell key={`cell-a-cum-${index}`} fill="#f59e0b" fillOpacity={entry.teamACumulative !== undefined ? 1 : 0.1} />
                  ))}
                </Bar>
                <Bar name={match.teamBName} dataKey="teamBCumulative" fill="#38bdf8" radius={[4, 4, 0, 0]} maxBarSize={40}>
                  {chartData.map((entry, index) => (
                    <Cell key={`cell-b-cum-${index}`} fill="#38bdf8" fillOpacity={entry.teamBCumulative !== undefined ? 1 : 0.1} />
                  ))}
                </Bar>
              </>
            )}
        </BarChart>
      </MeasuredChartContainer>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {inn1Balls.length > 0 && (
          <div className="bg-bg-elevated border border-border-main p-4 rounded-xl flex items-start gap-3">
            <div className="p-2.5 bg-brand-muted text-amber-300 rounded-lg shrink-0">
              <Award size={18} aria-hidden="true" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-text-primary mb-1">{match.teamAName}</h4>
              <p className="text-sm text-text-secondary leading-relaxed tabular-nums">
                Peak of {pluralize(maxOverScoreTeamA, "run")} in Over {topOverTeamA ? Number(topOverTeamA) + 1 : "?"}. Final score: {match.score.teamA.runs}/{match.score.teamA.wickets} ({match.score.teamA.overs} ov).
              </p>
            </div>
          </div>
        )}

        {inn2Balls.length > 0 && (
          <div className="bg-bg-elevated border border-border-main p-4 rounded-xl flex items-start gap-3">
            <div className="p-2.5 bg-sky-500/15 text-sky-300 rounded-lg shrink-0">
              <Shield size={18} aria-hidden="true" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-text-primary mb-1">{match.teamBName}</h4>
              <p className="text-sm text-text-secondary leading-relaxed tabular-nums">
                Peak of {pluralize(maxOverScoreTeamB, "run")} in Over {topOverTeamB ? Number(topOverTeamB) + 1 : "?"}. Final score: {match.score.teamB.runs}/{match.score.teamB.wickets} ({match.score.teamB.overs} ov).
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
