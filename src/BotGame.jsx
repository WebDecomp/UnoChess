import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";

const opposite = color => color === "w" ? "b" : "w";
function makeDeck() {
  const cards = [];
  const colors = ["red", "blue", "yellow", "green"];
  for (let n = 0; n <= 9; n++) for (let i = 0; i < 9; i++) cards.push({ id: `${n}-${i}-${Math.random().toString(36).slice(2)}`, type: "number", name: String(n), moves: n, color: colors[i % 4] });
  for (let i = 0; i < 5; i++) cards.push({ id: `reverse-${i}-${Math.random().toString(36).slice(2)}`, type: "reverse", name: "REVERSE", moves: 0, color: colors[i % 4] });
  for (let i = 0; i < 5; i++) cards.push({ id: `remove-${i}-${Math.random().toString(36).slice(2)}`, type: "remove", name: "REMOVE 2", moves: 1, color: colors[i % 4] });
  for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
  return cards;
}
function dealCards(deck, count, hand = []) {
  const result = [...hand];
  while (result.length < count && deck.length) {
    const card = deck.pop();
    if (card.type === "reverse" && result.some(item => item.type === "reverse")) continue;
    result.push(card);
  }
  return result;
}
function withTurn(chess, color, clearEnPassant = true) {
  const fields = chess.fen().split(" ");
  fields[1] = color;
  if (clearEnPassant) fields[3] = "-";
  return new Chess(fields.join(" "));
}
function getEndMessage(chess, humanColor) {
  if (chess.isCheckmate()) return chess.turn() === humanColor ? "Checkmate — bot wins." : "Checkmate — you win!";
  if (chess.isStalemate()) return "Draw — stalemate.";
  if (chess.isDraw()) return "Draw — the game is drawn.";
  return null;
}
function chooseBotMove(chess, color) {
  const position = withTurn(chess, color, false);
  const moves = position.moves({ verbose: true });
  if (!moves.length) return null;
  // Prefer captures and checks, while retaining some unpredictability.
  const scored = moves.map(move => ({ move, score: (move.captured ? 3 : 0) + (move.san.includes("+") ? 2 : 0) + Math.random() * 2 }));
  scored.sort((a, b) => b.score - a.score);
  position.move(scored[0].move);
  return position;
}
export default function BotGame({ displayName, onExit }) {
  const deckRef = useRef(makeDeck());
  const engineRef = useRef(null);
  const engineReadyRef = useRef(false);
  const enginePendingRef = useRef(null);
  const [elo, setElo] = useState(1320);
  const [arrows, setArrows] = useState([]);
  const arrowStartRef = useRef(null);
  const startingHands = useRef(null);
  if (!startingHands.current) startingHands.current = { human: dealCards(deckRef.current, 10), bot: dealCards(deckRef.current, 10) };
  const humanDrawnForTurn = useRef(false);
  const [humanRefills, setHumanRefills] = useState(0);
  const [botRefills, setBotRefills] = useState(0);
  const [rescueAvailable, setRescueAvailable] = useState(false);
  const [skipHumanTurn, setSkipHumanTurn] = useState(false);
  const historyRef = useRef([]);
  const [deckCount, setDeckCount] = useState(80);
  const drawCard = () => {
    if (!deckRef.current.length) deckRef.current = makeDeck();
    const card = deckRef.current.pop();
    setDeckCount(deckRef.current.length);
    return card;
  };
  const [game, setGame] = useState(() => new Chess());
  const [humanColor, setHumanColor] = useState("w");
  const [active, setActive] = useState("human");
  const [card, setCard] = useState(null);
  const [hand, setHand] = useState(() => deckRef.current.splice(-10));
  const [botHand, setBotHand] = useState(() => deckRef.current.splice(-10));
  const [movesLeft, setMovesLeft] = useState(0);
  const [removeLeft, setRemoveLeft] = useState(0);
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState("Your first card will be drawn automatically.");
  const [winner, setWinner] = useState(null);
  const [lastMove, setLastMove] = useState(null);
  const [thinking, setThinking] = useState(false);
  const botColor = opposite(humanColor);
  useEffect(() => {
    let mounted = true;
    let engine;
    (async () => {
      try {
        engine = new Worker(`${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`);
        if (!mounted) { engine?.terminate?.(); return; }
        engineRef.current = engine;
        engine.onmessage = event => {
          const message = typeof event === "string" ? event : event?.data || "";
          if (message === "uciok") engine.postMessage("isready");
          if (message === "readyok") engineReadyRef.current = true;
          if (message.startsWith("bestmove ") && enginePendingRef.current) {
            const resolve = enginePendingRef.current; enginePendingRef.current = null; resolve(message.split(/\\s+/)[1]);
          }
        };
        engine.postMessage("uci");
      } catch (error) { console.error("Stockfish could not start:", error); }
    })();
    return () => { mounted = false; engineReadyRef.current = false; engine?.terminate?.(); engineRef.current = null; };
  }, []);
  function askStockfish(position, color) {
    return new Promise(resolve => {
      const engine = engineRef.current;
      if (!engine || !engineReadyRef.current || enginePendingRef.current) { resolve(null); return; }
      enginePendingRef.current = resolve;
      engine.postMessage("setoption name UCI_LimitStrength value true");
      engine.postMessage(`setoption name UCI_Elo value ${elo}`);
      engine.postMessage(`position fen ${withTurn(position, color, false).fen()}`);
      engine.postMessage("go movetime 900");
      setTimeout(() => { if (enginePendingRef.current === resolve) { enginePendingRef.current = null; resolve(null); } }, 5000);
    });
  }
  const removeMode = active === "human" && removeLeft > 0;
  const legalMoves = useMemo(() => {
    if (active !== "human" || !card || winner || removeMode) return [];
    return game.moves({ verbose: true }).filter(move => move.color === humanColor);
  }, [game, active, card, winner, removeMode, humanColor]);
  const targets = selected ? legalMoves.filter(move => move.from === selected).map(move => move.to) : [];
  const board = useMemo(() => game.board(), [game]);

  function endOrContinue(position, remaining) {
    const end = getEndMessage(position, humanColor);
    if (end) { setGame(position); setWinner(end.includes("you win") ? "human" : end.includes("bot wins") ? "bot" : "draw"); setNotice(end); setRescueAvailable(false); setCard(null); setMovesLeft(0); setRemoveLeft(0); setThinking(false); return; }
    if (remaining > 0) {
      const sameSide = withTurn(position, humanColor);
      setGame(sameSide); setMovesLeft(remaining); setSelected(null);
      setNotice(`${remaining} move(s) remaining on your card.`);
    } else {
      setGame(withTurn(position, botColor, false)); setCard(null); setMovesLeft(0); setRemoveLeft(0); setSelected(null);
      setNotice("Your turn is over. The bot is drawing its card…"); setActive("bot");
    }
  }

  useEffect(() => {
    if (active !== "human" || winner) return;
    if (skipHumanTurn) { setSkipHumanTurn(false); setNotice("Your turn was skipped by the checkmate Reverse penalty."); setActive("bot"); return; }
    if (!hand.length) {
      if (humanRefills >= 5) { setWinner("bot"); setNotice("You ran out of cards after your fifth refill. The bot wins."); return; }
      setHand(current => dealCards(deckRef.current, 5, current));
      setHumanRefills(value => value + 1);
      setNotice(`Hand empty: refill ${humanRefills + 1}/5 (5 cards).`);
    }
  }, [active, winner, hand.length]);

  function playCard(next) {
    if (active !== "human" || card || winner || !hand.some(item => item.id === next.id)) return;
    setHand(current => current.filter(item => item.id !== next.id));
    setCard(next);
    if (next.type === "reverse") {
      const newHumanColor = opposite(humanColor);
      setHumanColor(newHumanColor);
      setGame(current => withTurn(current, active === "human" ? opposite(newHumanColor) : newHumanColor, false));
      setNotice(`REVERSE! You now control ${newHumanColor === "w" ? "White" : "Black"}. No move this turn.`);
      setCard(null);
      setActive("bot");
    } else if (next.type === "remove") {
      setRemoveLeft(2); setMovesLeft(0);
      setNotice("REMOVE 2: choose two bot pieces. Then you get one chess move.");
    } else if (next.moves === 0) {
      setNotice("You drew 0. No chess moves this turn.");
      setGame(current => withTurn(current, botColor, false));
      setCard(null); setActive("bot");
    } else {
      setMovesLeft(next.moves);
      setNotice(`You drew ${next.name}. Make ${next.moves} legal chess move(s).`);
    }
  }


  function rescueCheckmate() {
    const reverse = rescueAvailable ? hand.find(item => item.type === "reverse") : null;
    if (!reverse || historyRef.current.length < 2) return;
    const fen = historyRef.current[historyRef.current.length - 2];
    historyRef.current.splice(-2, 2);
    setGame(new Chess(fen)); setHand(current => current.filter(item => item.id !== reverse.id));
    setWinner(null); setRescueAvailable(false); setCard(null); setSkipHumanTurn(true); setActive("bot"); setSelected(null); setLastMove(null);
    setNotice("CHECKMATE REVERSED. The last two chess moves were undone. Your next turn is skipped.");
  }
  // Bot draws from the same finite shuffled deck and resolves its whole turn.
  useEffect(() => {
    if (active !== "bot" || card || winner) return;
    setThinking(true);
    const timer = setTimeout(async () => {
      let available = [...botHand];
      if (!available.length) { if (botRefills >= 5) { setWinner("human"); setNotice("The bot ran out of cards after its fifth refill. You win!"); setThinking(false); return; } available = dealCards(deckRef.current, 5, available); setBotRefills(value => value + 1); }
      const next = available[Math.floor(Math.random() * available.length)];
      setBotHand(available.filter(item => item.id !== next.id));
      setCard(next);
      let position = new Chess(game.fen());
      const color = botColor;
      if (next.type === "reverse") {
        const newHumanColor = opposite(humanColor);
        setHumanColor(newHumanColor);
        setGame(current => withTurn(current, newHumanColor, false));
        setNotice(`Bot drew REVERSE. You now control ${newHumanColor === "w" ? "White" : "Black"}. No move this turn.`);
        setCard(null); setThinking(false); setActive("human"); return;
      }
      if (next.type === "number" && next.moves === 0) {
        setGame(withTurn(position, humanColor, false));
        setNotice("Bot drew 0. Your turn is next.");
        setCard(null); setThinking(false); setActive("human"); return;
      }
      if (next.type === "remove") {
        const victims = position.board().flatMap((row, r) => row.map((piece, c) => piece && piece.color === humanColor && piece.type !== "k" ? `${"abcdefgh"[c]}${8-r}` : null).filter(Boolean));
        for (let i = 0; i < 2 && victims.length; i++) {
          const index = Math.floor(Math.random() * victims.length);
          position.remove(victims[index]); victims.splice(index, 1);
        }
      }
      const count = next.type === "remove" ? 1 : next.moves;
      let completed = 0;
      for (let i = 0; i < count; i++) {
        const uciMove = await askStockfish(position, color);
        let moved = null;
        if (uciMove && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uciMove)) {
          const enginePosition = new Chess(position.fen());
          try {
            const applied = enginePosition.move({
              from: uciMove.slice(0, 2),
              to: uciMove.slice(2, 4),
              promotion: uciMove[4] || "q"
            });
            if (applied) moved = enginePosition;
          } catch { /* Fall back to a legal move if the engine response is unusable. */ }
        }
        if (!moved) moved = chooseBotMove(position, color);
        if (!moved) break;
        historyRef.current.push(position.fen());
        position = moved; completed++;
        const end = getEndMessage(position, humanColor);
        if (end) break;
        position = withTurn(position, color);
      }
      const end = getEndMessage(position, humanColor);
      setGame(position); setLastMove(null);
      if (end) {
        setWinner(end.includes("you win") ? "human" : end.includes("bot wins") ? "bot" : "draw");
        setNotice(end); setRescueAvailable(end.includes("bot wins") && hand.some(item => item.type === "reverse")); setCard(null); setThinking(false); return;
      }
      setGame(withTurn(position, humanColor, false));
      setNotice(`Bot completed its ${next.name} card (${completed} move(s)). Your turn is next.`);
      setCard(null); setThinking(false); setActive("human");
    }, 650);
    return () => clearTimeout(timer);
  }, [active, card, winner, game, humanColor, botColor, botHand]);

  function chooseSquare(square) {
    setArrows([]);
    if (active !== "human" || winner || !card || thinking) return;
    if (removeMode) {
      const piece = game.get(square);
      if (!piece || piece.color !== botColor || piece.type === "k") return;
      const next = new Chess(game.fen());
      next.remove(square);
      const remaining = removeLeft - 1;
      setGame(next); setRemoveLeft(remaining); setSelected(null);
      if (remaining === 0) { setMovesLeft(1); setNotice("Two pieces removed. Now make your one legal chess move."); }
      else setNotice("One piece removed. Choose one more opposing piece.");
      return;
    }
    if (selected && targets.includes(square)) {
      const move = legalMoves.find(item => item.from === selected && item.to === square);
      if (!move) return;
      const next = new Chess(game.fen());
      const played = next.move({ from: selected, to: square, promotion: "q" });
      setLastMove({ from: played.from, to: played.to });
      historyRef.current.push(game.fen());
      endOrContinue(next, movesLeft - 1);
      return;
    }
    const piece = game.get(square);
    if (piece && piece.color === humanColor) setSelected(selected === square ? null : square);
    else setSelected(null);
  }
  function onDragStart(event, square) {
    if (active !== "human" || !card || winner || thinking || removeMode || !legalMoves.some(move => move.from === square)) { event.preventDefault(); return; }
    setSelected(square);
    event.dataTransfer.setData("text/plain", square);
    event.dataTransfer.effectAllowed = "move";
  }
  function onDrop(event, target) {
    event.preventDefault();
    const from = event.dataTransfer.getData("text/plain");
    if (from && legalMoves.some(move => move.from === from && move.to === target)) {
      setSelected(from);
      const next = new Chess(game.fen());
      const played = next.move({ from, to: target, promotion: "q" });
      setLastMove({ from: played.from, to: played.to });
      endOrContinue(next, movesLeft - 1);
    }
  }
  function resign() {
    if (winner || !window.confirm("Resign this match? The bot will win.")) return;
    setWinner("bot"); setRescueAvailable(false); setCard(null); setMovesLeft(0); setRemoveLeft(0); setSelected(null); setThinking(false);
    setNotice("You resigned. The bot wins.");
  }
  function restart() {
    deckRef.current = makeDeck(); humanDrawnForTurn.current = false; setDeckCount(80); setGame(new Chess()); setHumanColor("w"); setActive("human");
    setHand(dealCards(deckRef.current, 10)); setBotHand(dealCards(deckRef.current, 10)); setHumanRefills(0); setBotRefills(0); historyRef.current=[]; setRescueAvailable(false); setSkipHumanTurn(false); setCard(null); setMovesLeft(0); setRemoveLeft(0); setSelected(null); setWinner(null); setLastMove(null);
    setArrows([]); setNotice("New match. Your first card will be drawn automatically.");
  }
  return <section className="bot-mode">
    <div className="bot-heading"><div><span className="eyebrow">SOLO PRACTICE</span><h2>Play vs Bot</h2><p className="muted-note">You: {displayName} · Opponent: UnoChess Bot</p></div><div style={{display:"flex",gap:8}}><button className="quiet-button" onClick={resign} disabled={!!winner}>Resign</button><button className="quiet-button" onClick={onExit}>Back to lobby</button></div></div>
    <div className="bot-layout"><div className="board-panel"><div className="panel-heading"><h2>Chessboard</h2><span className="turn-pill">{active === "human" ? "YOUR TURN" : "BOT TURN"} · {humanColor === "w" ? "WHITE" : "BLACK"} CONTROL</span></div>
      <div className="board-frame"><div className="rank-labels">{[8,7,6,5,4,3,2,1].map(n => <span key={n}>{n}</span>)}</div><div className="chessboard" onContextMenu={event => event.preventDefault()} onPointerDown={event => { if (event.button !== 2) return; const square = event.target.closest("[data-square]")?.dataset.square; if (!square) return; event.preventDefault(); arrowStartRef.current = square; event.currentTarget.setPointerCapture?.(event.pointerId); }} onPointerUp={event => { const from = arrowStartRef.current; if (!from) return; arrowStartRef.current = null; const rect = event.currentTarget.getBoundingClientRect(); const col = Math.max(0, Math.min(7, Math.floor((event.clientX - rect.left) / rect.width * 8))); const row = Math.max(0, Math.min(7, Math.floor((event.clientY - rect.top) / rect.height * 8))); const target = event.currentTarget.querySelectorAll("[data-square]")[row * 8 + col]?.dataset.square; if (target && target !== from) setArrows(current => current.some(a => a.from === from && a.to === target) ? current.filter(a => !(a.from === from && a.to === target)) : [...current.filter(a => !(a.from === from && a.to === target)), { from, to: target }]); }}>{Array.from({ length: 8 }, (_, displayRi) => Array.from({ length: 8 }, (_, displayCi) => {
        const ri = humanColor === "b" ? 7 - displayRi : displayRi;
        const ci = humanColor === "b" ? 7 - displayCi : displayCi;
        const piece = board[ri][ci];
        const square = `${"abcdefgh"[ci]}${8-ri}`;
        const isTarget = targets.includes(square);
        const canRemove = removeMode && piece && piece.color === botColor && piece.type !== "k";
        const canDrag = piece && piece.color === humanColor && legalMoves.some(move => move.from === square);
        return <button key={square} type="button" aria-label={`${square}${piece ? ` ${piece.color === "w" ? "white" : "black"} ${piece.type}` : ""}`} data-square={square} className={`square ${(ri+ci)%2 ? "dark" : "light"} ${selected === square ? "selected" : ""} ${isTarget ? "target" : ""} ${lastMove && (lastMove.from === square || lastMove.to === square) ? "last-move" : ""} ${canRemove ? "removable" : ""}`} onClick={() => chooseSquare(square)} onDragOver={event => { if (isTarget) event.preventDefault(); }} onDrop={event => onDrop(event, square)}>
          {piece && <img className="piece-svg" src={`${import.meta.env.BASE_URL}pieces/${piece.color}${piece.type.toUpperCase()}.svg`} alt="" draggable={!!canDrag} onDragStart={event => onDragStart(event, square)} style={{pointerEvents:"auto"}} />}
          {isTarget && <span className={piece ? "legal-capture" : "target-dot"} />}
          {canRemove && <span className="remove-mark">×</span>}
          {displayCi === 0 && <span className="square-coord rank">{humanColor === "b" ? displayRi + 1 : 8-displayRi}</span>}
          {displayRi === 7 && <span className="square-coord file">{"abcdefgh"[displayCi]}</span>}
        </button>;
      }))}<svg className="board-arrows" viewBox="0 0 800 800" preserveAspectRatio="none"><defs><marker id="uno-arrowhead" markerWidth="5" markerHeight="5" refX="3" refY="2.5" orient="auto"><path d="M0,0 L5,2.5 L0,5 Z" fill="#f2c94c" /></marker></defs>{arrows.map((arrow,index) => { const file=s=>s.charCodeAt(0)-97; const rank=s=>8-Number(s[1]); const flip=humanColor==="b"; const x1=((flip?7-file(arrow.from):file(arrow.from))*100)+50,y1=((flip?7-rank(arrow.from):rank(arrow.from))*100)+50,x2=((flip?7-file(arrow.to):file(arrow.to))*100)+50,y2=((flip?7-rank(arrow.to):rank(arrow.to))*100)+50; const dx=Math.abs(x2-x1),dy=Math.abs(y2-y1); const isKnight=(dx===200&&dy===100)||(dx===100&&dy===200); const points=isKnight?(dx>dy?`${x1},${y1} ${x2},${y1} ${x2},${y2}`:`${x1},${y1} ${x1},${y2} ${x2},${y2}`):`${x1},${y1} ${x2},${y2}`; return <polyline key={index} points={points} fill="none" stroke="#f2c94c" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" markerEnd="url(#uno-arrowhead)" />; })}</svg></div></div>
    </div><aside className="side-card bot-status"><span className="eyebrow">PLAYED CARD</span><label className="setting-label" htmlFor="bot-elo">STOCKFISH ELO · {elo}</label><select id="bot-elo" className="setting-input" value={elo} onChange={event=>setElo(Number(event.target.value))}><option value="1320">1320 · Beginner</option><option value="1400">1400 · Easy</option><option value="1600">1600 · Casual</option><option value="1800">1800 · Intermediate</option><option value="2000">2000 · Advanced</option><option value="2200">2200 · Strong</option><option value="2400">2400 · Expert</option><option value="2600">2600 · Master</option><option value="2800">2800 · Very strong</option><option value="3000">3000 · Elite</option><option value="3190">3190 · Maximum</option></select><p className="muted-note">Right-click and drag on the board to draw or erase arrows.</p><div className={`drawn-card ${card?.color || ""} ${card?.type || ""}`}><span>{card?.name || (active === "bot" ? "BOT THINKING" : "CHOOSE A CARD")}</span><small>{card?.type === "number" ? `${movesLeft} move(s) left` : card?.type === "remove" ? `Remove ${removeLeft} piece(s), then move` : card?.type === "reverse" ? "Swap colors · no move" : `Draw pile · ${deckCount} left`}</small></div>
      {active === "human" && !winner && <><span className="eyebrow hand-label">YOUR HAND · {hand.length} CARDS</span><div className="uno-hand">{hand.map(item => <button key={item.id} type="button" className={`uno-card ${item.color} ${item.type === "reverse" ? "wild" : ""}`} onClick={() => playCard(item)} disabled={!!card || thinking}><span className="card-corner">{item.name}</span><span className="card-oval">{item.name}</span><b>{item.type === "number" ? "CHESS MOVES" : item.type === "remove" ? "REMOVE 2" : "REVERSE"}</b></button>)}</div></>}<p className="muted-note">{winner ? winner === "human" ? "You won the match!" : winner === "bot" ? "The bot won this match." : "The match ended in a draw." : notice}</p>{removeMode && <p className="muted-note">Highlighted opposing pieces can be removed. Kings are protected.</p>}{winner && <>{rescueAvailable && <button className="primary-button" onClick={rescueCheckmate}>PLAY REVERSE · UNDO LAST 2</button>}<button className="primary-button" onClick={restart}>PLAY AGAIN</button></>}</aside></div>
  </section>;
}
