import React from 'react';

type IconProps = { size?: number; className?: string };

function Svg({ size = 20, className = '', children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={`shrink-0 ${className}`}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const WOOD = '#fbbf24';
const RED = '#ef4444';
const SKIN = '#fcd9b6';

function Ball({ x, y, r = 3 }: { x: number; y: number; r?: number }) {
  return (
    <>
      <circle cx={x} cy={y} r={r} fill={RED} />
      <path d={`M${x - r * 0.5} ${y + r * 0.8}L${x + r * 0.5} ${y - r * 0.8}`} stroke="#fff" strokeWidth={r * 0.28} />
    </>
  );
}

function Stumps({ x = 6 }: { x?: number }) {
  return (
    <path
      d={`M${x} 8.5V21M${x + 4} 8.5V21M${x + 8} 8.5V21M${x - 0.6} 6.8h4M${x + 4.6} 6.8h4`}
      stroke={WOOD}
      strokeWidth="1.9"
      strokeLinecap="round"
    />
  );
}

export function DuckIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3 13.2c2.2 1 4.4.7 6.4-.8 1-.8 1.3-1.8 1-3a4.6 4.6 0 1 1 8.3 1.8c-.5.9-.4 1.6.2 2.4.8 1 1.2 2 .9 3.200C19 19.700 16 21 12 21c-5.200 0-8.700-2.800-9-7.800Z" fill="#facc15" />
      <path d="M18.600 6.700c1.400-.3 2.700 0 3.900.8-.9 1.400-2.200 2-4 1.900Z" fill="#f97316" />
      <circle cx="15.800" cy="6.700" r="1" fill="#111827" />
      <path d="M8 15.300c1.600 2.200 4.700 2.500 7 .5" stroke="#ca8a04" strokeWidth="1.500" strokeLinecap="round" />
    </Svg>
  );
}

export function BowledIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M5 9l-1.500 12M10 9v12M15 9l2.500 12" stroke={WOOD} strokeWidth="1.900" strokeLinecap="round" />
      <path d="M3.500 5.500l3.500-2M12.500 3l3.500 1.800" stroke={WOOD} strokeWidth="1.900" strokeLinecap="round" />
      <Ball x={19} y={10.500} r={3.200} />
    </Svg>
  );
}

export function CaughtIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <Ball x={12} y={6.500} r={4} />
      <path d="M2.500 10.500c.1-1.300 1.900-1.400 2.200-.1l.8 3 5.300 1.900c.8.3 1.200.9 1.200 1.700V22H8.500c-3.400-1.300-5.500-4-6-11.500Z" fill={SKIN} />
      <path d="M21.500 10.500c-.1-1.300-1.900-1.400-2.200-.1l-.8 3-5.300 1.900c-.8.3-1.200.9-1.200 1.700V22h3.500c3.400-1.300 5.500-4 6-11.500Z" fill={SKIN} />
      <path d="M12 16v6" stroke="#b45309" strokeWidth="1" />
    </Svg>
  );
}

export function RunOutIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="9.500" cy="4.200" r="2.400" fill={SKIN} />
      <path d="M9 8.500l-2 5 3.500 2.500-1 5M7 13.500l-2.500 4H1.800M9 8.500l3.500 3 3-1M8.700 8.700L5 9.500l-1 2.500" stroke="#38bdf8" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 9v12M21.500 9v12M17.300 6.800h5" stroke={WOOD} strokeWidth="1.800" strokeLinecap="round" />
    </Svg>
  );
}

export function StumpedIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <Stumps x={3} />
      <path d="M15 21v-3.500l-2-3.700c-.5-1.200.9-2 1.700-1l1 1.300V8.500c0-1.200 1.700-1.200 1.800 0V7.300c.1-1.200 1.800-1.200 1.900 0v1.200c.2-1.100 1.800-1 1.900.1v7.200L20.500 21Z" fill="#22c55e" />
      <path d="M15 18.800h5.700" stroke="#fff" strokeWidth="1.300" />
    </Svg>
  );
}

export function LbwIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M9 2.500h6.500l-.5 13 4 2.700c1 .8.600 2.800-.8 2.800H9Z" fill="#f1f5f9" />
      <path d="M11 3v12.500M13.200 3v12.500M9 8.500h6.300" stroke="#94a3b8" strokeWidth="1.100" />
      <Ball x={5} y={10} r={3} />
    </Svg>
  );
}

export function HitWicketIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <Stumps x={3.500} />
      <path d="M21.500 2.500l-3 4" stroke="#f1f5f9" strokeWidth="2.200" strokeLinecap="round" />
      <path d="M18.700 5.800l1.800 1.400-6.200 8.600c-1.100 1.300-4-.7-3-2.300Z" fill="#fb923c" />
    </Svg>
  );
}

export function BatIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M20.500 3.500l-5 5" stroke="#f1f5f9" strokeWidth="2.600" strokeLinecap="round" />
      <path d="M13.700 7l3.300 3.300L7.500 20.500c-1.700 1.500-5.500-2.300-4-4Z" fill={WOOD} />
    </Svg>
  );
}

export function BallIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" fill={RED} />
      <path d="M8 20.200L14.300 3.300M9.900 20.800L16.200 4" stroke="#fff" strokeWidth="1.100" />
      <path d="M6 17.500L10.800 4.800M13.400 19.300L18 7" stroke="#fff" strokeWidth="1" strokeDasharray="1.500 1.500" />
    </Svg>
  );
}

function Badge({ text, fill, ...p }: IconProps & { text: string; fill: string }) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="10.500" fill={fill} />
      <text x="12" y="16.200" textAnchor="middle" fontSize={text.length > 1 ? 9.500 : 12.500} fontWeight="800" fill="#fff" fontFamily="Inter, system-ui, sans-serif">
        {text}
      </text>
    </Svg>
  );
}

export const FourIcon = (p: IconProps) => <Badge {...p} text="4" fill="#2563eb" />;
export const SixIcon = (p: IconProps) => <Badge {...p} text="6" fill="#7c3aed" />;
export const DotBallIcon = (p: IconProps) => <Badge {...p} text="0" fill="#475569" />;
export const MaidenIcon = (p: IconProps) => <Badge {...p} text="M" fill="#0d9488" />;
export const ExtrasIcon = (p: IconProps) => <Badge {...p} text="Ex" fill="#db2777" />;

export function DismissalIcon({ type, ...p }: IconProps & { type?: string | null }) {
  switch ((type || '').trim().toLowerCase().replace(/_/g, ' ')) {
    case 'bowled':
    case 'b':
      return <BowledIcon {...p} />;
    case 'caught':
    case 'c':
    case 'c & b':
    case 'c&b':
    case 'caught and bowled':
    case 'caught & bowled':
      return <CaughtIcon {...p} />;
    case 'run out':
    case 'runout':
      return <RunOutIcon {...p} />;
    case 'stumped':
    case 'st':
      return <StumpedIcon {...p} />;
    case 'lbw':
      return <LbwIcon {...p} />;
    case 'hit wicket':
    case 'hitwicket':
      return <HitWicketIcon {...p} />;
    default:
      return null;
  }
}
