import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { isSupabaseConfigured, supabase } from "./lib/supabase.js";
import BotGame from "./BotGame.jsx";

const uid = () => Math.random().toString(36).slice(2,8).toUpperCase();
function makeDeck() {
  const deck=[]; const colors=["red","blue","yellow","green"];
  for(let n=0;n<=9;n++) for(let i=0;i<9;i++) deck.push({id:uid(),name:String(n),type:"number",moves:n,color:colors[i%4]});
  for(let i=0;i<5;i++) deck.push({id:uid(),name:"REVERSE",type:"reverse",moves:0,color:colors[i%4]});
  for(let i=0;i<5;i++) deck.push({id:uid(),name:"REMOVE 2",type:"remove",moves:1,color:colors[i%4]});
  for(let i=deck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]];}
  return deck;
}
function limitReverse(hand) { let seen=false; return (hand||[]).filter(item=>{if(item.type!=="reverse")return true;if(seen)return false;seen=true;return true;}); }
function freshState(playerId) {
  const deck=makeDeck(); const hand=limitReverse(deck.splice(-10));
  return {state:{fen:new Chess().fen(),discard:[],currentCard:null,whitePlayerId:playerId,blackPlayerId:null,winner:null,lastMove:null,movesRemaining:0,removalCount:0,refills:{},log:["Game created. White starts with 10 cards."]},hand,deck};
}
function colorForPlayer(data,id){return data?.whitePlayerId===id?"w":data?.blackPlayerId===id?"b":null;}
function withTurn(chess,color,clearEp=false){
  const fields=chess.fen().split(" ");
  fields[1]=color;
  if(clearEp)fields[3]="-";
  return new Chess(fields.join(" "));
}
function App() {
  const [game,setGame]=useState(()=>new Chess());
  const [gameData,setGameData]=useState(null);
  const [myCard,setMyCard]=useState(null);
  const [myHand,setMyHand]=useState([]);
  const [room,setRoom]=useState(null);
  const [user,setUser]=useState(null);
  const [selected,setSelected]=useState(null);
  const [removed,setRemoved]=useState([]);
  const [roomCode,setRoomCode]=useState("");
  const [roomInput,setRoomInput]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("Create a room or join a friend's room to start playing.");
  const [displayName,setDisplayName]=useState(()=>localStorage.getItem("unochess-name")||"Player");
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [botMode,setBotMode]=useState(false);
  const [channelStatus,setChannelStatus]=useState("offline");
  const resolvingCardId=useRef(null);
  const board=useMemo(()=>game.board(),[game]);
  const myColor=colorForPlayer(gameData,user?.id);
  const myTurn=!!room&&room.turn_user_id===user?.id&&room.status==="active";
  const card=myCard;
  const movesRemaining=gameData?.movesRemaining??0;
  const removeMode=card?.type==="remove" && (gameData?.removalCount??0)>0;
  const targets=useMemo(()=>selected?game.moves({square:selected,verbose:true}).map(m=>m.to):[],[game,selected]);
  const opponentId=room&&user?(room.host_id===user.id?room.guest_id:room.host_id):null;
  const opponentColor=myColor==="w"?"b":"w";

  useEffect(()=>{
    if(!supabase)return;
    supabase.auth.getUser().then(({data})=>{if(data.user)setUser(data.user);});
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>setUser(session?.user||null));
    return ()=>subscription.unsubscribe();
  },[]);

  useEffect(()=>{
    if(!room?.id||!supabase||!user)return;
    const channel=supabase.channel(`unochess-${room.id}`)
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"game_rooms",filter:`id=eq.${room.id}`},payload=>{
        setRoom(payload.new);setGameData(payload.new.game_data);setGame(new Chess(payload.new.game_data.fen));
        setSelected(null);setRemoved([]);
      })
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"game_hands",filter:`room_id=eq.${room.id}`},payload=>{
        if(payload.new.player_id===user.id)setMyHand(payload.new.hand||[]);
      }).subscribe(status=>setChannelStatus(status==="SUBSCRIBED"?"live":"connecting"));
    return ()=>{supabase.removeChannel(channel);setChannelStatus("offline");};
  },[room?.id,user?.id]);

  async function ensureUser(){
    if(!supabase)throw new Error("Online play is not configured yet.");
    let current=user;
    if(!current){const {data,error}=await supabase.auth.signInAnonymously();if(error)throw error;current=data.user;setUser(current);}
    return current;
  }
  async function createRoom(){
    setBusy(true);
    try{
      const player=await ensureUser(),code=uid(),initial=freshState(player.id);
      initial.state.whiteName=displayName;
      const {data,error}=await supabase.rpc("create_game_room",{p_invite_code:code,p_game_data:initial.state,p_hand:initial.hand,p_deck:initial.deck});
      if(error)throw error;
      const row=Array.isArray(data)?data[0]:data;
      setRoom(row);setGameData(row.game_data);setGame(new Chess(row.game_data.fen));setMyHand(initial.hand);setMyCard(null);setRoomCode(code);
      setNotice("Room created. Share the code with your opponent.");
    }catch(e){setNotice(e.message||"Could not create room.");}finally{setBusy(false);}
  }
  async function joinRoom(){
    setBusy(true);
    try{
      const player=await ensureUser(),code=roomInput.trim().toUpperCase();
      const {data:existing,error:lookupError}=await supabase.from("game_rooms").select("*").eq("invite_code",code).maybeSingle();
      if(lookupError)throw lookupError;
      let row=existing;
      if(!row||(row.host_id!==player.id&&row.guest_id!==player.id)){
        const {data,error}=await supabase.rpc("join_game_room",{p_invite_code:code});
        if(error)throw error;
        row=Array.isArray(data)?data[0]:data;
      }
      if(!row)throw new Error("Room not found, already full, or this code does not belong to you.");
      const {data:named,error:nameError}=await supabase.rpc("set_game_display_name",{p_room_id:row.id,p_display_name:displayName});
      if(nameError)throw nameError;
      row=Array.isArray(named)?named[0]:named;
      const {data:handRow,error:handError}=await supabase.from("game_hands").select("hand").eq("room_id",row.id).eq("player_id",player.id).single();
      if(handError)throw handError;
      setRoom(row);setGameData(row.game_data);setGame(new Chess(row.game_data.fen));setMyHand(limitReverse(handRow.hand||[]));setMyCard(null);setRoomCode(row.invite_code);
      setNotice("Joined the match. White moves first.");
    }catch(e){setNotice(e.message||"Could not join room.");}finally{setBusy(false);}
  }
  async function findRandomMatch(){
    setBusy(true);
    try{
      const player=await ensureUser(),code=uid(),initial=freshState(player.id);
      initial.state.whiteName=displayName;
      const {data,error}=await supabase.rpc("queue_random_match",{p_invite_code:code,p_game_data:initial.state,p_hand:initial.hand,p_deck:initial.deck,p_display_name:displayName});
      if(error)throw error;
      const row=Array.isArray(data)?data[0]:data;
      if(!row)throw new Error("Could not enter matchmaking. Try again.");
      let hand=initial.hand;
      if(row.host_id!==player.id){
        const {data:handRow,error:handError}=await supabase.from("game_hands").select("hand").eq("room_id",row.id).eq("player_id",player.id).single();
        if(handError)throw handError;
        hand=handRow.hand||[];
      }
      setRoom(row);setGameData(row.game_data);setGame(new Chess(row.game_data.fen));setMyHand(hand||[]);setMyCard(null);setRoomCode(row.invite_code);
      setNotice(row.status==="waiting"?"Searching for an opponent…":"Match found! Good luck.");
    }catch(e){setNotice(e.message||"Could not find a random match.");}
    finally{setBusy(false);}
  }
  async function leaveRandomQueue(){
    if(room?.status==="waiting"&&gameData?.matchmaking==="random"&&supabase){await supabase.rpc("cancel_random_match");}
    resetToLobby();
  }
  async function saveName(){
    const clean=displayName.trim().slice(0,20)||"Player";
    setDisplayName(clean);localStorage.setItem("unochess-name",clean);
    if(room&&user&&supabase){
      const {data,error}=await supabase.rpc("set_game_display_name",{p_room_id:room.id,p_display_name:clean});
      if(error){setNotice(error.message);return;}
      const row=Array.isArray(data)?data[0]:data;if(row){setRoom(row);setGameData(row.game_data);}
    }
    setSettingsOpen(false);setNotice("Display name saved.");
  }
  async function commitTurn(nextState,nextTurn,finished=false){
    if(!room||!user)return;
    setBusy(true);
    try{
      const {data,error}=await supabase.rpc("submit_game_turn",{
        p_room_id:room.id,p_expected_version:room.version,p_game_data:nextState,
        p_next_turn:nextTurn,p_my_hand:myHand,p_opponent_draw_count:0,p_draw_self:false,p_status:finished?"finished":"active"
      });
      if(error)throw error;
      const row=Array.isArray(data)?data[0]:data;
      if(!row)throw new Error("Turn was not saved. Refresh and try again.");
      const {data:handRow,error:handError}=await supabase.from("game_hands").select("hand").eq("room_id",row.id).eq("player_id",user.id).single();
      if(handError)throw handError;
      setRoom(row);setGameData(row.game_data);setGame(new Chess(row.game_data.fen));setMyHand(handRow.hand||[]);setMyCard(null);
      setSelected(null);setRemoved([]);
      setNotice(finished?(nextState.winner===user.id?"You won!":"Game over."):"Turn complete. Waiting for the next card.");
    }catch(e){resolvingCardId.current=null;setNotice(e.message||"Could not save turn.");}
    finally{setBusy(false);}
  }
  function addLog(data,message){data.log=[message,...(data.log||[])].slice(0,20);}
  async function finishTurn(nextGame,nextData,finished=false){
    const nextTurn=finished?room.turn_user_id:opponentId;
    if(finished)nextData.winner=user.id;
    nextData.fen=nextGame.fen();
    await commitTurn(nextData,nextTurn,finished);
  }
  async function playMove(square,fromSquare=selected){
    if(!fromSquare||!myTurn||busy||!game.moves({square:fromSquare,verbose:true}).some(m=>m.to===square)||!card)return;
    const nextGame=new Chess(game.fen());
    const move=nextGame.move({from:fromSquare,to:square,promotion:"q"});
    if(!move)return;
    const next=structuredClone(gameData);
    next.lastMove={from:move.from,to:move.to,san:move.san,by:user.id};
    const remaining=Math.max(0,(next.movesRemaining??0)-1);
    next.movesRemaining=remaining;
    addLog(next,`${myColor==="w"?"White":"Black"}: ${move.san} · ${remaining} move(s) left`);
    const mate=nextGame.isCheckmate();
    if(mate){next.discard=[...(next.discard||[]),card];next.currentCard=null;next.movesRemaining=0;next.winner=user.id;await finishTurn(nextGame,next,true);return;}
    if(remaining>0){
      const sameTurn=withTurn(nextGame,myColor,true);
      next.fen=sameTurn.fen();
      setGame(sameTurn);setGameData(next);setSelected(null);setNotice(`${remaining} move(s) remaining on your card.`);
      // Persist each move while keeping the same player in control.
      await saveIntermediate(next,sameTurn);
      return;
    }
    const nextGameForOpponent=withTurn(nextGame,opponentColor,false);
    next.discard=[...(next.discard||[]),card];
    next.currentCard=null;next.movesRemaining=0;next.removalCount=0;
    addLog(next,`${card.name} completed. Next player's turn.`);
    await finishTurn(nextGameForOpponent,next,false);
  }
  async function saveIntermediate(next,nextGame){
    setBusy(true);
    try{
      const {data,error}=await supabase.rpc("submit_game_turn",{
        p_room_id:room.id,p_expected_version:room.version,p_game_data:{...next,fen:nextGame.fen()},
        p_next_turn:user.id,p_my_hand:myHand,p_opponent_draw_count:0,p_draw_self:false,p_status:"active"
      });
      if(error)throw error;
      const row=Array.isArray(data)?data[0]:data;
      setRoom(row);setGameData(row.game_data);setGame(new Chess(row.game_data.fen));
      setSelected(null);setNotice(`${next.movesRemaining} move(s) remaining.`);
    }catch(e){resolvingCardId.current=null;setNotice(e.message||"Could not save move.");setGame(new Chess(room.game_data.fen));}
    finally{setBusy(false);}
  }
  async function removePiece(square){
    if(!removeMode||!myTurn||busy)return;
    const piece=game.get(square);
    if(!piece||piece.color!==opponentColor||piece.type==="k"||removed.includes(square))return;
    const nextRemoved=[...removed,square];
    const nextGame=new Chess(game.fen());
    nextGame.remove(square);
    setGame(nextGame);setRemoved(nextRemoved);setSelected(null);
    const next=structuredClone(gameData);
    next.removalCount=Math.max(0,2-nextRemoved.length);
    next.fen=nextGame.fen();
    addLog(next,`Removed opponent piece on ${square}.`);
    if(nextRemoved.length===2){
      next.movesRemaining=1;
      next.currentCard=card;
      await saveIntermediate(next,nextGame);
      setNotice("Two pieces removed. Now make your one chess move.");
    }else{
      setGameData(next);setNotice("Choose one more opposing piece to remove.");
      await saveIntermediate({...next,removalCount:1},nextGame);
    }
  }
  async function resolveCard(){
    if(!myTurn||!card||busy||gameData.cardResolved||resolvingCardId.current===card.id)return;
    resolvingCardId.current=card.id;
    const next=structuredClone(gameData);
    next.cardResolved=true;next.lastCardId=card.id;next.currentCard=card;setGameData(next);
    if(card.type==="reverse"){
      const old=next.whitePlayerId;next.whitePlayerId=next.blackPlayerId;next.blackPlayerId=old;
      next.discard=[...(next.discard||[]),card];next.currentCard=null;next.movesRemaining=0;
      addLog(next,"REVERSE — player colors swapped. No chess move this turn.");
      const sameBoard=withTurn(game,myColor,false);
      await finishTurn(sameBoard,next,false);
      return;
    }
    if(card.type==="remove"){
      next.removalCount=2;next.movesRemaining=0;
      setGameData(next);setNotice("Remove two opposing pieces, then make one chess move.");
      await saveIntermediate(next,game);
      return;
    }
    next.movesRemaining=card.moves;
    if(card.moves===0){
      next.discard=[...(next.discard||[]),card];next.currentCard=null;
      addLog(next,"0 card — no chess moves this turn.");
      const nextBoard=withTurn(game,opponentColor,false);
      await finishTurn(nextBoard,next,false);
    }else{
      setGameData(next);setNotice(`Your card is ${card.name}: make ${card.moves} chess move(s).`);
      await saveIntermediate(next,game);
    }
  }
  function onSquare(square){
    if(!room||!myTurn||busy||!card||!gameData.cardResolved)return;
    if(removeMode){removePiece(square);return;}
    if(selected&&targets.includes(square)){playMove(square);return;}
    const piece=game.get(square);
    if(piece&&piece.color===myColor){setSelected(square);return;}
    setSelected(null);
  }
  useEffect(()=>{
    if(myTurn&&card&&gameData&&gameData.lastCardId!==card.id){
      setGameData({...gameData,cardResolved:false,currentCard:card,lastCardId:card.id});
      return;
    }
    if(myTurn&&card&&gameData?.lastCardId===card.id&&!gameData.cardResolved&&!busy)resolveCard();
    // A newly drawn card is resolved automatically at the start of the player's turn.
  },[myTurn,card?.id,gameData?.lastCardId,gameData?.cardResolved,busy]);
  function selectHandCard(item){if(!myTurn||busy||myCard||!myHand.some(cardItem=>cardItem.id===item.id))return;setMyHand(current=>current.filter(cardItem=>cardItem.id!==item.id));setMyCard(item);setNotice(`Selected ${item.name}. Play its effect on the board.`);}
  async function resignMatch(){
    if(!room||!myTurn||busy||room.status!=="active"||!window.confirm("Resign this match? Your opponent will win."))return;
    const next=structuredClone(gameData||{});
    next.winner=opponentId;
    next.currentCard=null;next.movesRemaining=0;next.removalCount=0;
    addLog(next,`${displayName} resigned. ${myColor==="w"?"Black":"White"} wins.`);
    next.fen=game.fen();
    await commitTurn(next,opponentId,true);
    setNotice("You resigned. Your opponent wins.");
  }
  function resetToLobby(){setRoom(null);setGameData(null);setMyCard(null);setMyHand([]);setSelected(null);setRemoved([]);setRoomCode("");setGame(new Chess());setNotice("Create a room or join a friend's room to start playing.");}
  const copyCode=()=>{navigator.clipboard?.writeText(roomCode);setNotice(`Room code ${roomCode} copied.`);};
  const winnerText=room?.status==="finished"?(gameData?.winner===user?.id?"You won!":"You lost"):"";
  return <main className="app-shell">
    <header className="topbar"><a className="brand" href="https://webdecomp.github.io/UnoChess/"><span className="brand-mark">U</span><span>UNO<span className="brand-light">CHESS</span></span></a><div className="topbar-right"><span className={`connection ${channelStatus==="live"?"online":""}`}><i/>{room?channelStatus.toUpperCase():"SUPABASE READY"}</span><button className="quiet-button" onClick={()=>setSettingsOpen(true)}>Settings</button><button className="quiet-button" onClick={leaveRandomQueue}>Leave match</button></div></header>
    <section className="hero"><div><div className="eyebrow"><span/> CHESS MEETS CHAOS</div><h1>CHECKMATE.<br/><em>UNO.</em></h1><p className="subtitle">Draw a card. Make your moves. Change the board.</p></div><div className="hero-stats"><div><strong>1v1</strong><span>MULTIPLAYER</span></div><div><strong>RANDOM</strong><span>TURN CARDS</span></div></div></section>
    {botMode?<BotGame displayName={displayName} onExit={()=>setBotMode(false)}/>:!room?<section className="lobby"><div className="side-card lobby-card"><span className="eyebrow">START A MATCH</span><h2>Challenge a friend.</h2><p>Create a private room and send your friend the invite code.</p><button className="primary-button" disabled={busy||!isSupabaseConfigured} onClick={createRoom}>{busy?"CREATING...":"＋ CREATE PRIVATE ROOM"}</button><div className="mode-buttons"><button className="mode-button" disabled={busy||!isSupabaseConfigured} onClick={findRandomMatch}>⌕ FIND RANDOM PLAYER</button><button className="mode-button bot-button" onClick={()=>setBotMode(true)}>PLAY VS BOT</button></div><div className="join-row"><input placeholder="ENTER INVITE CODE" aria-label="Invite code" value={roomInput} onChange={e=>setRoomInput(e.target.value.toUpperCase())}/><button disabled={busy||!roomInput.trim()} onClick={joinRoom}>JOIN</button></div>{!isSupabaseConfigured&&<p className="muted-note">Online multiplayer is currently unavailable.</p>}</div><div className="side-card rules-card"><span className="eyebrow">HOW TO PLAY</span><h2>Cards control your turn.</h2><ul><li>Both players start with 10 cards. Reverse has a 5% chance of being drawn, and each player can hold at most one Reverse. When your hand empties, you get 5 more cards, up to five refills.</li><li>Number cards give you that many moves with your color.</li><li>Remove 2 lets you remove two opposing pieces, then make one chess move.</li><li>Reverse swaps the colors controlled by both players and gives you no move.</li><li>There is no draw button. Checkmate can be reversed by using a Reverse card.</li></ul></div></section>:<>
      <div className="match-bar"><div><span className="eyebrow">PRIVATE MATCH</span><strong>{roomCode}</strong><button className="copy-button" onClick={copyCode}>COPY CODE</button></div><div style={{display:"flex",alignItems:"center",gap:8}}><span className="turn-pill"><i/>{myTurn?"YOUR TURN":room.status==="waiting"?"WAITING FOR PLAYER":"OPPONENT'S TURN"}</span>{room.status==="active"&&<button className="quiet-button" onClick={resignMatch} disabled={!myTurn||busy}>Resign</button>}</div></div>
      <section className="game-layout"><div className="board-panel"><div className="panel-heading"><div><span className="eyebrow">LIVE MATCH</span><h2>Chessboard</h2></div><span className="turn-pill">{myColor==="w"?"WHITE":myColor==="b"?"BLACK":"SPECTATING"} CONTROL</span></div>
        <div className="board-frame"><div className="rank-labels">{[8,7,6,5,4,3,2,1].map(n=><span key={n}>{n}</span>)}</div><div className="chessboard">{board.map((row,ri)=>row.map((piece,ci)=>{const sq=`${"abcdefgh"[ci]}${8-ri}`,dark=(ri+ci)%2===1,target=targets.includes(sq),canRemove=removeMode&&piece&&piece.color===opponentColor&&piece.type!=="k";return <button key={sq} aria-label={sq} className={`square ${dark?"dark":"light"} ${selected===sq?"selected":""} ${target?"target":""}`} onClick={()=>onSquare(sq)} onDragOver={e=>{if(target)e.preventDefault();}} onDrop={e=>{e.preventDefault();const from=e.dataTransfer.getData("text/plain");if(from&&targets.includes(sq)){setSelected(from);playMove(sq,from);}}}>{piece&&<img className="piece-svg" src={`${import.meta.env.BASE_URL}pieces/${piece.color}${piece.type.toUpperCase()}.svg`} alt="" draggable={!!(myTurn&&card?.type!=="remove"&&piece.color===myColor&&game.moves({square:sq,verbose:true}).length)} style={{pointerEvents:"auto",cursor:"grab"}} onDragStart={e=>{const legal=game.moves({square:sq,verbose:true});if(!myTurn||busy||!card||removeMode||!legal.length){e.preventDefault();return;}setSelected(sq);e.dataTransfer.setData("text/plain",sq);e.dataTransfer.effectAllowed="move";}} />}{target&&!piece&&<span className="target-dot"/>}{target&&piece&&<span className="legal-capture"/>}{canRemove&&<span className="remove-mark">×</span>}{ci===0&&<span className="square-coord rank">{8-ri}</span>}{ri===7&&<span className="square-coord file">{"abcdefgh"[ci]}</span>}</button>}))}</div></div>
        <div className="board-footer"><span><b>White</b> · {gameData.whiteName|| (gameData.whitePlayerId===user?.id?displayName:"Opponent")}</span><span><b>Black</b> · {gameData.blackName|| (gameData.blackPlayerId===user?.id?displayName:"Opponent")}</span></div></div>
        <aside className="side-column"><section className="side-card hand-card"><div className="panel-heading compact"><div><span className="eyebrow">UNOCHESS HAND</span><h2>Your cards</h2></div><span className="deck-count">{myHand.length} CARDS</span></div>
          {card?<div className={`drawn-card ${card.color||"blue"} ${card.type}`}><span>{card.name}</span><small>{card.type==="number"?`${card.moves} chess move(s)`:card.type==="remove"?"Remove two pieces + one move":"Swap colors · no move"}</small></div>:<p className="muted-note">{myTurn?"Choose a card below to play.":"Waiting for your turn."}</p>}
          <div className="uno-hand">{myHand.map(item=><button key={item.id} type="button" className={`uno-card ${item.color||"blue"} ${item.type==="reverse"?"wild":""}`} onClick={()=>selectHandCard(item)} disabled={!myTurn||!!card||busy}><span className="card-corner">{item.name}</span><span className="card-oval">{item.name}</span><b>{item.type==="number"?"CHESS MOVES":item.type==="remove"?"REMOVE 2":"REVERSE"}</b></button>)}</div>
          <p className="muted-note">{removeMode?`Select ${gameData.removalCount} opposing piece(s), then make one chess move.`:card?.type==="number"?`${movesRemaining} move(s) remaining this turn.`:card?.type==="reverse"?"Colors swap automatically. No move this turn.":card?.type==="remove"?"Remove two opposing pieces, then make one chess move.":notice}</p>
        </section><section className="side-card top-card"><span className="eyebrow">TURN STATUS</span><h2>{winnerText|| (myTurn?"Your turn":room.status==="waiting"?"Waiting for opponent":"Opponent's turn")}</h2><p className="muted-note">{notice}</p></section></aside>
      </section></>}
    <section className="bottom-grid"><div className="notice-bar"><span className="notice-icon">✦</span><div><b>GAME RULES</b><p>Each turn begins with one required random card. Numbers grant that many moves; Remove 2 removes two enemy pieces and grants one move; Reverse swaps player colors and ends the turn without a move.</p></div></div><div className="history-card"><div className="eyebrow">MATCH LOG</div>{(gameData?.log||[]).slice(0,6).map((item,i)=><p key={i}>{item}</p>)}</div></section>
    {settingsOpen&&<div className="settings-backdrop" role="dialog" aria-modal="true" aria-label="Settings"><section className="side-card settings-panel"><div className="panel-heading"><div><span className="eyebrow">PLAYER SETTINGS</span><h2>Settings</h2></div><button className="quiet-button" onClick={()=>setSettingsOpen(false)}>Close</button></div><label className="setting-label" htmlFor="display-name">Display name</label><input id="display-name" className="setting-input" maxLength={20} value={displayName} onChange={e=>setDisplayName(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")saveName();}}/><p className="muted-note">This name is shown to other players in your matches. Up to 20 characters.</p><button className="primary-button" onClick={saveName}>SAVE SETTINGS</button></section></div>}
    <footer><span>UNOCHESS <b>·</b> PLAY YOUR MOVE</span><span>OFFICIAL SITE · PRIVATE REALTIME MATCHES</span></footer>
  </main>;
}
export default App;
