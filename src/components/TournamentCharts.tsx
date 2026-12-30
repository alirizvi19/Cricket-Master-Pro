import React from 'react';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip as RechartsTooltip,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  BarChart,
  Bar,
  Legend,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  Radar,
  PolarRadiusAxis,
} from 'recharts';
import MeasuredChartContainer from './MeasuredChartContainer';

export function StandingsAnalyticsChart({
  chartData,
}: {
  chartData: { name: string; Points: number; NRR: number }[];
}) {
  return (
    <MeasuredChartContainer className="w-full h-[240px] sm:h-[260px] pt-2">
      <BarChart data={chartData} margin={{ top: 16, right: 8, left: 0, bottom: 12 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255, 255, 255, 0.06)" vertical={false} />
          <XAxis
            dataKey="name"
            stroke="#94a3b8"
            fontSize={11}
            tickLine={false}
            axisLine={false}
            dy={8}
          />
          <YAxis
            yAxisId="left"
            orientation="left"
            stroke="#f59e0b"
            fontSize={11}
            tickLine={false}
            axisLine={false}
            domain={[0, 'auto']}
            allowDecimals={false}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            stroke="#38bdf8"
            fontSize={11}
            tickLine={false}
            axisLine={false}
            domain={['auto', 'auto']}
          />
          <RechartsTooltip
            cursor={{ fill: 'rgba(255, 255, 255, 0.05)' }}
            contentStyle={{
              backgroundColor: '#11151d',
              border: '1px solid #334155',
              borderRadius: '0.5rem',
              fontSize: '12px',
            }}
            itemStyle={{ color: '#f1f5f9' }}
            labelStyle={{ color: '#94a3b8', fontWeight: 600, marginBottom: '4px' }}
          />
          <Legend
            verticalAlign="top"
            height={32}
            wrapperStyle={{ fontSize: '12px', color: '#cbd5e1' }}
          />
          <Bar yAxisId="left" dataKey="Points" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar yAxisId="right" dataKey="NRR" fill="#38bdf8" radius={[4, 4, 0, 0]} maxBarSize={28} />
      </BarChart>
    </MeasuredChartContainer>
  );
}

export function PlayerPerformanceRadar({
  radarData,
}: {
  radarData: { subject: string; A: number; fullMark: number }[];
}) {
  return (
    <MeasuredChartContainer className="h-[250px] w-full bg-bg-elevated rounded-xl border border-border-main p-4 flex items-center justify-center">
      <RadarChart cx="50%" cy="50%" outerRadius="70%" data={radarData}>
          <PolarGrid stroke="rgba(255,255,255,0.1)" />
          <PolarAngleAxis dataKey="subject" tick={{ fill: '#cbd5e1', fontSize: 11 }} />
          <Radar name="Performance" dataKey="A" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.35} />
          <RechartsTooltip
            contentStyle={{
              backgroundColor: '#11151d',
              borderColor: '#334155',
              borderRadius: '0.5rem',
              fontSize: '12px',
            }}
            itemStyle={{ color: '#f59e0b', fontWeight: 600 }}
            formatter={(value: number) => [`${Math.round(value)}/100`, 'Rating']}
          />
      </RadarChart>
    </MeasuredChartContainer>
  );
}

export function WagonWheelChart({
  pieData,
  colors,
}: {
  pieData: { name: string; value: number }[];
  colors: string[];
}) {
  return (
    <MeasuredChartContainer className="flex-1 w-full h-[280px] sm:h-[300px] min-h-[280px]">
      <PieChart>
          <Pie
            data={pieData}
            cx="50%"
            cy="50%"
            outerRadius={110}
            innerRadius={56}
            dataKey="value"
            nameKey="name"
            stroke="#11151d"
            strokeWidth={2}
            isAnimationActive={false}
            label={({ name, value }) => `${name} (${value})`}
            labelLine={false}
          >
            {pieData.map((_entry, index) => (
              <Cell
                key={`cell-${index}`}
                fill={colors[index % colors.length]}
                className="wagon-wheel-segment"
              />
            ))}
          </Pie>
          <RechartsTooltip
            contentStyle={{
              backgroundColor: '#11151d',
              borderColor: '#334155',
              borderRadius: '0.5rem',
              fontSize: '12px',
            }}
            itemStyle={{ color: '#f59e0b', fontWeight: 600 }}
          />
      </PieChart>
    </MeasuredChartContainer>
  );
}

export function WormChart({
  chartData,
  teamAName,
  teamBName,
}: {
  chartData: { over: number; teamA?: number; teamB?: number }[];
  teamAName: string;
  teamBName: string;
}) {
  return (
    <MeasuredChartContainer className="flex-1 w-full h-[280px] sm:h-[300px] min-h-[280px]">
      <LineChart data={chartData} margin={{ top: 10, right: 10, left: -16, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
          <XAxis
            dataKey="over"
            stroke="#475569"
            tick={{ fill: '#94a3b8', fontSize: 11 }}
          />
          <YAxis
            stroke="#475569"
            tick={{ fill: '#94a3b8', fontSize: 11 }}
          />
          <RechartsTooltip
            contentStyle={{
              backgroundColor: '#11151d',
              borderRadius: '0.5rem',
              border: '1px solid #334155',
              fontSize: '12px',
            }}
          />
          <Line
            type="monotone"
            dataKey="teamA"
            name={teamAName || 'Team A'}
            stroke="#f59e0b"
            strokeWidth={2.5}
            dot={false}
          />
          <Line
            type="monotone"
            dataKey="teamB"
            name={teamBName || 'Team B'}
            stroke="#38bdf8"
            strokeWidth={2.5}
            dot={false}
          />
      </LineChart>
    </MeasuredChartContainer>
  );
}

export function PlayerComparisonRadar({
  radarChartData,
  selectedPlayers,
  colors,
}: {
  radarChartData: any[];
  selectedPlayers: any[];
  colors: string[];
}) {
  return (
    <MeasuredChartContainer className="lg:col-span-7 h-[300px] sm:h-[340px] w-full flex items-center justify-center relative bg-bg-elevated border border-border-main rounded-xl p-3 sm:p-4">
      <RadarChart cx="50%" cy="50%" outerRadius="74%" data={radarChartData}>
          <PolarGrid stroke="rgba(255, 255, 255, 0.1)" />
          <PolarAngleAxis
            dataKey="subject"
            tick={{ fill: '#cbd5e1', fontSize: 11 }}
          />
          <PolarRadiusAxis
            angle={30}
            domain={[0, 100]}
            tick={{ fill: '#64748b', fontSize: 10 }}
            stroke="rgba(255, 255, 255, 0.05)"
          />
          {selectedPlayers.map((p, idx) => (
            <Radar
              key={p.id}
              name={p.name}
              dataKey={`player_${idx}`}
              stroke={colors[idx % colors.length]}
              fill={colors[idx % colors.length]}
              fillOpacity={0.22}
            />
          ))}
          <RechartsTooltip
            content={({ active, payload }: any) => {
              if (active && payload && payload.length) {
                return (
                  <div className="bg-bg-secondary border border-border-strong rounded-lg p-3 shadow-xl space-y-2">
                    <p className="text-xs font-semibold text-text-secondary border-b border-border-main pb-1">
                      Comparative stats
                    </p>
                    <div className="space-y-1.5">
                      {payload.map((entry: any, i: number) => {
                        const pIdx = parseInt(entry.dataKey.split('_')[1], 10);
                        const player = selectedPlayers[pIdx];
                        if (!player) return null;

                        let originalVal = '';
                        if (entry.payload.subject === 'Strike Rate') originalVal = `${player.strikeRate || 0} SR`;
                        else if (entry.payload.subject === 'Batting Avg') originalVal = `${player.battingAverage || 0} Avg`;
                        else if (entry.payload.subject === 'Total Runs') originalVal = `${player.totalRuns || 0} Runs`;
                        else if (entry.payload.subject === 'Econ Rating') originalVal = player.economyRate ? `${player.economyRate} Econ` : 'N/A';
                        else if (entry.payload.subject === 'Wickets') originalVal = `${player.totalWickets || 0} Wkts`;

                        return (
                          <div key={i} className="flex items-center justify-between gap-4 text-xs">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: colors[pIdx % colors.length] }}
                              />
                              <span className="font-medium text-text-primary">{player.name}</span>
                            </div>
                            <span className="tabular-nums text-amber-300 font-semibold">
                              {originalVal} ({entry.value.toFixed(0)}%)
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }
              return null;
            }}
          />
      </RadarChart>
    </MeasuredChartContainer>
  );
}
