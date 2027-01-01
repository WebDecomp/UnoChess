import { useMemo, useState } from "react";
import { Chess } from "chess.js";
import { isSupabaseConfigured, supabase } from "./lib/supabase.js";

const PIECES = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};
const STARTER_HAND = [
  { color: "red", name: "REVERSE", mark: "↶", hint: "Change play direction" },
  { color: "blue", name: "SKIP", mark: "⊘", hint: "Skip a turn" },
  { color: "yellow", name: "DRAW TWO", mark: "+2", hint: "Draw two cards" },
  { color: "green", name: "WILD", mark: "✦", hint: "Choose a color" },
];

function App() {
  const [game, setGame] = useState(() => new Chess());
  const [selected, setSelected] = useState(null);
  const [moves, setMoves] = useState([]);
  const [notice, setNotice] = useState("Your local board is ready. Pick a piece to see its legal moves.");
  const [roomCode, setRoomCode] = useState("");
  const [roomInput, setRoomInput] = useState("");
  const [busy, setBusy] = useState(false);

  const board = useMemo(() => game.board(), [game]);
  const legalTargets = useMemo(() => {
    if (!selected) return [];
    return game.moves({ square: selected, verbose: true }).map((move) => move.to);
  }, [game, selected]);

  function selectSquare(square) {
    const piece = game.get(square);
    if (selected && legalTargets.includes(square)) {
      const next = new Chess(game.fen());
      const move = next.move({ from: selected, to: square, promotion: "q" });
      if (move) {
        setGame(next);
        setMoves((old) => [`${move.color === "w" ? "White" : "Black"}: ${move.san}`, ...old].slice(0, 8));
        setNotice(next.isCheckmate() ? "Checkmate!" : next.isCheck() ? "Check!" : `${next.turn() === "w" ? "White" : "Black"} to move.`);
      }
      setSelected(null);
      return;
    }
    if (piece && piece.color === game.turn()) {
      setSelected(square);
      setNotice(`${square.toUpperCase()} selected · choose a highlighted square.`);
    } else {
      setSelected(null);
    }
  }

  function resetGame() {
    setGame(new Chess());
    setSelected(null);
    setMoves([]);
    setNotice("New game started. White to move.");
  }

  async function createRoom() {
    if (!supabase) {
      setNotice("Add your Supabase URL and publishable key to .env.local first.");
      return;
    }
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      if (!data.user) {
        const { error: signInError } = await supabase.auth.signInAnonymously();
        if (signInError) throw signInError;
      }
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) throw userError || new Error("Could not create a player session.");
      const code = Math.random().toString(36).slice(2, 8).toUpperCase();
      const { error: insertError } = await supabase.from("game_rooms").insert({
        invite_code: code,
        host_id: userData.user.id,
        game_state: new Chess().fen(),
        status: "waiting",
      });
      if (insertError) throw insertError;
      setRoomCode(code);
      setNotice(`Room ${code} created. Room syncing is ready for the next multiplayer step.`);
    } catch (error) {
      setNotice(error.message || "Could not create a room. Check your Supabase setup and policies.");
    } finally {
      setBusy(false);
    }
  }

  async function joinRoom() {
    if (!supabase || !roomInput.trim()) {
      setNotice("Enter a room code and configure Supabase to join.");
      return;
    }
    setBusy(true);
    try {
      const { data: sessionData } = await supabase.auth.getUser();
      if (!sessionData.user) {
        const { error: signInError } = await supabase.auth.signInAnonymously();
        if (signInError) throw signInError;
      }
      const { data, error } = await supabase.rpc("join_game_room", {
        p_invite_code: roomInput.trim().toUpperCase(),
      });
      if (error) throw error;
      const joined = Array.isArray(data) ? data[0] : data;
      if (!joined) throw new Error("Room not found, already full, or no longer waiting.");
      setRoomCode(joined.invite_code);
      setNotice(`Joined room ${joined.invite_code}. Live move syncing is the next multiplayer layer.`);
    } catch (error) {
      setNotice(error.message || "Could not join that room.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#"><span className="brand-mark">U</span><span>UNO<span className="brand-light">CHESS</span></span></a>
        <div className="topbar-right">
          <span className={`connection ${isSupabaseConfigured ? "online" : ""}`}><i />{isSupabaseConfigured ? "SUPABASE CONFIGURED" : "LOCAL PREVIEW"}</span>
          <button className="quiet-button" onClick={resetGame}>New game ↻</button>
        </div>
      </header>

      <section className="hero">
        <div>
          <div className="eyebrow"><span /> THE BOARD GAME REMIX</div>
          <h1>CHECKMATE.<br /><em>UNO.</em></h1>
          <p className="subtitle">Chess strategy meets the chaos of UNO.</p>
        </div>
        <div className="hero-stats">
          <div><strong>01</strong><span>LOCAL BOARD</span></div>
          <div><strong>∞</strong><span>WAYS TO PLAY</span></div>
        </div>
      </section>

      <section className="game-layout">
        <div className="board-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">LIVE MATCH</span><h2>The board</h2></div>
            <span className="turn-pill"><i /> {game.turn() === "w" ? "WHITE" : "BLACK"} TO MOVE</span>
          </div>
          <div className="board-frame">
            <div className="rank-labels">{[8,7,6,5,4,3,2,1].map((n) => <span key={n}>{n}</span>)}</div>
            <div className="chessboard">
              {board.map((row, rowIndex) => row.map((piece, colIndex) => {
                const square = `${"abcdefgh"[colIndex]}${8 - rowIndex}`;
                const dark = (rowIndex + colIndex) % 2 === 1;
                const isSelected = selected === square;
                const isTarget = legalTargets.includes(square);
                return <button key={square} aria-label={`${square} ${piece ? piece.color === "w" ? "white" : "black" : "empty"}`}
                  className={`square ${dark ? "dark" : "light"} ${isSelected ? "selected" : ""} ${isTarget ? "target" : ""}`}
                  onClick={() => selectSquare(square)}>
                  {piece && <span className={`piece ${piece.color === "w" ? "white-piece" : "black-piece"}`}>{PIECES[piece.color][piece.type]}</span>}
                  {isTarget && !piece && <span className="target-dot" />}
                  {colIndex === 0 && <span className="square-coord rank">{8-rowIndex}</span>}
                  {rowIndex === 7 && <span className="square-coord file">{"abcdefgh"[colIndex]}</span>}
                </button>;
              }))}
            </div>
          </div>
          <div className="board-footer"><span>♙ <b>White</b> · Standard chess movement</span><span>♟ <b>Black</b> · Standard chess movement</span></div>
        </div>

        <aside className="side-column">
          <section className="side-card player-card">
            <div className="panel-heading compact"><div><span className="eyebrow">PLAYER ONE</span><h2>You</h2></div><span className="avatar red-avatar">♔</span></div>
            <div className="player-meta"><span className="status-dot" /> Playing locally <span className="spacer" /> <b>WHITE</b></div>
          </section>
          <section className="side-card hand-card">
            <div className="panel-heading compact"><div><span className="eyebrow">YOUR HAND</span><h2>UNO cards <small>04</small></h2></div><span className="deck-count">DEMO</span></div>
            <div className="cards">
              {STARTER_HAND.map((card) => <button key={card.name} className={`uno-card ${card.color}`} title={card.hint} onClick={() => setNotice(`${card.name}: card effects are waiting for the agreed UnoChess rules.`)}>
                <span className="card-corner">{card.mark}</span><span className="card-oval">{card.mark}</span><b>{card.name}</b>
              </button>)}
            </div>
            <p className="muted-note">Cards are visual placeholders until the special-card rules are chosen.</p>
          </section>
          <section className="side-card room-card">
            <div className="panel-heading compact"><div><span className="eyebrow">PLAY WITH FRIENDS</span><h2>Multiplayer</h2></div><span className="people-icon">♟♟</span></div>
            <button className="primary-button" onClick={createRoom} disabled={busy}>{busy ? "WORKING..." : "＋ CREATE ROOM"}</button>
            <div className="join-row"><input aria-label="Room code" placeholder="ENTER ROOM CODE" value={roomInput} onChange={(e) => setRoomInput(e.target.value)} /><button onClick={joinRoom} disabled={busy}>JOIN</button></div>
            {roomCode && <div className="room-code">ROOM CODE <strong>{roomCode}</strong></div>}
          </section>
        </aside>
      </section>

      <section className="bottom-grid">
        <div className="notice-bar"><span className="notice-icon">✦</span><div><b>GAME STATUS</b><p>{notice}</p></div></div>
        <div className="history-card"><div className="eyebrow">MOVE HISTORY</div>{moves.length ? moves.map((move, i) => <p key={i}>{move}</p>) : <p className="muted-note">Moves will show up here.</p>}</div>
      </section>
      <footer><span>UNOCHESS <b>·</b> A WORK IN PROGRESS</span><span>BUILT FOR THE LOVE OF THE GAME</span></footer>
    </main>
  );
}

export default App;