# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(React + Vite UI shipped inside a Tauri 2 desktop window on Windows. Custom title bar, no native decorations, minimum window 900x600, default 1200x780. Runs in the tray; closing hides to tray.)

## Users

One person: the owner, a university student in Bangkok who uses Daylight every day on a Windows desktop to run their own life. Mixed English and Thai content (Thai renders in Prompt). Opens it in the morning, glances at it through the day, and does a weekly review.

## Product Purpose

Daylight is a personal dashboard that keeps a day's moving parts in one window: tasks and projects, a calendar with timed items, sticky-note board, habits with streak heatmaps, a training (workout) planner with history, expenses with budgets, categories, payment methods and recurring bills, and a weekly review that summarizes the week. Success is opening it and knowing at a glance what today holds, then acting on it in a click or two.

## Positioning

A private, offline, single-user dashboard whose background follows the actual time of day (morning glow, afternoon sky, evening glow, night stars). The name is literal: the app is lit by the day you are living.

## Operating Context

- Desktop window, often left open beside study work; checked repeatedly rather than used in long sessions.
- Bangkok timezone; weeks start on Sunday; currency is Thai baht.
- Data lives in a local SQLite file (tauri-plugin-sql). Since 2026-11-27 (owner's request) the calendar can sync two-way with Apple Calendar on iCloud (Apple ID + app-specific password, kept in Windows Credential Manager); tasks with a due date are copied one way into a "Daylight Tasks" calendar; Thai holidays come from a public feed. Everything else stays local.
- Tray "Quick add task" brings the window up with the quick-add input focused.

## Capabilities and Constraints

- Pages: Home, Tasks, Calendar, Notes, Habits, Training, Expenses, Music, App, Weekly review, Settings.
- App (added at the owner's request, 2026-11-19, migration 017): Quick Access, shortcuts to apps on this PC and to websites (opened in a chosen browser), A-Z or Most used; and Screen Time (added 2026-11-27, migration 019): how long each app on this PC is in front, counted locally while someone is at the PC, by day and week.
- Music: Spotify on this PC through Windows media controls (no account), a local listening history (migration 013, added at the owner's request), and optionally the Spotify Web API (owner's own developer app, PKCE sign-in) for search, queue and playlists.
- Since 2026-11-12 the redesign is the installed Daylight: release builds upgrade the original app in place (same identifier, same real data); dev builds use a separate identifier and a test copy of the data. The real data must never be lost: back it up before every install.
- UI redesign only: database schema, queries, and features stay as they are.
- Existing stack: React 18, Tailwind 4, shadcn/Base UI primitives, lucide icons, Recharts, dnd-kit, Geist + Prompt (Thai) fonts bundled offline.

## Brand Commitments

- Name: Daylight (this version: Daylight 2.0). Existing logo in src/assets/logo.png and app icons.
- The time-of-day sky is the signature and is to be made the star of 2.0 (owner's decision).
- Owner's binding visual direction for 2.0: glassy, with noticeably more color than v1.
- Themes (owner's decisions, 2026-11-27 to 2026-12-04): Bright and Sky (the live time-of-day sky in two palettes), Dark (a plain black window with one orange accent) and Koi pond (an interactive pond scene whose light follows the same sun). No light theme. New themes are meant to arrive later as theme files from a Marketplace panel, made by the owner only.

## Evidence on Hand

Real personal data (owner's database copy). A demo seed script (demo/seed_demo.py) exists for screenshot data. No testimonials or marketing claims are needed or to be invented.

## Product Principles

1. Today first: the current day's tasks, schedule and countdowns are always one glance away.
2. Calm repeat use: something opened twenty times a day must stay legible and quick, never noisy.
3. The day is the theme: time of day, not a settings toggle, sets the mood.
4. Never lose data: the redesign changes how things look, not what is stored.

## Accessibility & Inclusion

Single user, no stated requirement. Keep readable contrast on glass in both themes, keyboard focus visible, and respect reduced motion (the stars already do).
