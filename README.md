# UnoChess

A browser-based 1v1 chess + UNO game built with React, Vite, chess.js, and Supabase.

## Features
- Legal chess moves, captures, castling, en passant, promotion, check, and checkmate.
- Private invite-code rooms for two players.
- Anonymous Supabase player sessions.
- Live board, turn, discard-pile, and match-log synchronization.
- Private player hands and draw pile enforced by Supabase Row Level Security.
- 108-card UNO deck with color/symbol matching, Skip, Reverse, Draw Two, Wild, and Wild Draw Four.
- One chess move per turn, with an optional UNO card played alongside it.
- Checkmate or playing the last card wins.

## Run locally
1. Install Node.js 20+.
2. Run `npm install`.
3. Copy `.env.example` to `.env.local`.
4. Run `npm run dev`.

The checked-in example environment is already pointed at the UnoChess Supabase project and uses its public publishable key. Publishable keys are intended for browser clients; never use a service-role key in frontend code.

## Supabase setup
The database schema and RPC functions are in `supabase/schema.sql` and `supabase/migrations/`. The multiplayer migrations have already been applied to the connected UnoChess Supabase project.

In Supabase Dashboard, enable **Anonymous Sign-Ins** under Authentication → Sign In / Providers. Then the app can create a temporary player session without requiring an email address.

## Rules
- Each player makes one legal chess move per turn.
- A player may select and play one matching UNO card as part of that move.
- Number cards match by color or number. Action cards match by color or symbol. Wild cards can always be played.
- Skip and Reverse skip the opponent in this two-player game, giving the current player another move.
- Draw Two and Wild Draw Four make the opponent draw cards and skip their next turn.
- If you do not play a card, draw one card after your chess move. Playing a card replaces that draw.
- Checkmate or emptying your hand wins the match.

## Build
`npm run build`

GitHub Actions runs the production build on pushes and pull requests to `main`.
