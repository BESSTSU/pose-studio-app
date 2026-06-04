import { useState, useRef, useEffect } from "react";

// ─── The JSON structure produced ─────────────────────────────────────────
// {
//   "version": 1,
//   "source": "video-pose-extractor",
//   "videoName": "warmup.mp4",
//   "videoDuration": 32.5,
//   "totalFrames": 975,
//   "sampledEvery": 0.033,          ← seconds between samples
//   "frames": [
//     {
//       "time": 0.000,              ← seconds into video
//       "frameIndex": 0,
//       "landmarks": [              ← 33 MediaPipe landmarks
//         { "x": 0.512, "y": 0.234, "z": -0.05, "v": 0.99 },
//         ...
//       ]
//     },
//     ...
//   ]
// }

const CONNECTIONS = [
  [11,12],[11,13],[13,15],[12,14],[14,16],
  [11,23],[12,24],[23,24],[23,25],[24,26],
  [25,27],[26,28],[27,29],[28,30],[29,31],[30,32],
  [0,11],[0,12],
];

function scoreColor(p) {
  if (p >= 80) return "#00e676";
  if (p >= 40) return "#ffea00";
  return "#ff1744";
}

// ═══════════════════════════════════════════════════════════════════════════
export default function VideoPoseExtractor() {
  const [phase, setPhase]           = useState("idle");
  // idle | loading_mp | ready | extracting | done | error
  const [mpLoaded, setMpLoaded]     = useState(false);
  const [videoURL, setVideoURL]     = useState(null);
  const [videoName, setVideoName]   = useState("");
  const [videoDuration, setVideoDuration] = useState(0);
  const [progress, setProgress]     = useState(0);   // 0–100
  const [framesTotal, setFramesTotal] = useState(0);
  const [framesDone, setFramesDone] = useState(0);
  const [detectedCount, setDetectedCount] = useState(0);
  const [sampleRate, setSampleRate] = useState(3); // frames per second to sample
  const [resultJSON, setResultJSON] = useState(null);
  const [previewTime, setPreviewTime] = useState(0);
  const [errorMsg, setErrorMsg]     = useState("");

  const videoRef    = useRef(null);
  const canvasRef   = useRef(null);   // off-screen processing canvas
  const previewRef  = useRef(null);   // visible preview canvas
  const poseRef     = useRef(null);
  const abortRef    = useRef(false);

  // ── Load MediaPipe ──────────────────────────────────────────────────────
  useEffect(() => {
    setPhase("loading_mp");
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/@mediapipe/pose/pose.js";
    s.onload = () => { setMpLoaded(true); setPhase("idle"); };
    s.onerror = () => { setErrorMsg("Failed to load pose engine. Check your internet connection."); setPhase("error"); };
    document.body.appendChild(s);
    return () => { try { document.body.removeChild(s); } catch(_){} };
  }, []);

  // ── Init pose detector once MP loaded ──────────────────────────────────
  useEffect(() => {
    if (!mpLoaded) return;
    // eslint-disable-next-line no-undef
    const p = new Pose({ locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${f}` });
    p.setOptions({ modelComplexity: 1, smoothLandmarks: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
    poseRef.current = p;
  }, [mpLoaded]);

  // ── Handle video file upload ────────────────────────────────────────────
  const handleVideoUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (videoURL) URL.revokeObjectURL(videoURL);
    const url = URL.createObjectURL(file);
    setVideoURL(url);
    setVideoName(file.name);
    setResultJSON(null);
    setProgress(0);
    setFramesDone(0);
    setFramesTotal(0);
    setDetectedCount(0);
    setPhase("ready");
  };

  // ── Core extraction: scrub video frame-by-frame ─────────────────────────
  const runExtraction = async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const pose = poseRef.current;
    if (!video || !canvas || !pose) return;

    abortRef.current = false;
    setPhase("extracting");
    setProgress(0);
    setFramesDone(0);
    setDetectedCount(0);

    const duration = video.duration;
    const stepSeconds = 1 / sampleRate;
    const timeStamps = [];
    for (let t = 0; t < duration; t += stepSeconds) {
      timeStamps.push(parseFloat(t.toFixed(4)));
    }
    setFramesTotal(timeStamps.length);

    const ctx = canvas.getContext("2d");
    canvas.width = 640; canvas.height = 480;

    const frames = [];
    let detected = 0;

    // Process one frame: seek → draw → send to MediaPipe
    const processFrame = (time) => new Promise((resolve) => {
      if (abortRef.current) { resolve(null); return; }

      // One-shot result handler
      const onResult = (results) => {
        pose.onResults(() => {}); // detach immediately
        if (results.poseLandmarks) {
          detected++;
          resolve({
            time: parseFloat(time.toFixed(3)),
            frameIndex: frames.length,
            landmarks: results.poseLandmarks.map(lm => ({
              x: parseFloat(lm.x.toFixed(4)),
              y: parseFloat(lm.y.toFixed(4)),
              z: parseFloat(lm.z.toFixed(4)),
              v: parseFloat((lm.visibility || 0).toFixed(3)),
            }))
          });
          // Draw skeleton preview on preview canvas
          drawPreview(results.poseLandmarks, time, duration);
        } else {
          resolve({
            time: parseFloat(time.toFixed(3)),
            frameIndex: frames.length,
            landmarks: null  // no detection
          });
        }
      };
      pose.onResults(onResult);

      const seeked = () => {
        video.removeEventListener("seeked", seeked);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        pose.send({ image: canvas }).catch(() => resolve(null));
      };
      video.addEventListener("seeked", seeked, { once: true });
      video.currentTime = time;
    });

    // Process all timestamps sequentially
    for (let i = 0; i < timeStamps.length; i++) {
      if (abortRef.current) break;
      const result = await processFrame(timeStamps[i]);
      if (result) frames.push(result);
      setFramesDone(i + 1);
      setDetectedCount(detected);
      setProgress(Math.round(((i + 1) / timeStamps.length) * 100));
      setPreviewTime(timeStamps[i]);
    }

    if (abortRef.current) { setPhase("ready"); return; }

    // Build final JSON
    const output = {
      version: 1,
      source: "video-pose-extractor",
      videoName: videoName,
      videoDuration: parseFloat(duration.toFixed(3)),
      totalFrames: frames.length,
      detectedFrames: detected,
      sampledEvery: parseFloat(stepSeconds.toFixed(4)),
      sampleRate: sampleRate,
      extractedAt: new Date().toISOString(),
      frames: frames.filter(f => f.landmarks !== null), // keep only detected
    };

    setResultJSON(output);
    setPhase("done");
  };

  // ── Draw skeleton on preview canvas ────────────────────────────────────
  const drawPreview = (landmarks, time, duration) => {
    const cv = previewRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);

    // Draw connections
    CONNECTIONS.forEach(([a, b]) => {
      if (!landmarks[a] || !landmarks[b]) return;
      if ((landmarks[a].visibility||0) < 0.3 || (landmarks[b].visibility||0) < 0.3) return;
      ctx.beginPath();
      ctx.moveTo((1-landmarks[a].x)*cv.width, landmarks[a].y*cv.height);
      ctx.lineTo((1-landmarks[b].x)*cv.width, landmarks[b].y*cv.height);
      ctx.strokeStyle = "#00ccff99"; ctx.lineWidth = 2.5; ctx.stroke();
    });
    // Draw joints
    landmarks.forEach(lm => {
      if ((lm.visibility||0) < 0.3) return;
      ctx.beginPath();
      ctx.arc((1-lm.x)*cv.width, lm.y*cv.height, 4, 0, Math.PI*2);
      ctx.fillStyle = "#00e676"; ctx.fill();
    });
    // Time label
    ctx.fillStyle = "#ffffffcc";
    ctx.font = "bold 13px monospace";
    ctx.fillText(`t = ${time.toFixed(2)}s`, 10, 22);
  };

  // ── Download result JSON ────────────────────────────────────────────────
  const downloadJSON = () => {
    if (!resultJSON) return;
    const blob = new Blob([JSON.stringify(resultJSON, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = videoName.replace(/\.[^.]+$/, "") + "_poses.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const pct = framesTotal > 0 ? Math.round((framesDone / framesTotal) * 100) : 0;
  const detectionRate = framesDone > 0 ? Math.round((detectedCount / framesDone) * 100) : 0;
  const estimatedSize = resultJSON
    ? (JSON.stringify(resultJSON).length / 1024).toFixed(1)
    : null;

  // ═══════════════════════════════════════════════════════════════════════
  return (
    <div style={{
      minHeight:"100vh", background:"#06080f",
      fontFamily:"'Courier New', monospace", color:"#ddd",
      display:"flex", flexDirection:"column", alignItems:"center",
      padding:"24px 14px",
    }}>

      {/* Header */}
      <div style={{textAlign:"center", marginBottom:28}}>
        <div style={{fontSize:10, letterSpacing:7, color:"#00ccff", marginBottom:8}}>POSE ANSWER GENERATOR</div>
        <h1 style={{
          fontSize:30, fontWeight:900, margin:0, letterSpacing:1,
          background:"linear-gradient(120deg,#00ccff,#00e676,#ffea00)",
          WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent"
        }}>VIDEO → POSE JSON</h1>
        <p style={{color:"#555", fontSize:13, marginTop:8, marginBottom:0}}>
          Upload any warm-up video · automatically extract skeleton for every frame · download as answer JSON
        </p>
      </div>

      {/* Loading MP */}
      {phase === "loading_mp" && (
        <StatusPill color="#ffea00">⟳ Loading pose engine…</StatusPill>
      )}

      {phase === "error" && (
        <StatusPill color="#ff1744">⚠ {errorMsg}</StatusPill>
      )}

      <div style={{maxWidth:640, width:"100%"}}>

        {/* ── UPLOAD CARD ── */}
        <div style={{
          background:"#ffffff07", border:"1px solid #ffffff11",
          borderRadius:16, padding:"22px 24px", marginBottom:16
        }}>
          <SectionLabel color="#00ccff">① UPLOAD VIDEO</SectionLabel>
          <p style={{color:"#666", fontSize:12, marginTop:4, marginBottom:14, lineHeight:1.6}}>
            Any warm-up clip works — MP4, WebM, MOV. The tool scrubs through every frame
            and saves the instructor's skeleton pose at each timestamp.
          </p>

          <label style={{
            display:"flex", alignItems:"center", gap:12, cursor:"pointer",
            background: videoURL?"#00e67610":"#ffffff0a",
            border:`1px dashed ${videoURL?"#00e67644":"#ffffff22"}`,
            borderRadius:10, padding:"16px 18px",
            transition:"all 0.2s"
          }}>
            <div style={{fontSize:30}}>🎬</div>
            <div style={{flex:1}}>
              <div style={{fontSize:14, fontWeight:700, color: videoURL?"#00e676":"#aaa"}}>
                {videoURL ? videoName : "Click to choose video file"}
              </div>
              {videoDuration > 0 && (
                <div style={{fontSize:12, color:"#555", marginTop:3}}>
                  Duration: {videoDuration.toFixed(1)}s
                  · Estimated frames @ {sampleRate}fps: {Math.ceil(videoDuration * sampleRate)}
                </div>
              )}
            </div>
            <input type="file" accept="video/*" style={{display:"none"}}
              onChange={handleVideoUpload}
            />
          </label>

          {/* Hidden video for processing */}
          <video
            ref={videoRef} src={videoURL||undefined} preload="auto"
            style={{display:"none"}}
            onLoadedMetadata={e => setVideoDuration(e.target.duration)}
          />
          {/* Off-screen processing canvas */}
          <canvas ref={canvasRef} style={{display:"none"}} />
        </div>

        {/* ── SAMPLE RATE ── */}
        {videoURL && phase !== "extracting" && phase !== "done" && (
          <div style={{
            background:"#ffffff07", border:"1px solid #ffffff11",
            borderRadius:16, padding:"18px 24px", marginBottom:16
          }}>
            <SectionLabel color="#ffea00">② SAMPLE RATE</SectionLabel>
            <p style={{color:"#666", fontSize:12, marginTop:4, marginBottom:14}}>
              How many frames per second to capture. Higher = more accurate but larger file.
            </p>
            <div style={{display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:8}}>
              {[
                { fps:1,  label:"1 fps",  note:"Light · ~1 frame/sec" },
                { fps:3,  label:"3 fps",  note:"Balanced · recommended" },
                { fps:5,  label:"5 fps",  note:"Smooth · bigger file" },
                { fps:10, label:"10 fps", note:"High detail · large" },
              ].map(opt => (
                <button key={opt.fps}
                  onClick={() => setSampleRate(opt.fps)}
                  style={{
                    padding:"10px 6px", borderRadius:10, cursor:"pointer",
                    fontFamily:"inherit", textAlign:"center",
                    background: sampleRate===opt.fps ? "#ffea0018" : "#ffffff08",
                    border:`1px solid ${sampleRate===opt.fps?"#ffea0066":"#ffffff14"}`,
                    color: sampleRate===opt.fps ? "#ffea00" : "#777",
                    transition:"all 0.15s"
                  }}>
                  <div style={{fontSize:16, fontWeight:900}}>{opt.label}</div>
                  <div style={{fontSize:10, marginTop:3, lineHeight:1.4}}>{opt.note}</div>
                </button>
              ))}
            </div>

            {videoDuration > 0 && (
              <div style={{
                marginTop:12, background:"#ffffff08", borderRadius:8,
                padding:"8px 14px", fontSize:12, color:"#666",
                display:"flex", justifyContent:"space-between"
              }}>
                <span>Total frames to process:</span>
                <span style={{color:"#ffea00", fontWeight:700}}>
                  {Math.ceil(videoDuration * sampleRate)} frames
                </span>
              </div>
            )}
          </div>
        )}

        {/* ── EXTRACT BUTTON ── */}
        {videoURL && (phase === "ready") && (
          <button
            onClick={runExtraction}
            disabled={!mpLoaded}
            style={{
              width:"100%", padding:"15px", borderRadius:12, border:"none",
              background: mpLoaded
                ? "linear-gradient(135deg,#00ccff,#00e676)"
                : "#1a1a2a",
              color: mpLoaded ? "#06080f" : "#333",
              fontSize:15, fontWeight:900, letterSpacing:3,
              fontFamily:"inherit", cursor: mpLoaded?"pointer":"not-allowed",
              marginBottom:16
            }}
          >
            {mpLoaded ? "⚡ EXTRACT POSES FROM VIDEO" : "Loading pose engine…"}
          </button>
        )}

        {/* ── PROGRESS ── */}
        {phase === "extracting" && (
          <div style={{
            background:"#ffffff07", border:"1px solid #ffffff11",
            borderRadius:16, padding:"22px 24px", marginBottom:16
          }}>
            <SectionLabel color="#00e676">EXTRACTING POSES…</SectionLabel>

            {/* Preview canvas */}
            <div style={{
              position:"relative", borderRadius:10, overflow:"hidden",
              background:"#000", marginTop:12, marginBottom:16,
              border:"1px solid #00ccff22", aspectRatio:"4/3"
            }}>
              <canvas ref={previewRef} width={640} height={480}
                style={{width:"100%", height:"100%", objectFit:"cover", display:"block"}}
              />
              <div style={{
                position:"absolute", top:8, right:10,
                background:"#00000099", border:"1px solid #00ccff33",
                borderRadius:6, padding:"3px 10px", fontSize:11, color:"#00ccff"
              }}>
                t = {previewTime.toFixed(2)}s
              </div>
            </div>

            {/* Big progress bar */}
            <div style={{
              background:"#ffffff0f", borderRadius:6, height:10,
              overflow:"hidden", marginBottom:10
            }}>
              <div style={{
                height:"100%", borderRadius:6,
                background:`linear-gradient(90deg, ${scoreColor(pct)}, #00ccff)`,
                width:`${pct}%`, transition:"width 0.3s"
              }}/>
            </div>

            {/* Stats row */}
            <div style={{display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:8, marginBottom:14}}>
              <StatBox label="PROGRESS" value={`${pct}%`} color="#00ccff"/>
              <StatBox label="FRAMES" value={`${framesDone}/${framesTotal}`} color="#ffea00"/>
              <StatBox label="DETECTED" value={`${detectionRate}%`} color={scoreColor(detectionRate)}/>
            </div>

            <button
              onClick={() => { abortRef.current = true; }}
              style={{
                width:"100%", padding:"10px", borderRadius:10,
                background:"#ff174410", border:"1px solid #ff174433",
                color:"#ff1744", fontSize:13, letterSpacing:2,
                cursor:"pointer", fontFamily:"inherit"
              }}
            >
              ✕ CANCEL
            </button>
          </div>
        )}

        {/* ── DONE ── */}
        {phase === "done" && resultJSON && (
          <div style={{
            background:"#00e67608", border:"1px solid #00e67633",
            borderRadius:16, padding:"22px 24px", marginBottom:16
          }}>
            <SectionLabel color="#00e676">✓ EXTRACTION COMPLETE</SectionLabel>

            {/* Summary stats */}
            <div style={{
              display:"grid", gridTemplateColumns:"repeat(2,1fr)",
              gap:10, marginTop:14, marginBottom:18
            }}>
              <StatBox label="FRAMES CAPTURED" value={resultJSON.frames.length} color="#00e676"/>
              <StatBox label="VIDEO DURATION" value={`${resultJSON.videoDuration.toFixed(1)}s`} color="#00ccff"/>
              <StatBox label="DETECTION RATE" value={`${Math.round(resultJSON.detectedFrames/resultJSON.totalFrames*100)}%`} color="#ffea00"/>
              <StatBox label="FILE SIZE" value={`${estimatedSize} KB`} color="#aa88ff"/>
            </div>

            {/* JSON preview */}
            <div style={{
              background:"#00000088", borderRadius:10, padding:"12px 14px",
              fontSize:11, color:"#00e676", fontFamily:"monospace",
              overflowX:"auto", marginBottom:16,
              borderLeft:"3px solid #00e676",
              whiteSpace:"pre", lineHeight:1.6
            }}>
{`{
  "version": 1,
  "source": "video-pose-extractor",
  "videoName": "${resultJSON.videoName}",
  "videoDuration": ${resultJSON.videoDuration},
  "totalFrames": ${resultJSON.totalFrames},
  "sampleRate": ${resultJSON.sampleRate},
  "frames": [
    {
      "time": ${resultJSON.frames[0]?.time ?? 0},
      "frameIndex": 0,
      "landmarks": [ ...33 joints... ]
    },
    ... ${resultJSON.frames.length} frames total
  ]
}`}
            </div>

            {/* Usage instructions */}
            <div style={{
              background:"#ffffff07", borderRadius:10, padding:"12px 14px",
              marginBottom:16
            }}>
              <div style={{fontSize:10, letterSpacing:4, color:"#888", marginBottom:8}}>HOW TO USE IN THE GAME</div>
              {[
                ["🎬","Upload the original video as Reference Video"],
                ["🦴","Upload this JSON as Pose Answer JSON"],
                ["▶","The game matches player poses to each frame automatically"],
              ].map(([e,t])=>(
                <div key={t} style={{display:"flex",gap:8,marginBottom:6,alignItems:"flex-start"}}>
                  <span style={{minWidth:20}}>{e}</span>
                  <span style={{fontSize:12, color:"#888", lineHeight:1.5}}>{t}</span>
                </div>
              ))}
            </div>

            {/* Download button */}
            <button onClick={downloadJSON} style={{
              width:"100%", padding:"14px", borderRadius:12, border:"none",
              background:"linear-gradient(135deg,#00e676,#00ccff)",
              color:"#06080f", fontSize:15, fontWeight:900,
              letterSpacing:3, fontFamily:"inherit", cursor:"pointer"
            }}>
              ⬇ DOWNLOAD POSE JSON
            </button>

            <button
              onClick={() => {
                setPhase("ready"); setResultJSON(null);
                setProgress(0); setFramesDone(0); setDetectedCount(0);
              }}
              style={{
                width:"100%", marginTop:10, padding:"10px", borderRadius:10,
                background:"transparent", border:"1px solid #ffffff1a",
                color:"#666", fontSize:12, letterSpacing:2,
                cursor:"pointer", fontFamily:"inherit"
              }}
            >
              ↺ EXTRACT ANOTHER VIDEO
            </button>
          </div>
        )}

        {/* How it works */}
        {phase === "idle" || phase === "ready" ? (
          <div style={{
            background:"#ffffff05", border:"1px solid #ffffff0a",
            borderRadius:14, padding:"18px 22px", marginTop:4
          }}>
            <div style={{fontSize:10, letterSpacing:4, color:"#444", marginBottom:12}}>HOW IT WORKS</div>
            {[
              ["⚡","Scrubs through your video frame-by-frame (no playback needed)"],
              ["🦴","Runs MediaPipe pose detection on each frame silently"],
              ["💾","Saves 33-joint skeleton + timestamp for every frame into 1 JSON"],
              ["🎮","Drop both video + JSON into the game — done!"],
            ].map(([e,t]) => (
              <div key={t} style={{display:"flex",gap:10,marginBottom:8,alignItems:"flex-start"}}>
                <span style={{fontSize:16,minWidth:24}}>{e}</span>
                <span style={{fontSize:12,color:"#555",lineHeight:1.6}}>{t}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <style>{`
        @keyframes spin { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
      `}</style>
    </div>
  );
}

function SectionLabel({ color, children }) {
  return (
    <div style={{ fontSize:10, letterSpacing:5, color, fontWeight:700 }}>
      {children}
    </div>
  );
}

function StatusPill({ color, children }) {
  return (
    <div style={{
      background:`${color}18`, border:`1px solid ${color}44`,
      borderRadius:20, padding:"6px 18px", fontSize:13, color,
      marginBottom:16, letterSpacing:1
    }}>
      {children}
    </div>
  );
}

function StatBox({ label, value, color }) {
  return (
    <div style={{
      background:"#ffffff08", borderRadius:10, padding:"10px 14px",
      textAlign:"center"
    }}>
      <div style={{fontSize:10, color:"#555", letterSpacing:3, marginBottom:4}}>{label}</div>
      <div style={{fontSize:20, fontWeight:900, color}}>{value}</div>
    </div>
  );
}
