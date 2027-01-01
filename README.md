# UnoChess

A browser-based chess + UNO game built with React, Vite, chess.js, and Supabase.

## Requirements
- Node.js 20+
- A Supabase project

## Run locally
1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env.local`
3. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`
4. In Supabase Auth settings, enable Anonymous Sign-Ins.
5. Start the dev server: `npm run dev`

## Supabase
The `game_rooms` table and secure `join_game_room` RPC are defined in `supabase/schema.sql`. The initial schema has already been applied to the connected UnoChess Supabase project.

Use only the publishable key in browser code. Never put a service-role key in the frontend or commit secrets.

## Current status
- Responsive game interface and interactive chessboard.
- Legal chess moves, check/checkmate detection, and move history.
- UNO card UI placeholders.
- Supabase-backed room creation and invite-code joining.
- Special UNO card effects, player turn synchronization, and realtime multiplayer gameplay are not implemented yet. Those mechanics depend on the agreed UnoChess rules.
