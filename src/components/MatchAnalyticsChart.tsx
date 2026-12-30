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
import { getBallOverIndex, pluralize } from "@/src/lib/ballStats";
import { getInningsTeams } from "@/src/lib/matchResult";

interface Ball {
  innings: number;
  over?: number;
  ballNum?: number;
  extraType?: string | null;
  runs: number;
  extra?: number;
  isWicket: boolean;
  wicketType?: string;
  strikerName?: string;
  bowlerName?: string;
}

interface Match {
  teamAId?: string;
  teamBId?: string;
  teamAName: string;
  teamBName: string;
  battingFirst?: "teamA" | "teamB" | string | null;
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
  const [inn1Team, inn2Team] = getInningsTeams(match);

  const analytics = useMemo(() => {
    const inn1Balls = (balls || []).filter((b) => b.innings === 1);
    const inn2Balls = (balls || []).filter((b) => b.innings === 2);

    const getOversData = (innBalls: Ball[]) => {
      const oversMap: Record<number, { runs: number; wickets: number; balls: Ball[] }> = {};
      innBalls.forEach((ball, idx) => {
        const computedOver = getBallOverIndex(ball);
        const overNum = computedOver !== undefined ? computedOver : Math.floor(idx / 6);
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
    const inn1OverKeys = Object.keys(inn1Overs).map(Number);
    const inn2OverKeys = Object.keys(inn2Overs).map(Number);
    const maxInn1Over = inn1OverKeys.length > 0 ? Math.max(...inn1OverKeys) : -1;
    const maxInn2Over = inn2OverKeys.length > 0 ? Math.max(...inn2OverKeys) : -1;
    const maxOver = Math.max(maxInn1Over, maxInn2Over, 0);

    const chartData: any[] = [];
    let inn1Cumulative = 0;
    let inn2Cumulative = 0;

    for (let i = 0; i <= maxOver; i++) {
      const inn1Over = inn1Overs[i];
      const inn2Over = inn2Overs[i];

      const hasInn1 = inn1Balls.length > 0 && i <= maxInn1Over;
      const inn1Runs = inn1Over !== undefined ? inn1Over.runs : hasInn1 ? 0 : null;
      const inn1Wickets = inn1Over !== undefined ? inn1Over.wickets : hasInn1 ? 0 : null;
      if (inn1Over) inn1Cumulative += inn1Over.runs;

      const hasInn2 = inn2Balls.length > 0 && i <= maxInn2Over;
      const inn2Runs = inn2Over !== undefined ? inn2Over.runs : hasInn2 ? 0 : null;
      const inn2Wickets = inn2Over !== undefined ? inn2Over.wickets : hasInn2 ? 0 : null;
      if (inn2Over) inn2Cumulative += inn2Over.runs;

      chartData.push({
        overIndex: i,
        overNumber: i + 1,
        overLabel: `Over ${i + 1}`,
        inn1Runs: inn1Runs !== null ? inn1Runs : undefined,
        inn1Wickets: inn1Wickets !== null ? inn1Wickets : undefined,
        inn1Cumulative: hasInn1 ? inn1Cumulative : undefined,
        inn2Runs: inn2Runs !== null ? inn2Runs : undefined,
        inn2Wickets: inn2Wickets !== null ? inn2Wickets : undefined,
        inn2Cumulative: hasInn2 ? inn2Cumulative : undefined,
      });
    }

    const maxOverScoreInn1 = Math.max(...Object.values(inn1Overs).map((o) => o.runs), 0);
    const maxOverScoreInn2 = Math.max(...Object.values(inn2Overs).map((o) => o.runs), 0);
    const topOverInn1 = Object.keys(inn1Overs).find((k) => inn1Overs[Number(k)].runs === maxOverScoreInn1);
    const topOverInn2 = Object.keys(inn2Overs).find((k) => inn2Overs[Number(k)].runs === maxOverScoreInn2);

    let maxBestOverRuns = 0;
    let bestOverInfo: { overIndex: number; inningsKey: "inn1" | "inn2" } | null = null;
    chartData.forEach((entry) => {
      if (entry.inn1Runs !== undefined && entry.inn1Runs > maxBestOverRuns) {
        maxBestOverRuns = entry.inn1Runs;
        bestOverInfo = { overIndex: entry.overIndex, inningsKey: "inn1" };
      }
      if (entry.inn2Runs !== undefined && entry.inn2Runs > maxBestOverRuns) {
        maxBestOverRuns = entry.inn2Runs;
        bestOverInfo = { overIndex: entry.overIndex, inningsKey: "inn2" };
      }
    });

    return {
      inn1Balls,
      inn2Balls,
      chartData,
      maxOverScoreInn1,
      maxOverScoreInn2,
      topOverInn1,
      topOverInn2,
      bestOverInfo,
    };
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

  const {
    inn1Balls,
    inn2Balls,
    chartData,
    maxOverScoreInn1,
    maxOverScoreInn2,
    topOverInn1,
    topOverInn2,
    bestOverInfo,
  } = analytics;

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-bg-secondary border border-border-strong p-3.5 rounded-lg shadow-xl">
          <p className="text-xs font-semibold text-text-secondary mb-2">Over {label}</p>
          <div className="space-y-2">
            {payload.some((p: any) => p.dataKey === "inn1Runs" || p.dataKey === "inn1Cumulative") && (
              <div className="flex items-center justify-between gap-6 min-w-[160px]">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-brand" />
                  <span className="text-xs font-medium text-text-primary max-w-[110px] truncate">
                    {inn1Team.name}
                  </span>
                </div>
                <div className="text-right tabular-nums">
                  <span className="text-xs font-semibold text-amber-300">
                    {chartMode === "over"
                      ? pluralize(payload.find((p: any) => p.dataKey === "inn1Runs")?.value || 0, "run")
                      : `${payload.find((p: any) => p.dataKey === "inn1Cumulative")?.value || 0} total`}
                  </span>
                  {chartMode === "over" && (
                    <span className="text-xs text-text-dim block">
                      {pluralize(chartData[label - 1]?.inn1Wickets || 0, "wkt")}
                    </span>
                  )}
                </div>
              </div>
            )}

            {payload.some((p: any) => p.dataKey === "inn2Runs" || p.dataKey === "inn2Cumulative") && (
              <div className="flex items-center justify-between gap-6 border-t border-border-main pt-2">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-sky-400" />
                  <span className="text-xs font-medium text-text-primary max-w-[110px] truncate">
                    {inn2Team.name}
                  </span>
                </div>
                <div className="text-right tabular-nums">
                  <span className="text-xs font-semibold text-sky-300">
                    {chartMode === "over"
                      ? pluralize(payload.find((p: any) => p.dataKey === "inn2Runs")?.value || 0, "run")
                      : `${payload.find((p: any) => p.dataKey === "inn2Cumulative")?.value || 0} total`}
                  </span>
                  {chartMode === "over" && (
                    <span className="text-xs text-text-dim block">
                      {pluralize(chartData[label - 1]?.inn2Wickets || 0, "wkt")}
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

  const renderCustomWicketLabel = (props: any, inningsKey: "inn1Wickets" | "inn2Wickets") => {
    const { x, y, width, index } = props;
    if (index === undefined) return null;
    const wickets = chartData[index]?.[inningsKey];

    if (wickets && wickets > 0) {
      return (
        <g key={`wicket-pin-${inningsKey}-${index}`}>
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

  const renderTrophyBadge = (props: any, inningsKey: "inn1" | "inn2") => {
    const { x, y, width, index } = props;
    if (index === undefined || !bestOverInfo) return null;

    if (bestOverInfo.overIndex === index && bestOverInfo.inningsKey === inningsKey) {
      const cx = x + width / 2;
      const cy = y - 16;
      return (
        <g key={`trophy-${inningsKey}-${index}`} className="pointer-events-none select-none">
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
                <Bar name={inn1Team.name} dataKey="inn1Runs" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={28}>
                  {chartData.map((entry, index) => (
                    <Cell
                      key={`cell-inn1-${index}`}
                      fill="#f59e0b"
                      fillOpacity={entry.inn1Runs !== undefined ? 1 : 0.15}
                    />
                  ))}
                  <LabelList content={(props) => renderCustomWicketLabel(props, "inn1Wickets")} />
                  <LabelList content={(props) => renderTrophyBadge(props, "inn1")} />
                </Bar>
                <Bar name={inn2Team.name} dataKey="inn2Runs" fill="#38bdf8" radius={[4, 4, 0, 0]} maxBarSize={28}>
                  {chartData.map((entry, index) => (
                    <Cell
                      key={`cell-inn2-${index}`}
                      fill="#38bdf8"
                      fillOpacity={entry.inn2Runs !== undefined ? 1 : 0.15}
                    />
                  ))}
                  <LabelList content={(props) => renderCustomWicketLabel(props, "inn2Wickets")} />
                  <LabelList content={(props) => renderTrophyBadge(props, "inn2")} />
                </Bar>
              </>
            )}

            {chartMode === "cumulative" && (
              <>
                <Bar name={inn1Team.name} dataKey="inn1Cumulative" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={40}>
                  {chartData.map((entry, index) => (
                    <Cell key={`cell-inn1-cum-${index}`} fill="#f59e0b" fillOpacity={entry.inn1Cumulative !== undefined ? 1 : 0.1} />
                  ))}
                </Bar>
                <Bar name={inn2Team.name} dataKey="inn2Cumulative" fill="#38bdf8" radius={[4, 4, 0, 0]} maxBarSize={40}>
                  {chartData.map((entry, index) => (
                    <Cell key={`cell-inn2-cum-${index}`} fill="#38bdf8" fillOpacity={entry.inn2Cumulative !== undefined ? 1 : 0.1} />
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
              <h4 className="text-sm font-semibold text-text-primary mb-1">{inn1Team.name}</h4>
              <p className="text-sm text-text-secondary leading-relaxed tabular-nums">
                Peak of {pluralize(maxOverScoreInn1, "run")} in Over {topOverInn1 !== undefined ? Number(topOverInn1) + 1 : "?"}. Final score: {inn1Team.score.runs}/{inn1Team.score.wickets} ({inn1Team.score.overs} ov).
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
              <h4 className="text-sm font-semibold text-text-primary mb-1">{inn2Team.name}</h4>
              <p className="text-sm text-text-secondary leading-relaxed tabular-nums">
                Peak of {pluralize(maxOverScoreInn2, "run")} in Over {topOverInn2 !== undefined ? Number(topOverInn2) + 1 : "?"}. Final score: {inn2Team.score.runs}/{inn2Team.score.wickets} ({inn2Team.score.overs} ov).
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
