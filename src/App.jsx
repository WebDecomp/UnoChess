import { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import { isSupabaseConfigured, supabase } from "./lib/supabase.js";

const GLYPHS = { w:{k:"♔",q:"♕",r:"♖",b:"♗",n:"♘",p:"♙"}, b:{k:"♚",q:"♛",r:"♜",b:"♝",n:"♞",p:"♟"} };
const COLORS = ["red","blue","yellow","green"];
const COLOR_HEX = { red:"#ed4147", blue:"#2868c9", yellow:"#e8b932", green:"#26975d" };
const CARD_NAMES = ["0","1","2","3","4","5","6","7","8","9","SKIP","REVERSE","DRAW TWO"];
const uid = () => Math.random().toString(36).slice(2,8).toUpperCase();
function makeDeck() {
  const deck = [];
  COLORS.forEach(color => {
    CARD_NAMES.forEach((name, i) => {
      deck.push({id:uid(),color,name});
      if (i > 0) deck.push({id:uid(),color,name});
    });
  });
  for (let i=0;i<4;i++) deck.push({id:uid(),color:"wild",name:"WILD"},{id:uid(),color:"wild",name:"WILD DRAW FOUR"});
  return deck.sort(() => Math.random() - .5);
}
function drawCards(state, hand, count=1) {
  const next = structuredClone(state);
  const nextHand = [...hand];
  for (let i=0;i<count;i++) {
    if (!next.deck.length && next.discard.length > 1) {
      const top = next.discard.pop();
      next.deck = next.discard.splice(0).sort(() => Math.random() - .5);
      next.discard = top ? [top] : [];
    }
    const card = next.deck.pop();
    if (card) nextHand.push(card);
  }
  return {state:next,hand:nextHand};
}
function freshState() {
  const deck = makeDeck();
  const hand = [];
  for (let i=0;i<7;i++) hand.push(deck.pop());
  let first = deck.pop();
  if(first.color==="wild") first={...first,color:"red"};
  return {state:{fen:new Chess().fen(),deck,discard:[first],activeColor:first.color,activeSymbol:first.name,winner:null,lastMove:null,log:["Game created. White moves first."]},hand};
}
function cardPlayable(card, state) {
  return card.color === "wild" || card.color === state.activeColor || card.name === state.activeSymbol;
}
function applyCard(state, hand, cardId, chosenColor) {
  const next = structuredClone(state);
  const nextHand = [...hand];
  const index = nextHand.findIndex(c => c.id === cardId);
  if (index < 0) throw new Error("That card is not in your hand.");
  const card = nextHand[index];
  if (!cardPlayable(card,next)) throw new Error("Play a card that matches the color or symbol, or use a Wild.");
  nextHand.splice(index,1);
  next.discard.push(card);
  next.activeColor = card.color === "wild" ? chosenColor : card.color;
  next.activeSymbol = card.name;
  const skip = ["SKIP","REVERSE","DRAW TWO","WILD DRAW FOUR"].includes(card.name);
  const drawOpponent = card.name === "DRAW TWO" ? 2 : card.name === "WILD DRAW FOUR" ? 4 : 0;
  if (!nextHand.length) next.winner = true;
  next.log.unshift(`${card.name} played · ${card.color === "wild" ? chosenColor : card.color}`);
  return {state:next,hand:nextHand,skip,drawOpponent};
}
function App() {
  const [game,setGame] = useState(() => new Chess());
  const [gameData,setGameData] = useState(null);
  const [myHand,setMyHand] = useState([]);
  const [room,setRoom] = useState(null);
  const [user,setUser] = useState(null);
  const [selected,setSelected] = useState(null);
  const [selectedCard,setSelectedCard] = useState(null);
  const [wildColor,setWildColor] = useState("red");
  const [roomCode,setRoomCode] = useState("");
  const [roomInput,setRoomInput] = useState("");
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("Create a room or join a friend's room to start playing.");
  const [feed,setFeed] = useState([]);
  const [channelStatus,setChannelStatus] = useState("offline");
  const board = useMemo(()=>game.board(),[game]);
  const targets = useMemo(()=>selected ? game.moves({square:selected,verbose:true}).map(m=>m.to) : [],[game,selected]);
  const opponentId = room && user ? (room.host_id === user.id ? room.guest_id : room.host_id) : null;
  const myTurn = !!room && room.turn_user_id === user?.id && room.status === "active";
  
  const topCard = gameData?.discard?.at(-1);

  useEffect(()=>{
    if (!supabase) return;
    supabase.auth.getUser().then(({data})=>{ if(data.user) setUser(data.user); });
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>setUser(session?.user || null));
    return ()=>subscription.unsubscribe();
  },[]);

  useEffect(()=>{
    if (!room?.id || !supabase || !user) return;
    const channel=supabase.channel(`unochess-${room.id}`)
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"game_rooms",filter:`id=eq.${room.id}`},payload=>{
        setRoom(payload.new);
        setGameData(payload.new.game_data);
        setGame(new Chess(payload.new.game_data.fen));
        setSelected(null); setSelectedCard(null);
      })
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"game_hands",filter:`room_id=eq.${room.id}`},payload=>{
        if(payload.new.player_id===user.id) setMyHand(payload.new.hand || []);
      }).subscribe(status=>setChannelStatus(status==="SUBSCRIBED"?"live":"connecting"));
    return ()=>{supabase.removeChannel(channel);setChannelStatus("offline");};
  },[room?.id,user?.id]);

  async function ensureUser() {
    if (!supabase) throw new Error("Supabase is not configured. Set the environment variables first.");
    let current=user;
    if (!current) {
      const {data,error}=await supabase.auth.signInAnonymously();
      if(error) throw error;
      current=data.user;
      setUser(current);
    }
    return current;
  }
  async function createRoom() {
    setBusy(true);
    try {
      const player=await ensureUser();
      const code=uid();
      const initial=freshState();
      const {data,error}=await supabase.rpc("create_game_room",{p_invite_code:code,p_game_data:initial.state,p_hand:initial.hand});
      if(error) throw error;
      const row=Array.isArray(data)?data[0]:data;
      setRoom(row);setGameData(row.game_data);setGame(new Chess(row.game_data.fen));setMyHand(initial.hand);setRoomCode(code);
      setNotice("Room created. Share the code with your opponent.");
    } catch(e){setNotice(e.message || "Could not create room.");}
    finally{setBusy(false);}
  }
  async function joinRoom() {
    setBusy(true);
    try {
      const player=await ensureUser();
      const code=roomInput.trim().toUpperCase();
      const {data:existing,error:lookupError}=await supabase.from("game_rooms").select("*").eq("invite_code",code).maybeSingle();
      if(lookupError) throw lookupError;
      let row=existing;
      if(!row) {
        const {data,error}=await supabase.rpc("join_game_room",{p_invite_code:code});
        if(error) throw error;
        row=Array.isArray(data)?data[0]:data;
      }
      if(!row) throw new Error("Room not found, already full, or this code does not belong to you.");
      const {data:handRow,error:handError}=await supabase.from("game_hands").select("hand").eq("room_id",row.id).eq("player_id",player.id).single();
      if(handError) throw handError;
      setRoom(row);setGameData(row.game_data);setGame(new Chess(row.game_data.fen));setMyHand(handRow.hand || []);setRoomCode(row.invite_code);
      setNotice("Joined the match. White moves first.");
    } catch(e){setNotice(e.message || "Could not join room.");}
    finally{setBusy(false);}
  }
  async function commitTurn(nextState,nextTurn,nextHand,drawOpponent=0,finished=false) {
    if (!room || !user) return;
    setBusy(true);
    try {
      const {data,error}=await supabase.rpc("submit_game_turn",{
        p_room_id:room.id,p_expected_version:room.version,p_game_data:nextState,
        p_next_turn:nextTurn,p_my_hand:nextHand,p_opponent_draw_count:drawOpponent,p_status:finished?"finished":"active"
      });
      if(error) throw error;
      const row=Array.isArray(data)?data[0]:data;
      if(!row) throw new Error("Turn was not saved. Refresh and try again.");
      setRoom(row);setGameData(row.game_data);setGame(new Chess(row.game_data.fen));setMyHand(nextHand);
      setSelected(null);setSelectedCard(null);
      setNotice(finished?"Checkmate! The match is over.":"Move saved. Waiting for the other player.");
    } catch(e){setGame(new Chess(room.game_data.fen));setNotice(e.message || "Could not save move.");}
    finally{setBusy(false);}
  }
  async function moveTo(square) {
    if(!selected || !targets.includes(square) || !myTurn || busy) return;
    const nextGame=new Chess(game.fen());
    const move=nextGame.move({from:selected,to:square,promotion:"q"});
    if(!move) return;
    const next=structuredClone(gameData);
    next.fen=nextGame.fen();
    next.lastMove={from:move.from,to:move.to,san:move.san,by:user.id};
    next.log.unshift(`${move.color==="w"?"White":"Black"}: ${move.san}`);
    let nextTurn=opponentId;
    let nextHand=[...myHand];
    let opponentDraw=0;
    if(selectedCard) {
      try {
        const applied=applyCard(next,nextHand,selectedCard,wildColor);
        Object.assign(next,applied.state);
        nextHand=applied.hand;
        opponentDraw=applied.drawOpponent;
        if(applied.skip) nextTurn=user.id;
      } catch(e){setNotice(e.message);return;}
    }
    if(nextHand.length){const drawn=drawCards(next,nextHand,1);Object.assign(next,drawn.state);nextHand=drawn.hand;}
    const finished=nextGame.isCheckmate() || next.winner;
    if(nextGame.isCheckmate() || next.winner) next.winner=user.id;
    setGame(nextGame);
    await commitTurn(next,nextTurn,nextHand,opponentDraw,!!finished);
  }
  function onSquare(square) {
    if(!room || !myTurn || busy) return;
    if(selected && targets.includes(square)){moveTo(square);return;}
    const piece=game.get(square);
    if(piece && piece.color===game.turn()){setSelected(square);return;}
    setSelected(null);
  }
  function resetToLobby(){setRoom(null);setGameData(null);setMyHand([]);setSelected(null);setSelectedCard(null);setRoomCode("");setGame(new Chess());setNotice("Create a room or join a friend's room to start playing.");}
  const copyCode=()=>{navigator.clipboard?.writeText(roomCode);setNotice(`Room code ${roomCode} copied.`);};

  return <main className="app-shell">
    <header className="topbar">
      <a className="brand" href="#"><span className="brand-mark">U</span><span>UNO<span className="brand-light">CHESS</span></span></a>
      <div className="topbar-right"><span className={`connection ${channelStatus==="live"?"online":""}`}><i/>{room?channelStatus.toUpperCase():"SUPABASE READY"}</span><button className="quiet-button" onClick={resetToLobby}>Leave match</button></div>
    </header>
    <section className="hero"><div><div className="eyebrow"><span/> CHESS MEETS UNO</div><h1>CHECKMATE.<br/><em>UNO.</em></h1><p className="subtitle">Classic chess. Chaotic cards. One winner.</p></div><div className="hero-stats"><div><strong>1v1</strong><span>MULTIPLAYER</span></div><div><strong>108</strong><span>UNO CARDS</span></div></div></section>

    {!room ? <section className="lobby">
      <div className="side-card lobby-card"><span className="eyebrow">START A MATCH</span><h2>Challenge a friend.</h2><p>Create a private room and send your friend the invite code.</p><button className="primary-button" disabled={busy || !isSupabaseConfigured} onClick={createRoom}>{busy?"CREATING...":"＋ CREATE PRIVATE ROOM"}</button>
        <div className="join-row"><input placeholder="ENTER INVITE CODE" aria-label="Invite code" value={roomInput} onChange={e=>setRoomInput(e.target.value.toUpperCase())}/><button disabled={busy || !roomInput.trim()} onClick={joinRoom}>JOIN</button></div>
        {!isSupabaseConfigured && <p className="muted-note">Supabase environment variables are required to play online.</p>}
      </div>
      <div className="side-card rules-card"><span className="eyebrow">HOW TO PLAY</span><h2>Chess rules. UNO twists.</h2><ul><li>Move one chess piece each turn.</li><li>You can play one matching UNO card with your move.</li><li>Draw one card after each turn.</li><li>Checkmate wins. Empty your hand to win too.</li></ul></div>
    </section> : <>
      <div className="match-bar"><div><span className="eyebrow">PRIVATE MATCH</span><strong>{roomCode}</strong><button className="copy-button" onClick={copyCode}>COPY CODE</button></div><span className="turn-pill"><i/>{myTurn?"YOUR TURN":room.status==="waiting"?"WAITING FOR PLAYER":"OPPONENT'S TURN"}</span></div>
      <section className="game-layout">
        <div className="board-panel"><div className="panel-heading"><div><span className="eyebrow">LIVE MATCH</span><h2>Chessboard</h2></div><span className="turn-pill">{game.turn()==="w"?"WHITE":"BLACK"} TO MOVE</span></div>
          <div className="board-frame"><div className="rank-labels">{[8,7,6,5,4,3,2,1].map(n=><span key={n}>{n}</span>)}</div><div className="chessboard">{board.map((row,ri)=>row.map((piece,ci)=>{const sq=`${"abcdefgh"[ci]}${8-ri}`;const dark=(ri+ci)%2===1;const target=targets.includes(sq);return <button key={sq} aria-label={sq} className={`square ${dark?"dark":"light"} ${selected===sq?"selected":""} ${target?"target":""}`} onClick={()=>onSquare(sq)}>{piece&&<span className={`piece ${piece.color==="w"?"white-piece":"black-piece"}`}>{GLYPHS[piece.color][piece.type]}</span>}{target&&!piece&&<span className="target-dot"/>}{ci===0&&<span className="square-coord rank">{8-ri}</span>}{ri===7&&<span className="square-coord file">{"abcdefgh"[ci]}</span>}</button>}))}</div></div>
          <div className="board-footer"><span>♙ <b>White</b> · {room.host_id===user?.id?"You":"Opponent"}</span><span>♟ <b>Black</b> · {room.guest_id===user?.id?"You":"Opponent"}</span></div>
        </div>
        <aside className="side-column">
          <section className="side-card hand-card"><div className="panel-heading compact"><div><span className="eyebrow">YOUR HAND</span><h2>UNO cards <small>{myHand.length}</small></h2></div><span className="deck-count">{myTurn?"YOUR TURN":"WAIT"}</span></div>
            <div className="cards">{myHand.map(card=><button key={card.id} disabled={!myTurn || !cardPlayable(card,gameData)} className={`uno-card ${card.color==="wild"?"wild":card.color} ${selectedCard===card.id?"card-selected":""}`} onClick={()=>setSelectedCard(selectedCard===card.id?null:card.id)}><span className="card-corner">{card.name==="WILD DRAW FOUR"?"+4":card.name==="DRAW TWO"?"+2":card.name==="REVERSE"?"↶":card.name==="SKIP"?"⊘":card.name}</span><span className="card-oval">{card.name==="WILD"?"✦":card.name==="WILD DRAW FOUR"?"+4":card.name==="REVERSE"?"↶":card.name==="SKIP"?"⊘":card.name==="DRAW TWO"?"+2":card.name}</span><b>{card.name}</b></button>)}</div>
            {selectedCard&&<div className="card-action"><p>Selected: <b>{myHand.find(c=>c.id===selectedCard)?.name}</b>. Make a chess move to play it.</p>{myHand.find(c=>c.id===selectedCard)?.color==="wild"&&<div className="color-picker">{COLORS.map(c=><button key={c} aria-label={c} style={{background:COLOR_HEX[c]}} className={wildColor===c?"chosen":""} onClick={()=>setWildColor(c)}/>)}</div>}</div>}
            <p className="muted-note">Choose a playable card, then make your chess move. Matching color or symbol required.</p>
          </section>
          <section className="side-card top-card"><span className="eyebrow">TOP OF DISCARD PILE</span>{topCard&&<div className={`top-uno-card ${topCard.color==="wild"?"wild":topCard.color}`}><span>{topCard.name}</span><b>{gameData.activeColor?.toUpperCase()}</b></div>}<p className="muted-note">Current color: <b>{gameData.activeColor?.toUpperCase()}</b></p></section>
          <section className="side-card room-card"><span className="eyebrow">MATCH STATUS</span><h2>{room.status==="waiting"?"Waiting for opponent":room.status==="finished"?(gameData.winner===user?.id?"You won!":"You lost") :myTurn?"Your move":"Opponent's move"}</h2><p className="muted-note">{notice}</p></section>
        </aside>
      </section>
    </>}
    <section className="bottom-grid"><div className="notice-bar"><span className="notice-icon">✦</span><div><b>GAME RULES</b><p>Skip and Reverse give you another turn. Draw Two / Wild Draw Four make your opponent draw and lose their turn. Checkmate or empty your hand to win.</p></div></div><div className="history-card"><div className="eyebrow">MATCH LOG</div>{(gameData?.log||feed).slice(0,6).map((item,i)=><p key={i}>{item}</p>)}</div></section>
    <footer><span>UNOCHESS <b>·</b> PLAY YOUR MOVE</span><span>PRIVATE ROOMS · REALTIME MATCHES</span></footer>
  </main>;
}
export default App;