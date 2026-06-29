-- PerfDoctor AI — Supabase Database Schema
-- Run this in your Supabase SQL Editor to set up all tables

-- Enable UUID generation
create extension if not exists "uuid-ossp";

-- ─── Users Table ──────────────────────────────────────────────────────────────
create table if not exists public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  plan text not null default 'free' check (plan in ('free', 'pro', 'team')),
  scans_used integer not null default 0,
  scans_limit integer not null default 3, -- -1 for unlimited
  stripe_customer_id text,
  stripe_subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── Projects Table ─────────────────────────────────────────────────────────────
create table if not exists public.projects (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null,
  description text,
  repository_url text,
  live_url text,
  language text,
  framework text,
  database text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── Scans Table ──────────────────────────────────────────────────────────────
create table if not exists public.scans (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references public.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  source_type text not null check (source_type in ('url', 'zip', 'github')),
  source_value text not null,
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  overall_score integer check (overall_score >= 0 and overall_score <= 100),
  estimated_improvement integer,
  avg_latency_ms integer,
  issues_count integer default 0,
  critical_count integer default 0,
  raw_metrics jsonb,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

-- ─── Issues Table ──────────────────────────────────────────────────────────────
create table if not exists public.issues (
  id uuid primary key default uuid_generate_v4(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  title text not null,
  description text,
  category text check (category in ('database', 'api', 'memory', 'cpu', 'security', 'code_quality', 'architecture')),
  severity text check (severity in ('critical', 'high', 'medium', 'low', 'info')),
  file_path text,
  line_number integer,
  code_snippet text,
  ai_fix text,
  estimated_improvement_pct integer default 0,
  is_resolved boolean default false,
  created_at timestamptz not null default now()
);

-- ─── AI Reports Table ──────────────────────────────────────────────────────────
create table if not exists public.ai_reports (
  id uuid primary key default uuid_generate_v4(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  executive_summary text,
  detailed_analysis text,
  priority_actions jsonb default '[]'::jsonb,
  code_fixes jsonb default '[]'::jsonb,
  estimated_total_improvement integer default 0,
  architecture_recommendations jsonb default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- ─── Row Level Security ──────────────────────────────────────────────────────
alter table public.users enable row level security;
alter table public.projects enable row level security;
alter table public.scans enable row level security;
alter table public.issues enable row level security;
alter table public.ai_reports enable row level security;

-- Users: can only see/edit their own row
create policy "Users can view own profile" on public.users
  for select using (auth.uid() = id);
create policy "Users can update own profile" on public.users
  for update using (auth.uid() = id);

-- Projects: users see only their own projects
create policy "Users can view own projects" on public.projects
  for select using (auth.uid() = user_id);
create policy "Users can insert own projects" on public.projects
  for insert with check (auth.uid() = user_id);

-- Scans: users see only their own scans
create policy "Users can view own scans" on public.scans
  for select using (auth.uid() = user_id);
create policy "Users can insert own scans" on public.scans
  for insert with check (auth.uid() = user_id);

-- Issues: users see issues from their scans
create policy "Users can view own issues" on public.issues
  for select using (
    exists (select 1 from public.scans where scans.id = issues.scan_id and scans.user_id = auth.uid())
  );

-- AI Reports: same pattern
create policy "Users can view own reports" on public.ai_reports
  for select using (
    exists (select 1 from public.scans where scans.id = ai_reports.scan_id and scans.user_id = auth.uid())
  );

-- ─── Indexes ──────────────────────────────────────────────────────────────────
create index if not exists idx_scans_user_id on public.scans(user_id);
create index if not exists idx_scans_status on public.scans(status);
create index if not exists idx_scans_created_at on public.scans(created_at desc);
create index if not exists idx_issues_scan_id on public.issues(scan_id);
create index if not exists idx_issues_severity on public.issues(severity);
create index if not exists idx_ai_reports_scan_id on public.ai_reports(scan_id);

-- ─── Auto-update updated_at ───────────────────────────────────────────────────
create or replace function public.handle_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create trigger on_users_updated
  before update on public.users
  for each row execute procedure public.handle_updated_at();

-- ─── Scan Trends Table (Phase 3) ───────────────────────────────────────────────
create table if not exists public.scan_trends (
  id uuid primary key default uuid_generate_v4(),
  previous_scan_id uuid references public.scans(id) on delete set null,
  current_scan_id uuid not null references public.scans(id) on delete cascade,
  previous_score integer,
  current_score integer,
  score_delta integer,
  trend_direction text check (trend_direction in ('improving', 'degrading', 'stable')),
  new_issues_count integer default 0,
  resolved_issues_count integer default 0,
  metric_deltas jsonb default '[]'::jsonb,
  trend_summary text,
  created_at timestamptz not null default now()
);

alter table public.scan_trends enable row level security;
create policy "Users can view own trends" on public.scan_trends
  for select using (
    exists (select 1 from public.scans where scans.id = scan_trends.current_scan_id and scans.user_id = auth.uid())
  );
create index if not exists idx_scan_trends_current_scan_id on public.scan_trends(current_scan_id);
