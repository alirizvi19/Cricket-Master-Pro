import React from 'react';
import { Link } from 'react-router-dom';
import { Trophy, Users, Play, Calendar, ArrowRight } from 'lucide-react';
import { motion } from 'motion/react';

import { useAuth } from '@/src/lib/hooks';

export default function Home() {
  const { user } = useAuth();

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-6 pt-10 md:pt-16 pb-12 space-y-12 md:space-y-16">
      {/* Hero */}
      <section className="space-y-6 max-w-3xl">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="space-y-4"
        >
          <p className="text-sm font-medium text-brand">CricMaster Pro</p>
          <h1 className="text-2xl md:text-[32px] font-bold tracking-tight text-text-primary leading-tight">
            Manage cricket tournaments and live scores with clarity.
          </h1>
          <p className="text-sm md:text-base text-text-secondary max-w-xl leading-relaxed">
            Run ball-by-ball scoring, track standings and player stats, and keep teams and viewers updated in real time.
          </p>
        </motion.div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <Link
            to="/tournaments"
            className="min-h-[44px] px-6 bg-brand hover:bg-brand-hover text-black rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            Browse tournaments
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
          {user ? (
            <Link
              to="/dashboard"
              className="min-h-[44px] px-6 bg-bg-secondary hover:bg-bg-elevated border border-border-strong text-text-primary rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              Go to dashboard
            </Link>
          ) : (
            <Link
              to="/login"
              className="min-h-[44px] px-6 bg-bg-secondary hover:bg-bg-elevated border border-border-strong text-text-primary rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              Sign in
            </Link>
          )}
        </div>
      </section>

      {/* Feature highlights */}
      <section className="grid md:grid-cols-3 gap-4 md:gap-6">
        <FeatureCard
          icon={<Play size={20} aria-hidden="true" />}
          title="Live scoring"
          desc="Score ball by ball with extras, indoor net runs, undo, and live updates for viewers."
        />
        <FeatureCard
          icon={<Users size={20} aria-hidden="true" />}
          title="Team management"
          desc="Create teams, invite players, review join requests, and keep match lineups organized."
        />
        <FeatureCard
          icon={<Calendar size={20} aria-hidden="true" />}
          title="Tournaments and standings"
          desc="Schedule matches, track standings with net run rate, and view player stats and awards."
        />
      </section>

      {/* Secondary CTA strip */}
      <section className="bg-bg-secondary border border-border-main rounded-xl p-5 sm:p-6 md:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-bg-surface border border-border-main flex items-center justify-center text-text-secondary shrink-0">
            <Trophy size={20} aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg md:text-xl font-semibold text-text-primary">Following a match?</h2>
            <p className="text-sm text-text-dim mt-0.5">
              Open any tournament to view live scores, standings, match schedules, and player stats without signing in.
            </p>
          </div>
        </div>
        <Link
          to="/tournaments"
          className="min-h-[44px] px-5 shrink-0 bg-bg-surface hover:bg-border-strong border border-border-main text-text-primary rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
        >
          View tournaments
        </Link>
      </section>
    </div>
  );
}

function FeatureCard({ icon, title, desc }: { icon: React.ReactNode; title: string; desc: string }) {
  return (
    <div className="p-5 sm:p-6 bg-bg-secondary border border-border-main rounded-xl flex flex-col gap-3">
      <div className="w-10 h-10 bg-bg-surface border border-border-main text-text-secondary flex items-center justify-center rounded-lg">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-text-primary">{title}</h3>
      <p className="text-sm text-text-dim leading-relaxed">{desc}</p>
    </div>
  );
}
