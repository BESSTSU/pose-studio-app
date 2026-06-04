import { useState, useRef, useEffect, useCallback } from "react";

// ─── Pose bone connections (MediaPipe 33-pt) ──────────────────────────────
const CONNECTIONS = [
  [11,12],[11,13],[13,15],[12,14],[14,16],
  [11,23],[12,24],[23,24],[23,25],[24,26],
  [25,27],[26,28],[27,29],[28,30],[29,31],[30,32],
  [0,11],[0,12],
];

const KEY_JOINTS = new Set([0,11,12,13,14,15,16,23,24,25,26,27,28]);

// ─── Angle helpers ────────────────────────────────────────────────────────
function angleBetween(a, b, c) {
  const ba = { x: a.x - b.x, y: a.y - b.y };
  const bc = { x: c.x - b.x, y: c.y - b.y };
  const dot = ba.x * bc.x + ba.y * bc.y;
  const mag = Math.sqrt(ba.x**2 + ba.y**2) * Math.sqrt(bc.x**2 + bc.y**2);
  return mag < 1e-6 ? 0 : Math.acos(Math.max(-1, Math.min(1, dot / mag))) * 180 / Math.PI;
}

function extractAngles(lm) {
  if (!lm || lm.length < 33) return null;
  return {
    leftElbow:   angleBetween(lm[11], lm[13], lm[15]),
    rightElbow:  angleBetween(lm[12], lm[14], lm[16]),
    leftShoulder:angleBetween(lm[13], lm[11], lm[23]),
    rightShoulder:angleBetween(lm[14], lm[12], lm[24]),
    leftHip:     angleBetween(lm[11], lm[23], lm[25]),
    rightHip:    angleBetween(lm[12], lm[24], lm[26]),
    leftKnee:    angleBetween(lm[23], lm[25], lm[27]),
    rightKnee:   angleBetween(lm[24], lm[26], lm[28]),
  };
}

function compareAngles(ref, player, threshold = 28) {
  if (!ref || !player) return { score: 0, wrongJoints: [] };
  const keys = Object.keys(ref);
  let totalDiff = 0, wrongJoints = [];
  keys.forEach(k => {
    const diff = Math.abs(ref[k] - (player[k] || 0));
    totalDiff += diff;
    if (diff > threshold) wrongJoints.push({ joint: k, diff: Math.round(diff) });
  });
  const score = Math.max(0, Math.min(100, 100 - (totalDiff / keys.length) * 1.4));
  return { score: Math.round(score), wrongJoints };
}

function scoreColor(s) {
  if (s >= 80) return "#00e676";
  if (s >= 55) return "#ffea00";
  return "#ff1744";
}

function formatJointName(j) {
  return j.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase());
}

// ─── Find closest reference frame by timestamp ───────────────────────────
function findRefFrame(poseData, videoTime) {
  if (!poseData || !poseData.frames || poseData.frames.length === 0) return null;
  const frames = poseData.frames;
  if (frames.length === 0) return null;
  const startTs = frames[0].timestamp;
  const targetTs = startTs + videoTime * 1000;
  let closest = frames[0];
  let minDiff = Infinity;
  for (const f of frames) {
    const diff = Math.abs(f.timestamp - targetTs);
    if (diff < minDiff) { minDiff = diff; closest = f; }
  }
  return closest;
}

// ═══════════════════════════════════════════════════════════════════════════
export default function InteractiveWarmup() {
  const [scene, setScene] = useState("upload"); // upload | ready | playing | results
  const [videoURL, setVideoURL] = useState(null);
  const [poseData, setPoseData] = useState(null);
  const [videoName, setVideoName] = useState("");
  const [jsonName, setJsonName] = useState("");
  const [playerName, setPlayerName] = useState("");
  const [mpLoaded, setMpLoaded] = useState(false);
  const [camReady, setCamReady] = useState(false);
  const [liveScore, setLiveScore] = useState(0);
  const [wrongJoints, setWrongJoints] = useState([]);
  const [sessionScores, setSessionScores] = useState([]);
  const [totalScore, setTotalScore] = useState(0);
  const [videoPaused, setVideoPaused] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [leaderboard, setLeaderboard] = useState([
    { name:"ACE", score:94 },{ name:"ZEN", score:88 },
    { name:"KAI", score:81 },{ name:"MAX", score:76 },
  ]);

  const refVideoRef   = useRef(null);
  const playerVideoRef = useRef(null);  // hidden webcam
  const playerCanvasRef = useRef(null); // mirrored webcam draw
  const playerOverlayRef = useRef(null);// skeleton overlay
  const refOverlayRef = useRef(null);   // ref skeleton overlay
  const streamRef     = useRef(null);
  const poseRef       = useRef(null);
  const animRef       = useRef(null);
  const sceneRef      = useRef("upload");
  const scoreAccumRef = useRef([]);
  const sampleTimerRef = useRef(null);
  const landmarksRef  = useRef(null);
  const poseDataRef   = useRef(null);

  useEffect(() => { sceneRef.current = scene; }, [scene]);
  useEffect(() => { poseDataRef.current = poseData; }, [poseData]);

  // ── Load MediaPipe ──────────────────────────────────────────────────────
  useEffect(() => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/@mediapipe/pose/pose.js";
    s.onload = () => setMpLoaded(true);
    document.body.appendChild(s);
    return () => { try { document.body.removeChild(s); } catch(_){} };
  }, []);

  // ── Init webcam + pose once MP loaded ──────────────────────────────────
  useEffect(() => {
    if (!mpLoaded) return;
    let alive = true;
    async function boot() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width:640, height:480, facingMode:"user" } });
        streamRef.current = stream;
        if (playerVideoRef.current) {
          playerVideoRef.current.srcObject = stream;
          await playerVideoRef.current.play();
        }
        // eslint-disable-next-line no-undef
        const p = new Pose({ locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${f}` });
        p.setOptions({ modelComplexity:1, smoothLandmarks:true, minDetectionConfidence:0.6, minTrackingConfidence:0.6 });
        p.onResults(onPoseResults);
        poseRef.current = p;
        const loop = async () => {
          if (!alive) return;
          if (playerVideoRef.current?.readyState >= 2) await p.send({ image: playerVideoRef.current });
          animRef.current = requestAnimationFrame(loop);
        };
        loop();
        setCamReady(true);
      } catch(e) { console.error("Camera error:", e); }
    }
    boot();
    return () => {
      alive = false;
      cancelAnimationFrame(animRef.current);
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, [mpLoaded]);

  // ── Mirror webcam to player canvas ─────────────────────────────────────
  useEffect(() => {
    const vid = playerVideoRef.current;
    const cvs = playerCanvasRef.current;
    if (!vid || !cvs) return;
    let raf;
    const draw = () => {
      const ctx = cvs.getContext("2d");
      ctx.save(); ctx.scale(-1, 1);
      ctx.drawImage(vid, -cvs.width, 0, cvs.width, cvs.height);
      ctx.restore();
      raf = requestAnimationFrame(draw);
    };
    vid.addEventListener("loadeddata", draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ── Pose results: draw player skeleton + compare to reference ───────────
  const onPoseResults = useCallback((results) => {
    const overlay = playerOverlayRef.current;
    if (!overlay) return;
    const ctx = overlay.getContext("2d");
    ctx.clearRect(0, 0, overlay.width, overlay.height);

    if (!results.poseLandmarks) { landmarksRef.current = null; return; }
    const lm = results.poseLandmarks;
    landmarksRef.current = lm;

    if (sceneRef.current !== "playing") return;

    // Get reference frame at current video time
    const vt = refVideoRef.current?.currentTime || 0;
    const refFrame = findRefFrame(poseDataRef.current, vt);
    const refLm = refFrame?.landmarks;

    // Compare angles
    const playerAngles = extractAngles(lm);
    const refAngles = refLm ? extractAngles(refLm.map(l => ({ x: l.x, y: l.y, z: l.z, visibility: l.v }))) : null;
    const { score, wrongJoints: wj } = compareAngles(refAngles, playerAngles);

    setLiveScore(score);
    setWrongJoints(wj);
    scoreAccumRef.current.push(score);

    const good = score >= 70;

    // Draw player skeleton coloured by accuracy
    CONNECTIONS.forEach(([a, b]) => {
      if (!lm[a] || !lm[b]) return;
      if (lm[a].visibility < 0.3 || lm[b].visibility < 0.3) return;
      const x1 = (1 - lm[a].x) * overlay.width, y1 = lm[a].y * overlay.height;
      const x2 = (1 - lm[b].x) * overlay.width, y2 = lm[b].y * overlay.height;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      ctx.strokeStyle = good ? "#00e67699" : "#ff174499";
      ctx.lineWidth = 3; ctx.stroke();
    });
    lm.forEach((pt, i) => {
      if (pt.visibility < 0.3) return;
      const x = (1 - pt.x) * overlay.width, y = pt.y * overlay.height;
      ctx.beginPath(); ctx.arc(x, y, KEY_JOINTS.has(i) ? 6 : 3, 0, Math.PI * 2);
      ctx.fillStyle = good ? "#00e676" : "#ff1744";
      ctx.fill();
    });

    // Draw reference skeleton (ghost) on ref overlay
    if (refLm && refOverlayRef.current) {
      const rctx = refOverlayRef.current.getContext("2d");
      rctx.clearRect(0, 0, refOverlayRef.current.width, refOverlayRef.current.height);
      const rw = refOverlayRef.current.width, rh = refOverlayRef.current.height;
      CONNECTIONS.forEach(([a, b]) => {
        if (!refLm[a] || !refLm[b]) return;
        if ((refLm[a].v || 0) < 0.3 || (refLm[b].v || 0) < 0.3) return;
        const x1 = (1 - refLm[a].x) * rw, y1 = refLm[a].y * rh;
        const x2 = (1 - refLm[b].x) * rw, y2 = refLm[b].y * rh;
        rctx.beginPath(); rctx.moveTo(x1, y1); rctx.lineTo(x2, y2);
        rctx.strokeStyle = "#00ccff88"; rctx.lineWidth = 2.5; rctx.stroke();
      });
      refLm.forEach((pt, i) => {
        if ((pt.v || 0) < 0.3) return;
        const x = (1 - pt.x) * rw, y = pt.y * rh;
        rctx.beginPath(); rctx.arc(x, y, KEY_JOINTS.has(i) ? 5 : 3, 0, Math.PI * 2);
        rctx.fillStyle = "#00ccff"; rctx.fill();
      });
    }

    // Video control: pause if score too low (optional — commented out by default)
    // if (score < 40 && refVideoRef.current && !refVideoRef.current.paused) {
    //   refVideoRef.current.pause();
    // }
  }, []);

  // ── Sample scores every second for session history ──────────────────────
  useEffect(() => {
    if (scene !== "playing") return;
    sampleTimerRef.current = setInterval(() => {
      if (scoreAccumRef.current.length > 0) {
        const avg = Math.round(scoreAccumRef.current.reduce((a,b)=>a+b,0) / scoreAccumRef.current.length);
        scoreAccumRef.current = [];
        setSessionScores(prev => [...prev, avg]);
      }
    }, 1000);
    return () => clearInterval(sampleTimerRef.current);
  }, [scene]);

  // ── Video time tracking ─────────────────────────────────────────────────
  useEffect(() => {
    const vid = refVideoRef.current;
    if (!vid) return;
    const onTime = () => setCurrentTime(vid.currentTime);
    const onMeta = () => setDuration(vid.duration);
    const onEnd  = () => finishSession();
    vid.addEventListener("timeupdate", onTime);
    vid.addEventListener("loadedmetadata", onMeta);
    vid.addEventListener("ended", onEnd);
    return () => {
      vid.removeEventListener("timeupdate", onTime);
      vid.removeEventListener("loadedmetadata", onMeta);
      vid.removeEventListener("ended", onEnd);
    };
  }, [videoURL]);

  // ── File uploads ────────────────────────────────────────────────────────
  const handleVideoUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setVideoURL(url); setVideoName(file.name);
  };

  const handleJsonUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setJsonName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try { setPoseData(JSON.parse(ev.target.result)); }
      catch { alert("Invalid JSON file — use the pose recorder to generate it."); }
    };
    reader.readAsText(file);
  };

  // ── Start / finish session ──────────────────────────────────────────────
  const startSession = () => {
    scoreAccumRef.current = [];
    setSessionScores([]);
    setLiveScore(0);
    setWrongJoints([]);
    setScene("playing");
    sceneRef.current = "playing";
    if (refVideoRef.current) {
      refVideoRef.current.currentTime = 0;
      refVideoRef.current.play();
    }
  };

  const finishSession = useCallback(() => {
    clearInterval(sampleTimerRef.current);
    setScene("results");
    sceneRef.current = "results";
    setSessionScores(prev => {
      const all = prev;
      if (all.length === 0) { setTotalScore(0); return all; }
      const avg = Math.round(all.reduce((a,b)=>a+b,0) / all.length);
      setTotalScore(avg);
      return all;
    });
  }, []);

  const submitScore = () => {
    const name = (playerName.trim().toUpperCase().slice(0,3) || "YOU");
    const updated = [...leaderboard, { name, score: totalScore }]
      .sort((a,b)=>b.score-a.score).slice(0,8);
    setLeaderboard(updated);
    setScene("board");
  };

  const togglePlayPause = () => {
    const v = refVideoRef.current;
    if (!v) return;
    if (v.paused) { v.play(); setVideoPaused(false); }
    else { v.pause(); setVideoPaused(true); }
  };

  const progressPct = duration > 0 ? (currentTime / duration) * 100 : 0;
  const canStart = videoURL && poseData && camReady;

  // ═══════════════════════════════════════════════════════════════════════
  return (
    <div style={{
      minHeight:"100vh", background:"#070810",
      fontFamily:"'Courier New', monospace", color:"#e0e0e0",
      display:"flex", flexDirection:"column", alignItems:"center",
      padding:"20px 12px",
    }}>
      <video ref={playerVideoRef} style={{display:"none"}} playsInline muted />

      {/* ══ HEADER ══ */}
      <div style={{textAlign:"center", marginBottom:24}}>
        <div style={{fontSize:10, letterSpacing:7, color:"#00ccff", marginBottom:6}}>INTERACTIVE WARM-UP</div>
        <h1 style={{
          fontSize:34, fontWeight:900, margin:0, letterSpacing:2,
          background:"linear-gradient(120deg,#00e676,#00ccff,#7c4dff)",
          WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent"
        }}>FOLLOW THE LEADER</h1>
      </div>

      {/* ══════════════ UPLOAD SCENE ══════════════ */}
      {scene === "upload" && (
        <div style={{maxWidth:540, width:"100%"}}>
          <div style={{
            background:"#ffffff07", border:"1px solid #ffffff12",
            borderRadius:16, padding:"28px 28px", marginBottom:20
          }}>
            <div style={{fontSize:10, letterSpacing:5, color:"#7c4dff", marginBottom:18}}>STEP 1 — LOAD REFERENCE</div>

            {/* Video upload */}
            <UploadRow
              label="Reference Video"
              accept="video/*"
              fileName={videoName}
              icon="🎬"
              onChange={handleVideoUpload}
              hint="The warm-up video you recorded (e.g. Take_1.webm)"
            />

            {/* JSON upload */}
            <UploadRow
              label="Pose Answer JSON"
              accept=".json,application/json"
              fileName={jsonName}
              icon="🦴"
              onChange={handleJsonUpload}
              hint="The poses JSON from the recorder (e.g. Take_1_poses.json)"
            />

            {poseData && (
              <div style={{
                marginTop:14, background:"#00e67611", border:"1px solid #00e67633",
                borderRadius:8, padding:"8px 14px", fontSize:12, color:"#00e676"
              }}>
                ✓ {poseData.frames?.length || 0} pose frames loaded
                {poseData.fps ? ` · ${poseData.fps} fps` : ""}
              </div>
            )}
          </div>

          {/* Player name */}
          <div style={{
            background:"#ffffff07", border:"1px solid #ffffff12",
            borderRadius:16, padding:"20px 28px", marginBottom:20
          }}>
            <div style={{fontSize:10, letterSpacing:5, color:"#7c4dff", marginBottom:14}}>STEP 2 — YOUR NAME</div>
            <input
              placeholder="3 letters (e.g. ACE)"
              maxLength={3}
              value={playerName}
              onChange={e => setPlayerName(e.target.value.toUpperCase())}
              style={{
                background:"#ffffff0d", border:"1px solid #ffffff22",
                borderRadius:8, padding:"10px 16px",
                color:"#fff", fontSize:18, fontFamily:"inherit",
                letterSpacing:6, textAlign:"center", width:"100%",
                boxSizing:"border-box", outline:"none"
              }}
            />
          </div>

          {/* Camera status */}
          <div style={{
            display:"flex", alignItems:"center", gap:10, marginBottom:20,
            background:"#ffffff06", borderRadius:10, padding:"10px 16px",
            border:"1px solid #ffffff10"
          }}>
            <div style={{
              width:10, height:10, borderRadius:"50%",
              background: camReady ? "#00e676" : mpLoaded ? "#ffea00" : "#ff1744",
              boxShadow: camReady ? "0 0 8px #00e676" : "none"
            }}/>
            <span style={{fontSize:12, color:"#888"}}>
              {camReady ? "Camera ready" : mpLoaded ? "Waiting for camera permission…" : "Loading pose engine…"}
            </span>
          </div>

          <button
            disabled={!canStart}
            onClick={() => setScene("ready")}
            style={{
              width:"100%", padding:"15px", borderRadius:12,
              border:"none", fontSize:16, fontWeight:900,
              letterSpacing:3, fontFamily:"inherit", cursor: canStart?"pointer":"not-allowed",
              background: canStart
                ? "linear-gradient(135deg,#00e676,#00ccff)"
                : "#1a1a2a",
              color: canStart ? "#070810" : "#333",
              transition:"transform 0.1s",
            }}
            onMouseDown={e => { if(canStart) e.currentTarget.style.transform="scale(0.98)"; }}
            onMouseUp={e => e.currentTarget.style.transform="scale(1)"}
          >
            {canStart ? "▶  CONTINUE" : "Upload video + JSON to continue"}
          </button>
        </div>
      )}

      {/* ══════════════ READY SCENE ══════════════ */}
      {scene === "ready" && (
        <div style={{maxWidth:600, width:"100%", textAlign:"center"}}>
          <div style={{
            background:"#ffffff07", border:"1px solid #ffffff12",
            borderRadius:16, padding:"28px", marginBottom:20
          }}>
            <video
              ref={refVideoRef} src={videoURL} controls
              style={{width:"100%", borderRadius:10, background:"#000"}}
            />
            <div style={{marginTop:14, fontSize:13, color:"#888"}}>
              Preview the reference video · When ready, start the session
            </div>
          </div>

          <div style={{
            display:"grid", gridTemplateColumns:"1fr 1fr 1fr",
            gap:10, marginBottom:20
          }}>
            {[
              ["🎬","Reference video plays on the left"],
              ["🦴","Your skeleton is compared live"],
              ["📊","Score tracked every second"],
            ].map(([e,t]) => (
              <div key={t} style={{
                background:"#ffffff07", border:"1px solid #ffffff10",
                borderRadius:10, padding:"12px 10px", textAlign:"center"
              }}>
                <div style={{fontSize:24, marginBottom:6}}>{e}</div>
                <div style={{fontSize:11, color:"#777", lineHeight:1.5}}>{t}</div>
              </div>
            ))}
          </div>

          <div style={{display:"flex", gap:10}}>
            <button onClick={() => setScene("upload")} style={ghostBtn}>← Back</button>
            <button
              onClick={startSession}
              style={{
                flex:1, padding:"14px", borderRadius:12, border:"none",
                background:"linear-gradient(135deg,#00e676,#00ccff)",
                color:"#070810", fontSize:16, fontWeight:900,
                letterSpacing:3, fontFamily:"inherit", cursor:"pointer"
              }}
            >
              ▶  START SESSION
            </button>
          </div>
        </div>
      )}

      {/* ══════════════ PLAYING SCENE ══════════════ */}
      {scene === "playing" && (
        <div style={{width:"100%", maxWidth:1080}}>
          {/* Progress bar */}
          <div style={{
            width:"100%", height:4, background:"#ffffff0f",
            borderRadius:4, marginBottom:14, overflow:"hidden"
          }}>
            <div style={{
              height:"100%", borderRadius:4,
              background:"linear-gradient(90deg,#7c4dff,#00ccff,#00e676)",
              width:`${progressPct}%`, transition:"width 0.5s linear"
            }}/>
          </div>

          {/* Side-by-side */}
          <div style={{
            display:"grid", gridTemplateColumns:"1fr 1fr",
            gap:12, marginBottom:12
          }}>
            {/* LEFT — Reference video */}
            <div style={{position:"relative"}}>
              <div style={{
                fontSize:10, letterSpacing:4, color:"#00ccff",
                marginBottom:6, textAlign:"center"
              }}>REFERENCE</div>
              <div style={{
                position:"relative", borderRadius:12, overflow:"hidden",
                border:"1px solid #00ccff33", background:"#000",
                aspectRatio:"4/3"
              }}>
                <video
                  ref={refVideoRef} src={videoURL}
                  style={{width:"100%", height:"100%", objectFit:"cover", display:"block"}}
                  playsInline
                />
                <canvas ref={refOverlayRef} width={640} height={480}
                  style={{
                    position:"absolute", top:0, left:0,
                    width:"100%", height:"100%", pointerEvents:"none"
                  }}
                />
                {/* Cyan label */}
                <div style={{
                  position:"absolute", top:8, left:10,
                  background:"#00000099", border:"1px solid #00ccff55",
                  borderRadius:6, padding:"3px 10px",
                  fontSize:11, color:"#00ccff", letterSpacing:2
                }}>INSTRUCTOR</div>
              </div>
            </div>

            {/* RIGHT — Player camera */}
            <div style={{position:"relative"}}>
              <div style={{
                fontSize:10, letterSpacing:4, color:`${scoreColor(liveScore)}`,
                marginBottom:6, textAlign:"center"
              }}>YOU</div>
              <div style={{
                position:"relative", borderRadius:12, overflow:"hidden",
                border:`1px solid ${scoreColor(liveScore)}44`,
                background:"#000", aspectRatio:"4/3",
                transition:"border-color 0.3s"
              }}>
                <canvas ref={playerCanvasRef} width={640} height={480}
                  style={{width:"100%", height:"100%", objectFit:"cover", display:"block"}}
                />
                <canvas ref={playerOverlayRef} width={640} height={480}
                  style={{
                    position:"absolute", top:0, left:0,
                    width:"100%", height:"100%", pointerEvents:"none"
                  }}
                />
                {/* Score ring */}
                <div style={{
                  position:"absolute", top:8, right:10,
                  display:"flex", flexDirection:"column",
                  alignItems:"center"
                }}>
                  <svg width={64} height={64}>
                    <circle cx={32} cy={32} r={26} fill="none" stroke="#ffffff1a" strokeWidth={5}/>
                    <circle cx={32} cy={32} r={26} fill="none"
                      stroke={scoreColor(liveScore)} strokeWidth={5}
                      strokeLinecap="round"
                      strokeDasharray={`${2*Math.PI*26}`}
                      strokeDashoffset={`${2*Math.PI*26*(1 - liveScore/100)}`}
                      transform="rotate(-90 32 32)"
                      style={{transition:"stroke-dashoffset 0.3s, stroke 0.3s"}}
                    />
                    <text x={32} y={37} textAnchor="middle"
                      fill={scoreColor(liveScore)} fontSize={15} fontWeight={700}
                    >{liveScore}%</text>
                  </svg>
                </div>

                {/* Wrong joint hints */}
                {wrongJoints.length > 0 && (
                  <div style={{
                    position:"absolute", bottom:8, left:8, right:8,
                    background:"#00000099", borderRadius:8, padding:"6px 10px"
                  }}>
                    {wrongJoints.slice(0,2).map(wj => (
                      <div key={wj.joint} style={{
                        fontSize:11, color:"#ff6666", marginBottom:2
                      }}>
                        ↗ Fix {formatJointName(wj.joint)} ({wj.diff}° off)
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Controls bar */}
          <div style={{
            display:"flex", alignItems:"center", gap:12,
            background:"#ffffff07", border:"1px solid #ffffff10",
            borderRadius:12, padding:"10px 16px"
          }}>
            <button onClick={togglePlayPause} style={{
              background:"#ffffff12", border:"1px solid #ffffff22",
              borderRadius:8, padding:"7px 14px", color:"#fff",
              fontSize:16, cursor:"pointer", fontFamily:"inherit"
            }}>
              {videoPaused ? "▶" : "⏸"}
            </button>

            <div style={{flex:1, position:"relative", height:6,
              background:"#ffffff14", borderRadius:4, cursor:"pointer"}}
              onClick={e => {
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = (e.clientX - rect.left) / rect.width;
                if (refVideoRef.current) refVideoRef.current.currentTime = pct * duration;
              }}
            >
              <div style={{
                height:"100%", borderRadius:4,
                background:"linear-gradient(90deg,#7c4dff,#00ccff)",
                width:`${progressPct}%`
              }}/>
            </div>

            <div style={{fontSize:12, color:"#666", whiteSpace:"nowrap"}}>
              {Math.floor(currentTime)}s / {Math.floor(duration)}s
            </div>

            <button onClick={finishSession} style={{
              background:"#ff174418", border:"1px solid #ff174444",
              borderRadius:8, padding:"7px 14px", color:"#ff1744",
              fontSize:12, letterSpacing:1, cursor:"pointer", fontFamily:"inherit"
            }}>
              ■ END
            </button>
          </div>

          {/* Live score strip */}
          <div style={{marginTop:12, display:"flex", gap:4, overflowX:"auto", paddingBottom:4}}>
            {sessionScores.slice(-30).map((s, i) => (
              <div key={i} style={{
                minWidth:18, height:40, borderRadius:3,
                background:`${scoreColor(s)}`,
                opacity:0.3 + (s/100)*0.7,
                position:"relative", flexShrink:0,
                title:`${s}%`
              }}/>
            ))}
          </div>
        </div>
      )}

      {/* ══════════════ RESULTS SCENE ══════════════ */}
      {scene === "results" && (
        <div style={{maxWidth:500, width:"100%", textAlign:"center"}}>
          <div style={{fontSize:10, letterSpacing:6, color:"#7c4dff", marginBottom:10}}>SESSION COMPLETE</div>
          <div style={{
            fontSize:88, fontWeight:900,
            color:scoreColor(totalScore),
            textShadow:`0 0 40px ${scoreColor(totalScore)}66`,
            marginBottom:4
          }}>{totalScore}%</div>
          <div style={{color:"#666", fontSize:13, marginBottom:28}}>
            Average accuracy over {sessionScores.length}s
          </div>

          {/* Score graph */}
          {sessionScores.length > 0 && (
            <div style={{
              background:"#ffffff07", border:"1px solid #ffffff10",
              borderRadius:14, padding:"16px", marginBottom:20
            }}>
              <div style={{fontSize:10, letterSpacing:4, color:"#666", marginBottom:10, textAlign:"left"}}>
                ACCURACY OVER TIME
              </div>
              <div style={{display:"flex", gap:3, alignItems:"flex-end", height:60}}>
                {sessionScores.map((s,i) => (
                  <div key={i} style={{
                    flex:1, background:scoreColor(s),
                    height:`${s}%`, borderRadius:"2px 2px 0 0",
                    opacity:0.5+(s/100)*0.5, minWidth:4
                  }}/>
                ))}
              </div>
              <div style={{display:"flex", justifyContent:"space-between", marginTop:6}}>
                <span style={{fontSize:10, color:"#444"}}>start</span>
                <span style={{fontSize:10, color:"#444"}}>end</span>
              </div>
            </div>
          )}

          <div style={{display:"flex", gap:10, justifyContent:"center"}}>
            <button onClick={startSession} style={ghostBtn}>↺ Retry</button>
            <button onClick={submitScore} style={{
              flex:1, padding:"13px", borderRadius:12, border:"none",
              background:"linear-gradient(135deg,#7c4dff,#00ccff)",
              color:"#fff", fontSize:15, fontWeight:900,
              letterSpacing:2, fontFamily:"inherit", cursor:"pointer"
            }}>
              🏆 POST TO LEADERBOARD
            </button>
          </div>
        </div>
      )}

      {/* ══════════════ LEADERBOARD SCENE ══════════════ */}
      {scene === "board" && (
        <div style={{maxWidth:440, width:"100%"}}>
          <div style={{textAlign:"center", marginBottom:20}}>
            <div style={{fontSize:10, letterSpacing:6, color:"#7c4dff", marginBottom:6}}>HALL OF FAME</div>
            <div style={{fontSize:28, fontWeight:900}}>LEADERBOARD</div>
          </div>
          {leaderboard.map((e, i) => {
            const medals = ["🥇","🥈","🥉"];
            const isMe = e.name === (playerName.trim().toUpperCase().slice(0,3)||"YOU");
            return (
              <div key={i} style={{
                display:"flex", alignItems:"center", gap:12,
                background: isMe ? "#00e67610" : "#ffffff07",
                border:`1px solid ${isMe?"#00e67633":"#ffffff0f"}`,
                borderRadius:10, padding:"12px 16px", marginBottom:8
              }}>
                <div style={{fontSize:22, minWidth:30, textAlign:"center"}}>
                  {i < 3 ? medals[i] : `#${i+1}`}
                </div>
                <div style={{
                  width:36, height:36, borderRadius:"50%",
                  background: isMe?"#00e67622":"#7c4dff22",
                  display:"flex", alignItems:"center", justifyContent:"center",
                  fontWeight:900, fontSize:13,
                  color: isMe?"#00e676":"#7c4dff"
                }}>{e.name}</div>
                <div style={{flex:1, color: isMe?"#00e676":"#ccc", fontWeight: isMe?700:400}}>
                  {isMe?"⭐ YOU":e.name}
                </div>
                <div style={{
                  fontWeight:900, fontSize:18,
                  color: i===0?"#ffea00":i===1?"#aaa":i===2?"#cd7f32":"#666"
                }}>
                  {e.score}%
                </div>
              </div>
            );
          })}
          <div style={{display:"flex", gap:10, marginTop:20}}>
            <button onClick={() => { setScene("upload"); setVideoURL(null); setPoseData(null); setVideoName(""); setJsonName(""); }} style={ghostBtn}>
              ⌂ New Video
            </button>
            <button onClick={startSession} style={{
              flex:1, padding:"12px", borderRadius:12, border:"none",
              background:"linear-gradient(135deg,#00e676,#00ccff)",
              color:"#070810", fontSize:14, fontWeight:900,
              letterSpacing:2, fontFamily:"inherit", cursor:"pointer"
            }}>▶ PLAY AGAIN</button>
          </div>
        </div>
      )}

      <style>{`
        input:focus { outline: 2px solid #7c4dff !important; }
        ::-webkit-scrollbar { height: 4px; background: #111; }
        ::-webkit-scrollbar-thumb { background: #333; border-radius: 4px; }
      `}</style>
    </div>
  );
}

// ── Upload row component ─────────────────────────────────────────────────
function UploadRow({ label, accept, fileName, icon, onChange, hint }) {
  const ref = useRef();
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ fontSize: 12, color: "#888", marginBottom: 6, letterSpacing: 1 }}>
        {icon} {label}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button
          onClick={() => ref.current.click()}
          style={{
            background: "#ffffff0d", border: "1px solid #ffffff22",
            borderRadius: 8, padding: "9px 16px", color: "#ccc",
            fontSize: 12, letterSpacing: 1, cursor: "pointer",
            fontFamily: "inherit", whiteSpace: "nowrap"
          }}
        >
          CHOOSE FILE
        </button>
        <div style={{
          flex: 1, fontSize: 12,
          color: fileName ? "#00e676" : "#444",
          overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
        }}>
          {fileName || hint}
        </div>
        <input ref={ref} type="file" accept={accept} style={{ display: "none" }} onChange={onChange} />
      </div>
    </div>
  );
}

const ghostBtn = {
  padding: "12px 20px", borderRadius: 12,
  border: "1px solid #ffffff22", background: "transparent",
  color: "#888", fontSize: 13, letterSpacing: 1,
  cursor: "pointer", fontFamily: "'Courier New', monospace"
};
