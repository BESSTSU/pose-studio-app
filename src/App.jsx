import { useState, useRef, useEffect, useCallback } from "react";

// ─── Pose connections (MediaPipe 33-point model) ───────────────────────────
const CONNECTIONS = [
  [11,12],[11,13],[13,15],[12,14],[14,16],
  [11,23],[12,24],[23,24],[23,25],[24,26],
  [25,27],[26,28],[27,29],[28,30],[29,31],[30,32],
  [0,11],[0,12],
];

// ─── Reference poses (8 warm-up moves, defined by joint angles) ──────────
const MOVES = [
  {
    id:"arms_up", name:"Arms Up", emoji:"🙌", duration:3,
    hint:"Raise both arms above your head",
    check:(lm)=>{
      if(!lm) return 0;
      const leftUp  = lm[15].y < lm[11].y - 0.1;
      const rightUp = lm[16].y < lm[12].y - 0.1;
      const score   = (leftUp?50:0)+(rightUp?50:0);
      return score;
    }
  },
  {
    id:"arms_out", name:"Arms Out", emoji:"✈️", duration:3,
    hint:"Stretch both arms out to the sides",
    check:(lm)=>{
      if(!lm) return 0;
      const leftOut  = Math.abs(lm[15].x - lm[11].x) > 0.18;
      const rightOut = Math.abs(lm[16].x - lm[12].x) > 0.18;
      return (leftOut?50:0)+(rightOut?50:0);
    }
  },
  {
    id:"hands_hips", name:"Hands on Hips", emoji:"🕺", duration:3,
    hint:"Put your hands on your hips",
    check:(lm)=>{
      if(!lm) return 0;
      const lClose = Math.abs(lm[15].x-lm[23].x)<0.12 && Math.abs(lm[15].y-lm[23].y)<0.15;
      const rClose = Math.abs(lm[16].x-lm[24].x)<0.12 && Math.abs(lm[16].y-lm[24].y)<0.15;
      return (lClose?50:0)+(rClose?50:0);
    }
  },
  {
    id:"left_arm_up", name:"Left Arm Up", emoji:"🙋", duration:3,
    hint:"Raise your left arm high",
    check:(lm)=>{
      if(!lm) return 0;
      const up   = lm[15].y < lm[11].y - 0.12;
      const down = lm[16].y > lm[12].y - 0.05;
      return (up?70:0)+(down?30:0);
    }
  },
  {
    id:"right_arm_up", name:"Right Arm Up", emoji:"🙋", duration:3,
    hint:"Raise your right arm high",
    check:(lm)=>{
      if(!lm) return 0;
      const up   = lm[16].y < lm[12].y - 0.12;
      const down = lm[15].y > lm[11].y - 0.05;
      return (up?70:0)+(down?30:0);
    }
  },
  {
    id:"squat", name:"Power Squat", emoji:"🏋️", duration:4,
    hint:"Bend your knees into a squat",
    check:(lm)=>{
      if(!lm) return 0;
      const lBend = lm[25].y > lm[23].y + 0.06;
      const rBend = lm[26].y > lm[24].y + 0.06;
      return (lBend?50:0)+(rBend?50:0);
    }
  },
  {
    id:"reach_right", name:"Reach Right", emoji:"➡️", duration:3,
    hint:"Lean and reach to your right",
    check:(lm)=>{
      if(!lm) return 0;
      const reach = lm[16].x < lm[12].x - 0.08;
      const tilt  = lm[12].y < lm[11].y - 0.02;
      return (reach?60:0)+(tilt?40:0);
    }
  },
  {
    id:"reach_left", name:"Reach Left", emoji:"⬅️", duration:3,
    hint:"Lean and reach to your left",
    check:(lm)=>{
      if(!lm) return 0;
      const reach = lm[15].x > lm[11].x + 0.08;
      const tilt  = lm[11].y < lm[12].y - 0.02;
      return (reach?60:0)+(tilt?40:0);
    }
  },
];

// ─── Fake leaderboard seed ────────────────────────────────────────────────
const SEED_BOARD = [
  { name:"AIR", score:9240, rank:1 },
  { name:"ZEN", score:8810, rank:2 },
  { name:"KAI", score:8120, rank:3 },
  { name:"SKY", score:7650, rank:4 },
  { name:"MAX", score:7200, rank:5 },
];

// ─── Colour helpers ───────────────────────────────────────────────────────
const scoreColor = (s) => s>=80?"#22ff88":s>=50?"#ffdd00":"#ff4466";
const lerp = (a,b,t) => a+(b-a)*t;

// ─── Component ────────────────────────────────────────────────────────────
export default function WarmUpGame() {
  // scene: "intro" | "loading" | "countdown" | "playing" | "results"
  const [scene, setScene]           = useState("intro");
  const [playerName, setPlayerName] = useState("");
  const [mpLoaded, setMpLoaded]     = useState(false);
  const [camReady, setCamReady]     = useState(false);
  const [countdown, setCountdown]   = useState(3);
  const [moveIdx, setMoveIdx]       = useState(0);
  const [moveTimer, setMoveTimer]   = useState(0);
  const [liveScore, setLiveScore]   = useState(0);
  const [moveScores, setMoveScores] = useState([]);
  const [totalScore, setTotalScore] = useState(0);
  const [leaderboard, setLeaderboard] = useState(SEED_BOARD);
  const [particles, setParticles]   = useState([]);
  const [streakCount, setStreakCount] = useState(0);
  const [showStreak, setShowStreak] = useState(false);

  const videoRef   = useRef(null);
  const canvasRef  = useRef(null);    // mirrored webcam
  const overlayRef = useRef(null);    // skeleton overlay
  const streamRef  = useRef(null);
  const poseRef    = useRef(null);
  const animRef    = useRef(null);
  const landmarksRef = useRef(null);
  const sceneRef   = useRef("intro");
  const moveIdxRef = useRef(0);
  const liveScoreRef = useRef(0);
  const moveAccumRef = useRef([]);
  const timerRef   = useRef(null);

  useEffect(() => { sceneRef.current = scene; }, [scene]);
  useEffect(() => { moveIdxRef.current = moveIdx; }, [moveIdx]);

  // ── Load MediaPipe scripts ──────────────────────────────────────────────
  useEffect(() => {
    const s3 = document.createElement("script");
    s3.src = "https://cdn.jsdelivr.net/npm/@mediapipe/pose/pose.js";
    s3.onload = () => setMpLoaded(true);
    document.body.appendChild(s3);
    return () => { try { document.body.removeChild(s3); } catch(_){} };
  }, []);

  // ── Init camera + pose (once mpLoaded AND scene moves past intro) ───────
  useEffect(() => {
    if (!mpLoaded) return;
    let alive = true;

    async function boot() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width:640, height:480, facingMode:"user" } });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        // eslint-disable-next-line no-undef
        const p = new Pose({ locateFile: f=>`https://cdn.jsdelivr.net/npm/@mediapipe/pose/${f}` });
        p.setOptions({ modelComplexity:1, smoothLandmarks:true, minDetectionConfidence:0.6, minTrackingConfidence:0.6 });
        p.onResults(handlePoseResults);
        poseRef.current = p;

        const loop = async () => {
          if (!alive) return;
          if (videoRef.current?.readyState >= 2) await p.send({ image: videoRef.current });
          animRef.current = requestAnimationFrame(loop);
        };
        loop();
        setCamReady(true);
      } catch(e) {
        console.error(e);
      }
    }
    boot();
    return () => {
      alive = false;
      cancelAnimationFrame(animRef.current);
      streamRef.current?.getTracks().forEach(t=>t.stop());
    };
  }, [mpLoaded]);

  // ── Mirror webcam to canvas ────────────────────────────────────────────
  useEffect(() => {
    const vid = videoRef.current;
    const cvs = canvasRef.current;
    if (!vid || !cvs) return;
    let raf;
    const draw = () => {
      const ctx = cvs.getContext("2d");
      ctx.save(); ctx.scale(-1,1);
      ctx.drawImage(vid, -cvs.width, 0, cvs.width, cvs.height);
      ctx.restore();
      raf = requestAnimationFrame(draw);
    };
    vid.addEventListener("loadeddata", draw);
    return () => { cancelAnimationFrame(raf); };
  }, []);

  // ── Pose result handler ────────────────────────────────────────────────
  const handlePoseResults = useCallback((results) => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const ctx = overlay.getContext("2d");
    ctx.clearRect(0,0,overlay.width,overlay.height);

    if (!results.poseLandmarks) { landmarksRef.current = null; return; }
    const lm = results.poseLandmarks;
    landmarksRef.current = lm;

    if (sceneRef.current !== "playing") return;

    // Evaluate current move
    const move  = MOVES[moveIdxRef.current];
    const score = move ? Math.min(100, move.check(lm)) : 0;
    liveScoreRef.current = score;
    setLiveScore(score);

    // Draw skeleton coloured by score
    const good = score >= 70;
    CONNECTIONS.forEach(([a,b]) => {
      if (!lm[a]||!lm[b]) return;
      if (lm[a].visibility<0.3||lm[b].visibility<0.3) return;
      const x1 = (1-lm[a].x)*overlay.width, y1 = lm[a].y*overlay.height;
      const x2 = (1-lm[b].x)*overlay.width, y2 = lm[b].y*overlay.height;
      ctx.beginPath();
      ctx.moveTo(x1,y1); ctx.lineTo(x2,y2);
      ctx.strokeStyle = good ? "#22ff88cc" : "#ff4466cc";
      ctx.lineWidth = 3; ctx.stroke();
    });
    lm.forEach((pt,i) => {
      if (pt.visibility < 0.3) return;
      const x = (1-pt.x)*overlay.width, y = pt.y*overlay.height;
      ctx.beginPath();
      ctx.arc(x,y,i===0?8:5,0,Math.PI*2);
      ctx.fillStyle = good ? "#22ff88" : "#ff4466";
      ctx.fill();
    });

    // Score bar visual ring
    const cx=overlay.width-52, cy=52, r=36;
    ctx.beginPath();
    ctx.arc(cx,cy,r,0,Math.PI*2);
    ctx.strokeStyle="#ffffff22"; ctx.lineWidth=6; ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx,cy,r,-Math.PI/2,-Math.PI/2+(Math.PI*2*(score/100)));
    ctx.strokeStyle=scoreColor(score); ctx.lineWidth=6;
    ctx.lineCap="round"; ctx.stroke();
    ctx.fillStyle=scoreColor(score);
    ctx.font="bold 18px monospace";
    ctx.textAlign="center"; ctx.textBaseline="middle";
    ctx.fillText(`${Math.round(score)}`,cx,cy);
  }, []);

  // ── Start game flow ───────────────────────────────────────────────────
  const startGame = () => {
    if (!camReady) return;
    moveAccumRef.current = [];
    setMoveScores([]);
    setTotalScore(0);
    setMoveIdx(0);
    setScene("countdown");
    let c = 3;
    setCountdown(c);
    const t = setInterval(() => {
      c--;
      setCountdown(c);
      if (c <= 0) { clearInterval(t); beginMove(0); }
    }, 1000);
  };

  const beginMove = (idx) => {
    if (idx >= MOVES.length) { finishGame(); return; }
    setMoveIdx(idx);
    moveIdxRef.current = idx;
    setScene("playing");
    sceneRef.current = "playing";
    const move = MOVES[idx];
    let elapsed = 0;
    setMoveTimer(move.duration);
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      elapsed += 0.1;
      setMoveTimer(+(move.duration - elapsed).toFixed(1));
      // Sample score
      moveAccumRef.current.push(liveScoreRef.current);
      if (elapsed >= move.duration) {
        clearInterval(timerRef.current);
        const avg = moveAccumRef.current.length
          ? moveAccumRef.current.reduce((a,b)=>a+b,0)/moveAccumRef.current.length
          : 0;
        moveAccumRef.current = [];
        const finalScore = Math.round(avg);
        setMoveScores(prev => {
          const next = [...prev, { move, score: finalScore }];
          if (idx === MOVES.length - 1) {
            const total = Math.round(next.reduce((a,b)=>a+b.score,0) / next.length * 100);
            setTotalScore(total);
          }
          return next;
        });
        // Streak
        if (finalScore >= 70) {
          setStreakCount(s => {
            const ns = s+1;
            if (ns >= 3) setShowStreak(true);
            setTimeout(()=>setShowStreak(false),1200);
            return ns;
          });
        } else { setStreakCount(0); }
        // Particles on good score
        if (finalScore >= 70) spawnParticles();
        // Next move after brief gap
        setTimeout(() => beginMove(idx + 1), 800);
      }
    }, 100);
  };

  const finishGame = () => {
    clearInterval(timerRef.current);
    sceneRef.current = "results";
    setScene("results");
    // Clear overlay
    const ctx = overlayRef.current?.getContext("2d");
    if (ctx) ctx.clearRect(0,0,640,480);
  };

  // ── Particles ─────────────────────────────────────────────────────────
  const spawnParticles = () => {
    const ps = Array.from({length:12},(_,i)=>({
      id: Date.now()+i,
      x: 30+Math.random()*40,
      y: 40+Math.random()*20,
      vx: (Math.random()-0.5)*3,
      vy: -2-Math.random()*2,
      life: 1,
      color: ["#22ff88","#ffdd00","#00ccff","#ff88cc"][Math.floor(Math.random()*4)]
    }));
    setParticles(p=>[...p,...ps]);
    setTimeout(()=>setParticles([]),1500);
  };

  // ── Submit score ──────────────────────────────────────────────────────
  const submitScore = () => {
    const name = (playerName.trim().toUpperCase().slice(0,3).padEnd(3,"X")) || "YOU";
    const entry = { name, score: totalScore, rank:0 };
    const updated = [...leaderboard, entry]
      .sort((a,b)=>b.score-a.score)
      .slice(0,8)
      .map((e,i)=>({...e,rank:i+1}));
    setLeaderboard(updated);
    setScene("board");
  };

  // ── Derived ───────────────────────────────────────────────────────────
  const currentMove = MOVES[moveIdx];
  const movePct     = moveTimer > 0 ? (moveTimer / (currentMove?.duration||1)) : 0;

  // ═══════════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════════
  return (
    <div style={{
      minHeight:"100vh", background:"#08090f",
      fontFamily:"'Courier New',monospace",
      display:"flex", flexDirection:"column", alignItems:"center",
      padding:"20px 12px", userSelect:"none",
      backgroundImage:"radial-gradient(ellipse 80% 60% at 50% 0%, #1a0a3a44, transparent)",
    }}>
      {/* ── Hidden video feed ── */}
      <video ref={videoRef} style={{display:"none"}} playsInline muted />

      {/* ════════════════ INTRO ════════════════ */}
      {scene==="intro" && (
        <div style={{textAlign:"center",maxWidth:520,width:"100%",paddingTop:40}}>
          <div style={{fontSize:11,letterSpacing:8,color:"#9b5de5",marginBottom:10}}>WARM-UP CHALLENGE</div>
          <h1 style={{
            fontSize:52,fontWeight:900,margin:"0 0 8px",
            background:"linear-gradient(135deg,#22ff88,#00ccff,#9b5de5)",
            WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",
            lineHeight:1.05
          }}>MOVE &<br/>GROOVE</h1>
          <p style={{color:"#888",fontSize:14,marginBottom:32,lineHeight:1.7}}>
            8 warm-up moves · Live skeleton detection<br/>
            Accuracy scored · Leaderboard glory
          </p>

          <div style={{
            background:"#ffffff08",border:"1px solid #ffffff14",
            borderRadius:14,padding:"20px 24px",marginBottom:28,textAlign:"left"
          }}>
            <div style={{fontSize:11,letterSpacing:4,color:"#9b5de5",marginBottom:12}}>HOW TO PLAY</div>
            {[
              ["①","Allow camera access"],
              ["②","Copy each move shown on screen"],
              ["③","Hold the pose — green skeleton = correct"],
              ["④","Beat your friends on the leaderboard"],
            ].map(([n,t])=>(
              <div key={n} style={{display:"flex",gap:10,marginBottom:8,alignItems:"center"}}>
                <span style={{color:"#9b5de5",fontWeight:700,fontSize:16,minWidth:20}}>{n}</span>
                <span style={{color:"#ccc",fontSize:13}}>{t}</span>
              </div>
            ))}
          </div>

          <div style={{marginBottom:20}}>
            <input
              placeholder="YOUR NAME (3 chars)"
              maxLength={3}
              value={playerName}
              onChange={e=>setPlayerName(e.target.value.toUpperCase())}
              style={{
                background:"#ffffff0e",border:"1px solid #ffffff22",borderRadius:8,
                padding:"10px 16px",color:"#fff",fontSize:16,
                fontFamily:"'Courier New',monospace",letterSpacing:4,
                textAlign:"center",width:180,outline:"none"
              }}
            />
          </div>

          <button
            onClick={()=>{ if(camReady) startGame(); else { setScene("loading"); } }}
            style={{
              background: camReady?"linear-gradient(135deg,#22ff88,#00ccff)":"#333",
              border:"none",borderRadius:12,padding:"14px 40px",
              fontSize:16,fontWeight:900,letterSpacing:3,
              color: camReady?"#08090f":"#666",
              cursor: camReady?"pointer":"not-allowed",
              transition:"transform 0.1s",
            }}
            onMouseDown={e=>{ if(camReady) e.currentTarget.style.transform="scale(0.97)"; }}
            onMouseUp={e=>e.currentTarget.style.transform="scale(1)"}
          >
            {camReady ? "▶  START GAME" : mpLoaded ? "STARTING CAMERA…" : "LOADING ENGINE…"}
          </button>
          {!camReady && mpLoaded && (
            <div style={{marginTop:12,color:"#666",fontSize:12}}>Allow camera access to continue</div>
          )}
        </div>
      )}

      {/* ════════════════ COUNTDOWN ════════════════ */}
      {scene==="countdown" && (
        <div style={{
          position:"relative",display:"flex",flexDirection:"column",alignItems:"center",
          justifyContent:"center",gap:0,width:640,
        }}>
          <CameraView canvasRef={canvasRef} overlayRef={overlayRef} />
          <div style={{
            position:"absolute",inset:0,display:"flex",alignItems:"center",
            justifyContent:"center",background:"#00000077",borderRadius:14,
            flexDirection:"column",gap:8
          }}>
            <div style={{color:"#aaa",fontSize:14,letterSpacing:4}}>GET READY</div>
            <div style={{
              fontSize:120,fontWeight:900,color:"#ffdd00",
              textShadow:"0 0 40px #ffdd00",
              animation:"pulse 0.8s ease-in-out infinite"
            }}>{countdown}</div>
          </div>
          <style>{`@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.08)}}`}</style>
        </div>
      )}

      {/* ════════════════ PLAYING ════════════════ */}
      {scene==="playing" && currentMove && (
        <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:14,width:"100%",maxWidth:680}}>
          {/* Top bar */}
          <div style={{display:"flex",width:"100%",alignItems:"center",gap:10}}>
            <div style={{flex:1,background:"#ffffff0a",borderRadius:8,height:6,overflow:"hidden"}}>
              <div style={{
                height:"100%",borderRadius:8,
                background:"linear-gradient(90deg,#9b5de5,#00ccff)",
                width:`${(moveIdx/MOVES.length)*100}%`,
                transition:"width 0.3s"
              }}/>
            </div>
            <div style={{color:"#888",fontSize:12,letterSpacing:2,whiteSpace:"nowrap"}}>
              {moveIdx+1} / {MOVES.length}
            </div>
          </div>

          {/* Camera + overlay */}
          <div style={{position:"relative",width:"100%",maxWidth:640}}>
            <CameraView canvasRef={canvasRef} overlayRef={overlayRef} />

            {/* Move timer arc — top left */}
            <svg style={{position:"absolute",top:12,left:12}} width={64} height={64}>
              <circle cx={32} cy={32} r={26} fill="none" stroke="#ffffff22" strokeWidth={5}/>
              <circle cx={32} cy={32} r={26} fill="none"
                stroke={movePct>0.4?"#22ff88":"#ff4466"}
                strokeWidth={5} strokeLinecap="round"
                strokeDasharray={`${2*Math.PI*26}`}
                strokeDashoffset={`${2*Math.PI*26*(1-movePct)}`}
                transform="rotate(-90 32 32)"
              />
              <text x={32} y={37} textAnchor="middle" fill="#fff" fontSize={14} fontWeight={700}>
                {Math.ceil(moveTimer)}
              </text>
            </svg>

            {/* Streak badge */}
            {showStreak && (
              <div style={{
                position:"absolute",top:"40%",left:"50%",transform:"translate(-50%,-50%)",
                background:"#ffdd0022",border:"2px solid #ffdd00",borderRadius:10,
                padding:"8px 20px",color:"#ffdd00",fontWeight:900,fontSize:18,
                letterSpacing:2,animation:"pulse 0.5s ease-in-out",
              }}>
                🔥 {streakCount}x STREAK!
              </div>
            )}

            {/* Particles */}
            {particles.map(p=>(
              <div key={p.id} style={{
                position:"absolute",left:`${p.x}%`,top:`${p.y}%`,
                width:8,height:8,borderRadius:"50%",background:p.color,
                pointerEvents:"none",animation:"rise 1.2s ease-out forwards"
              }}/>
            ))}
            <style>{`@keyframes rise{0%{opacity:1;transform:translateY(0)}100%{opacity:0;transform:translateY(-60px)}}`}</style>
          </div>

          {/* Move info card */}
          <div style={{
            width:"100%",background:"#ffffff0a",border:"1px solid #ffffff14",
            borderRadius:14,padding:"16px 20px",display:"flex",
            alignItems:"center",gap:16
          }}>
            <div style={{fontSize:40}}>{currentMove.emoji}</div>
            <div style={{flex:1}}>
              <div style={{fontWeight:900,fontSize:20,color:"#fff",letterSpacing:1}}>
                {currentMove.name}
              </div>
              <div style={{color:"#888",fontSize:13,marginTop:2}}>{currentMove.hint}</div>
            </div>
            {/* Live score bar */}
            <div style={{textAlign:"center",minWidth:80}}>
              <div style={{
                fontSize:32,fontWeight:900,
                color:scoreColor(liveScore),
                textShadow:`0 0 20px ${scoreColor(liveScore)}88`,
                transition:"color 0.2s"
              }}>
                {Math.round(liveScore)}
              </div>
              <div style={{fontSize:10,color:"#555",letterSpacing:2}}>ACCURACY</div>
            </div>
          </div>

          {/* Score history pills */}
          <div style={{display:"flex",gap:6,flexWrap:"wrap",justifyContent:"center"}}>
            {moveScores.map((ms,i)=>(
              <div key={i} style={{
                background:`${scoreColor(ms.score)}22`,
                border:`1px solid ${scoreColor(ms.score)}66`,
                borderRadius:20,padding:"3px 10px",fontSize:11,
                color:scoreColor(ms.score),letterSpacing:1
              }}>
                {ms.move.emoji} {ms.score}%
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ════════════════ RESULTS ════════════════ */}
      {scene==="results" && (
        <div style={{maxWidth:560,width:"100%",textAlign:"center",paddingTop:20}}>
          <div style={{fontSize:11,letterSpacing:6,color:"#9b5de5",marginBottom:8}}>GAME OVER</div>
          <div style={{
            fontSize:80,fontWeight:900,
            color:scoreColor(totalScore/100),
            textShadow:`0 0 40px ${scoreColor(totalScore/100)}88`,
            marginBottom:4
          }}>
            {Math.round(totalScore/100)}%
          </div>
          <div style={{color:"#888",fontSize:14,marginBottom:24}}>Overall accuracy</div>

          {/* Move breakdown */}
          <div style={{
            background:"#ffffff08",border:"1px solid #ffffff11",
            borderRadius:14,padding:"16px 20px",marginBottom:24,textAlign:"left"
          }}>
            {moveScores.map((ms,i)=>(
              <div key={i} style={{
                display:"flex",alignItems:"center",gap:10,
                marginBottom:i<moveScores.length-1?10:0
              }}>
                <div style={{fontSize:20,minWidth:28}}>{ms.move.emoji}</div>
                <div style={{flex:1,fontSize:13,color:"#ccc"}}>{ms.move.name}</div>
                <div style={{
                  background:"#ffffff0a",borderRadius:6,height:6,width:100,overflow:"hidden"
                }}>
                  <div style={{
                    height:"100%",width:`${ms.score}%`,
                    background:scoreColor(ms.score),
                    borderRadius:6,transition:"width 0.8s ease"
                  }}/>
                </div>
                <div style={{
                  minWidth:40,textAlign:"right",fontWeight:700,fontSize:14,
                  color:scoreColor(ms.score)
                }}>{ms.score}%</div>
              </div>
            ))}
          </div>

          <div style={{display:"flex",gap:10,justifyContent:"center",flexWrap:"wrap"}}>
            <button onClick={()=>startGame()} style={btnStyle("#22ff88")}>
              ↺  PLAY AGAIN
            </button>
            <button onClick={submitScore} style={btnStyle("#9b5de5")}>
              🏆  POST SCORE
            </button>
          </div>
        </div>
      )}

      {/* ════════════════ LEADERBOARD ════════════════ */}
      {scene==="board" && (
        <div style={{maxWidth:480,width:"100%",paddingTop:20}}>
          <div style={{textAlign:"center",marginBottom:20}}>
            <div style={{fontSize:11,letterSpacing:6,color:"#9b5de5",marginBottom:6}}>LEADERBOARD</div>
            <div style={{fontSize:28,fontWeight:900,color:"#fff"}}>TOP PLAYERS</div>
          </div>
          {leaderboard.map((e,i)=>{
            const isMe = e.name===(playerName.trim().toUpperCase().slice(0,3)||"YOU") && i < 2;
            const medals=["🥇","🥈","🥉"];
            return (
              <div key={i} style={{
                display:"flex",alignItems:"center",gap:12,
                background: isMe?"#22ff8818":"#ffffff08",
                border:`1px solid ${isMe?"#22ff8844":"#ffffff11"}`,
                borderRadius:10,padding:"12px 16px",marginBottom:8,
              }}>
                <div style={{fontSize:22,minWidth:32,textAlign:"center"}}>
                  {i<3?medals[i]:`#${e.rank}`}
                </div>
                <div style={{
                  width:38,height:38,borderRadius:"50%",
                  background: isMe?"#22ff8822":"#9b5de522",
                  display:"flex",alignItems:"center",justifyContent:"center",
                  fontWeight:900,fontSize:14,color: isMe?"#22ff88":"#9b5de5"
                }}>{e.name}</div>
                <div style={{flex:1,color: isMe?"#22ff88":"#fff",fontWeight: isMe?700:400}}>
                  {isMe?"⭐ YOU":e.name}
                </div>
                <div style={{
                  fontWeight:900,fontSize:16,
                  color: i===0?"#ffdd00":i===1?"#aaaaaa":i===2?"#cd7f32":"#888"
                }}>
                  {e.score.toLocaleString()}
                </div>
              </div>
            );
          })}
          <div style={{display:"flex",gap:10,justifyContent:"center",marginTop:20}}>
            <button onClick={startGame} style={btnStyle("#00ccff")}>▶  PLAY AGAIN</button>
            <button onClick={()=>setScene("intro")} style={btnStyle("#ffffff44")}>⌂  MENU</button>
          </div>
        </div>
      )}

      <style>{`
        @keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}
        input:focus{outline:2px solid #9b5de5!important}
      `}</style>
    </div>
  );
}

// ── Camera view component ─────────────────────────────────────────────────
function CameraView({ canvasRef, overlayRef }) {
  return (
    <div style={{
      position:"relative",width:"100%",maxWidth:640,
      borderRadius:14,overflow:"hidden",
      boxShadow:"0 0 0 1px #ffffff14",
      background:"#0a0a14",aspectRatio:"4/3"
    }}>
      <canvas ref={canvasRef} width={640} height={480}
        style={{display:"block",width:"100%",height:"100%",objectFit:"cover"}}
      />
      <canvas ref={overlayRef} width={640} height={480}
        style={{
          position:"absolute",top:0,left:0,
          width:"100%",height:"100%",objectFit:"cover",
          pointerEvents:"none"
        }}
      />
    </div>
  );
}

function btnStyle(color) {
  return {
    background:`${color}18`,border:`2px solid ${color}88`,
    borderRadius:10,padding:"12px 28px",fontSize:14,fontWeight:900,
    letterSpacing:2,color,cursor:"pointer",fontFamily:"'Courier New',monospace",
    transition:"transform 0.1s",
  };
}
