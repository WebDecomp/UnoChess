# UnoChess

A browser-based chess + UNO multiplayer game built with React, Vite, chess.js, and Supabase.

## Requirements
- Node.js 20+
- A Supabase project

## Setup
1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env.local`
3. Add your Supabase project URL and publishable key.
4. Start the dev server: `npm run dev`

## Current status
This commit establishes the app shell and board UI. The exact UNO rules and multiplayer turn flow still need to be agreed before those mechanics are implemented.

## Supabase
The app uses the Supabase JS client. Never put a service-role key in browser code. Use only the publishable key in `.env.local`.
