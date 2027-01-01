import { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";

const opposite=c=>c==="w"?"b":"w";
function makeDeck(){
 const deck=[];
 for(let n=0;n<=9;n++)for(let i=0;i<4;i++)deck.push({id:`${n}-${i}-${Math.random().toString(36).slice(2)}`,type:"number",name:String(n),moves:n});
 for(let i=0;i<4;i++){
  deck.push({id:`remove-${i}-${Math.random().toString(36).slice(2)}`,type:"remove",name:"REMOVE 2",moves:1});
  deck.push({id:`reverse-${i}-${Math.random().toString(36).slice(2)}`,type:"reverse",name:"REVERSE",moves:0});
 }
 for(let i=deck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]];}
 return deck;
}
function setSide(chess,color){const f=chess.fen().split(" ");f[1]=color;f[3]="-";return new Chess(f.join(" "));}
function randomMove(chess,color){const c=setSide(chess,color);const moves=c.moves({verbose:true});if(!moves.length)return null;const m=moves[Math.floor(Math.random()*moves.length)];c.move({from:m.from,to:m.to,promotion:"q"});return c;}
export default function BotGame({displayName,onExit}){
 const [game,setGame]=useState(()=>new Chess());
 const [deck,setDeck]=useState(()=>makeDeck());
 const drawCard=()=>{const source=deck.length?deck:makeDeck();const next=[...source];const drawn=next.pop();setDeck(next);return drawn;};
 const [humanColor,setHumanColor]=useState("w");
 const [active,setActive]=useState("human");
 const [card,setCard]=useState(null);
 const [movesLeft,setMovesLeft]=useState(0);
 const [removeLeft,setRemoveLeft]=useState(0);
 const [selected,setSelected]=useState(null);
 const [notice,setNotice]=useState("Your match is ready. Your first card will be drawn automatically.");
 const [winner,setWinner]=useState(null);
 const board=useMemo(()=>game.board(),[game]);
 const botColor=opposite(humanColor);
 const removeMode=active==="human"&&removeLeft>0;
 useEffect(()=>{
  if(active==="human"&&!card&&!winner){
   const next=drawCard();setCard(next);setNotice(`Your required card is ${next.name}.`);
   if(next.type==="reverse"){setHumanColor(c=>opposite(c));setNotice("REVERSE! You and the bot swapped colors. No move this turn.");setActive("bot");setCard(null);}
   else if(next.type==="remove"){setRemoveLeft(2);setMovesLeft(1);setNotice("Remove two bot pieces, then make one chess move.");}
   else if(next.moves===0){setNotice("You drew 0. No chess moves this turn.");setGame(g=>setSide(g,botColor));setActive("bot");setCard(null);}
   else setMovesLeft(next.moves);
  }
 },[active,card,winner]);
 useEffect(()=>{
  if(active!=="bot"||card||winner)return;
  const timer=setTimeout(()=>{
   const next=drawCard();setCard(next);setNotice(`Bot drew ${next.name}.`);
   let current=new Chess(game.fen());const color=botColor;
   if(next.type==="reverse"){
    setHumanColor(c=>opposite(c));setNotice("Bot played REVERSE. Player colors swapped.");setActive("human");setCard(null);return;
   }
   if(next.type==="number"&&next.moves===0){setGame(setSide(current,humanColor));setNotice("Bot drew 0. Your turn.");setActive("human");setCard(null);return;}
   let count=next.type==="remove"?1:next.moves;
   if(next.type==="remove"){
    const victims=current.board().flatMap((row,r)=>row.map((p,c)=>p&&p.color===humanColor&&p.type!=="k"?String.fromCharCode(97+c)+(8-r):null).filter(Boolean));
    for(let i=0;i<Math.min(2,victims.length);i++){const index=Math.floor(Math.random()*victims.length);current.remove(victims[index]);victims.splice(index,1);}
   }
   for(let i=0;i<count;i++){const moved=randomMove(current,color);if(!moved)break;current=moved;if(current.isCheckmate())break;current=setSide(current,color);}
   if(current.isCheckmate()){setWinner("bot");setGame(current);setNotice("Checkmate. The bot wins.");return;}
   setGame(setSide(current,humanColor));setNotice(`Bot finished its ${next.name} card. Your turn.`);setActive("human");setCard(null);
  },650);
  return ()=>clearTimeout(timer);
 },[active,card,winner,game,humanColor,botColor]);
 function finishHumanTurn(next){if(next.isCheckmate()){setWinner("human");setGame(next);setNotice("CHECKMATE! You win.");return;}setGame(setSide(next,botColor));setCard(null);setMovesLeft(0);setRemoveLeft(0);setSelected(null);setActive("bot");setNotice("Your turn is over. Bot is thinking…");}
 function clickSquare(square){
  if(active!=="human"||winner||!card)return;
  if(removeMode){const p=game.get(square);if(!p||p.color!==botColor||p.type==="k")return;const next=new Chess(game.fen());next.remove(square);setGame(next);setRemoveLeft(n=>n-1);if(removeLeft===1){setMovesLeft(1);setNotice("Two pieces removed. Make your one chess move.");}else setNotice("Choose one more bot piece.");return;}
  const p=game.get(square);
  if(selected){const next=new Chess(game.fen());try{next.move({from:selected,to:square,promotion:"q"});const left=movesLeft-1;setSelected(null);if(next.isCheckmate()){setWinner("human");setGame(next);setNotice("CHECKMATE! You win.");return;}if(left<=0)finishHumanTurn(next);else{setGame(setSide(next,humanColor));setMovesLeft(left);setNotice(`${left} move(s) left on your card.`);}return;}catch{}}
  if(p&&p.color===humanColor)setSelected(square);else setSelected(null);
 }
 return <section className="bot-mode">
  <div className="bot-heading"><div><span className="eyebrow">SOLO PRACTICE</span><h2>Play vs Bot</h2><p className="muted-note">You: {displayName} · Opponent: UnoChess Bot</p></div><button className="quiet-button" onClick={onExit}>Back to lobby</button></div>
  <div className="bot-layout"><div className="board-panel"><div className="panel-heading"><h2>Chessboard</h2><span className="turn-pill">{active==="human"?"YOUR TURN":"BOT TURN"} · {humanColor==="w"?"WHITE":"BLACK"} CONTROL</span></div>
   <div className="board-frame"><div className="rank-labels">{[8,7,6,5,4,3,2,1].map(n=><span key={n}>{n}</span>)}</div><div className="chessboard">{board.map((row,ri)=>row.map((piece,ci)=>{const sq=`${"abcdefgh"[ci]}${8-ri}`;return <button key={sq} className={`square ${(ri+ci)%2?"dark":"light"} ${selected===sq?"selected":""}`} onClick={()=>clickSquare(sq)}>{piece&&<img className="piece-svg" src={`${import.meta.env.BASE_URL}pieces/${piece.color}${piece.type.toUpperCase()}.svg`} alt="" draggable="false" />}{ri===0&&<span className="square-coord rank">{8-ri}</span>}{ri===7&&<span className="square-coord file">{"abcdefgh"[ci]}</span>}</button>}))}</div></div>
  </div><aside className="side-card bot-status"><span className="eyebrow">TURN CARD</span><div className={`drawn-card ${card?.type||""}`}><span>{card?.name||"WAITING"}</span><small>{card?.type==="number"?`${movesLeft} move(s) left`:card?.type==="remove"?`Remove ${removeLeft} piece(s), then move`:card?.type==="reverse"?"Swap colors · no move":"Card appears at turn start"}</small></div><p className="muted-note">{winner?winner==="human"?"You won the match!":"The bot won this match.":notice}</p>{winner&&<button className="primary-button" onClick={()=>{setGame(new Chess());setDeck(makeDeck());setHumanColor("w");setActive("human");setCard(null);setMovesLeft(0);setRemoveLeft(0);setWinner(null);setNotice("New match started. Your first card will be drawn automatically.");}}>PLAY AGAIN</button>}</aside></div>
 </section>;
}
