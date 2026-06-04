import { useState, useRef, useEffect, useCallback } from "react";

const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [24, 26],
  [25, 27], [26, 28], [27, 29], [28, 30], [29, 31], [30, 32],
  [0, 1], [1, 3], [0, 2], [2, 4],
  [0, 11], [0, 12],
];

const JOINT_NAMES = {
  0:"Nose",11:"L.Shoulder",12:"R.Shoulder",13:"L.Elbow",14:"R.Elbow",
  15:"L.Wrist",16:"R.Wrist",23:"L.Hip",24:"R.Hip",25:"L.Knee",
  26:"R.Knee",27:"L.Ankle",28:"R.Ankle"
};

const PHASES = [
  { id: "idle",      label: "Ready",       color: "#00f5d4" },
  { id: "countdown", label: "Get Ready!",  color: "#fee440" },
  { id: "recording", label: "● REC",       color: "#f15bb5" },
  { id: "processing",label: "Processing…", color: "#9b5de5" },
  { id: "done",      label: "✓ Saved",     color: "#00f5d4" },
];

export default function PoseRecorder() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const overlayRef = useRef(null);
  const poseRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const animFrameRef = useRef(null);
  const recordedPosesRef = useRef([]);
  const frameCountRef = useRef(0);

  const [phase, setPhase] = useState("idle");
  const [countdown, setCountdown] = useState(3);
  const [duration, setDuration] = useState(0);
  const [recordings, setRecordings] = useState([]);
  const [skeletonVisible, setSkeletonVisible] = useState(true);
  const [fps, setFps] = useState(0);
  const [jointCount, setJointCount] = useState(0);
  const [error, setError] = useState("");
  const [mpLoaded, setMpLoaded] = useState(false);
  const [selectedRec, setSelectedRec] = useState(null);

  const fpsCountRef = useRef({ count: 0, last: Date.now() });

  // Load MediaPipe
  useEffect(() => {
    const script1 = document.createElement("script");
    script1.src = "https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js";
    const script2 = document.createElement("script");
    script2.src = "https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils/drawing_utils.js";
    const script3 = document.createElement("script");
    script3.src = "https://cdn.jsdelivr.net/npm/@mediapipe/pose/pose.js";
    script3.onload = () => setMpLoaded(true);
    document.body.appendChild(script1);
    document.body.appendChild(script2);
    document.body.appendChild(script3);
    return () => {
      [script1, script2, script3].forEach(s => document.body.removeChild(s));
    };
  }, []);

  // Init camera + pose
  useEffect(() => {
    if (!mpLoaded) return;
    let active = true;

    async function init() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        // eslint-disable-next-line no-undef
        const pose = new Pose({
          locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${f}`
        });
        pose.setOptions({ modelComplexity: 1, smoothLandmarks: true, minDetectionConfidence: 0.6, minTrackingConfidence: 0.6 });
        pose.onResults(onResults);
        poseRef.current = pose;

        const processFrame = async () => {
          if (!active || !videoRef.current) return;
          if (videoRef.current.readyState >= 2) {
            await pose.send({ image: videoRef.current });
          }
          animFrameRef.current = requestAnimationFrame(processFrame);
        };
        processFrame();
      } catch (e) {
        setError("Camera access denied. Please allow camera permissions.");
      }
    }
    init();

    return () => {
      active = false;
      cancelAnimationFrame(animFrameRef.current);
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, [mpLoaded]);

  const onResults = useCallback((results) => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // FPS calc
    fpsCountRef.current.count++;
    const now = Date.now();
    if (now - fpsCountRef.current.last >= 1000) {
      setFps(fpsCountRef.current.count);
      fpsCountRef.current = { count: 0, last: now };
    }

    if (!results.poseLandmarks) { setJointCount(0); return; }
    const lms = results.poseLandmarks;
    setJointCount(lms.length);

    if (!skeletonVisible) return;

    // Draw connections
    POSE_CONNECTIONS.forEach(([a, b]) => {
      if (lms[a] && lms[b] && lms[a].visibility > 0.3 && lms[b].visibility > 0.3) {
        const x1 = lms[a].x * canvas.width;
        const y1 = lms[a].y * canvas.height;
        const x2 = lms[b].x * canvas.width;
        const y2 = lms[b].y * canvas.height;
        const grad = ctx.createLinearGradient(x1, y1, x2, y2);
        grad.addColorStop(0, "#00f5d4aa");
        grad.addColorStop(1, "#9b5de5aa");
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 3;
        ctx.shadowColor = "#00f5d4";
        ctx.shadowBlur = 8;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
    });

    // Draw joints
    lms.forEach((lm, i) => {
      if (lm.visibility < 0.3) return;
      const x = lm.x * canvas.width;
      const y = lm.y * canvas.height;
      const isKey = JOINT_NAMES[i] !== undefined;
      ctx.beginPath();
      ctx.arc(x, y, isKey ? 6 : 3, 0, Math.PI * 2);
      ctx.fillStyle = isKey ? "#fee440" : "#ffffff88";
      ctx.shadowColor = isKey ? "#fee440" : "#fff";
      ctx.shadowBlur = isKey ? 12 : 4;
      ctx.fill();
      ctx.shadowBlur = 0;
    });

    // Save frame if recording
    if (poseRef.current && recordedPosesRef.current !== null) {
      const phase = poseRef._phase;
    }
    frameCountRef.current++;

  }, [skeletonVisible]);

  // Store poses during recording
  const phaseRef = useRef("idle");
  useEffect(() => { phaseRef.current = phase; }, [phase]);

  // Patch onResults to also save poses
  useEffect(() => {
    if (!poseRef.current) return;
    poseRef.current.onResults((results) => {
      onResults(results);
      if (phaseRef.current === "recording" && results.poseLandmarks) {
        recordedPosesRef.current.push({
          frame: frameCountRef.current,
          timestamp: Date.now(),
          landmarks: results.poseLandmarks.map(lm => ({
            x: parseFloat(lm.x.toFixed(4)),
            y: parseFloat(lm.y.toFixed(4)),
            z: parseFloat(lm.z.toFixed(4)),
            v: parseFloat((lm.visibility || 0).toFixed(3))
          }))
        });
      }
    });
  }, [onResults, mpLoaded]);

  // Countdown then record
  const startCountdown = () => {
    setPhase("countdown");
    setCountdown(3);
    let c = 3;
    const tick = setInterval(() => {
      c--;
      setCountdown(c);
      if (c <= 0) {
        clearInterval(tick);
        beginRecording();
      }
    }, 1000);
  };

  const beginRecording = () => {
    recordedPosesRef.current = [];
    frameCountRef.current = 0;
    chunksRef.current = [];
    setDuration(0);
    setPhase("recording");

    // Record video stream
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    // Composite video+skeleton onto a recording canvas
    const recCanvas = document.createElement("canvas");
    recCanvas.width = 640; recCanvas.height = 480;
    const recCtx = recCanvas.getContext("2d");

    const drawComposite = () => {
      if (phaseRef.current !== "recording") return;
      recCtx.drawImage(canvas, 0, 0);
      recCtx.drawImage(overlay, 0, 0);
      requestAnimationFrame(drawComposite);
    };
    requestAnimationFrame(drawComposite);

    const recStream = recCanvas.captureStream(30);
    const mr = new MediaRecorder(recStream, { mimeType: "video/webm;codecs=vp8" });
    mr.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
    mr.start(100);
    mediaRecorderRef.current = mr;

    // Duration counter
    const start = Date.now();
    const dur = setInterval(() => {
      if (phaseRef.current !== "recording") { clearInterval(dur); return; }
      setDuration(Math.floor((Date.now() - start) / 1000));
    }, 500);
  };

  const stopRecording = () => {
    if (phaseRef.current !== "recording") return;
    setPhase("processing");

    mediaRecorderRef.current?.stop();
    setTimeout(() => {
      const blob = new Blob(chunksRef.current, { type: "video/webm" });
      const url = URL.createObjectURL(blob);
      const poses = [...recordedPosesRef.current];
      const posesJson = JSON.stringify({ frames: poses, total: poses.length, fps: fps }, null, 2);
      const posesBlob = new Blob([posesJson], { type: "application/json" });
      const posesUrl = URL.createObjectURL(posesBlob);
      const id = Date.now();
      setRecordings(prev => [...prev, {
        id, url, posesUrl, posesJson,
        duration: duration,
        frameCount: poses.length,
        label: `Take ${prev.length + 1}`
      }]);
      setPhase("done");
      setTimeout(() => setPhase("idle"), 2000);
    }, 500);
  };

  // Mirror webcam to canvas
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    let raf;
    const draw = () => {
      const ctx = canvas.getContext("2d");
      ctx.save();
      ctx.scale(-1, 1);
      ctx.drawImage(video, -canvas.width, 0, canvas.width, canvas.height);
      ctx.restore();
      raf = requestAnimationFrame(draw);
    };
    video.addEventListener("loadeddata", () => { draw(); });
    return () => cancelAnimationFrame(raf);
  }, []);

  const phaseInfo = PHASES.find(p => p.id === phase) || PHASES[0];

  return (
    <div style={{
      minHeight: "100vh", background: "#0a0a0f",
      fontFamily: "'Courier New', monospace",
      color: "#e0e0e0", display: "flex", flexDirection: "column", alignItems: "center",
      padding: "24px 16px"
    }}>
      {/* Header */}
      <div style={{ textAlign: "center", marginBottom: 24 }}>
        <div style={{ fontSize: 11, letterSpacing: 6, color: "#9b5de5", marginBottom: 6 }}>
          POSE CAPTURE SYSTEM
        </div>
        <h1 style={{
          fontSize: 28, fontWeight: 900, margin: 0,
          background: "linear-gradient(135deg, #00f5d4, #9b5de5)",
          WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent"
        }}>
          RECORD YOUR ANSWER
        </h1>
        <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>
          Move → Skeleton detected → Saved as reference answer
        </div>
      </div>

      {error && (
        <div style={{ background: "#ff000022", border: "1px solid #f15bb5", borderRadius: 8, padding: "12px 20px", marginBottom: 16, color: "#f15bb5", fontSize: 13 }}>
          ⚠ {error}
        </div>
      )}

      {!mpLoaded && (
        <div style={{ color: "#9b5de5", fontSize: 13, marginBottom: 16, display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ animation: "spin 1s linear infinite", display: "inline-block" }}>⟳</span>
          Loading pose detection engine…
        </div>
      )}

      {/* Main camera view */}
      <div style={{ position: "relative", borderRadius: 16, overflow: "hidden", boxShadow: `0 0 40px ${phaseInfo.color}44`, border: `2px solid ${phaseInfo.color}66` }}>
        <video ref={videoRef} style={{ display: "none" }} playsInline muted />
        <canvas ref={canvasRef} width={640} height={480} style={{ display: "block", transform: "scaleX(-1)" }} />
        <canvas ref={overlayRef} width={640} height={480} style={{ position: "absolute", top: 0, left: 0, pointerEvents: "none", transform: "scaleX(-1)" }} />

        {/* HUD top-left */}
        <div style={{ position: "absolute", top: 12, left: 12, display: "flex", flexDirection: "column", gap: 4 }}>
          <HudBadge label="FPS" value={fps} color="#00f5d4" />
          <HudBadge label="JOINTS" value={jointCount} color="#fee440" />
          {phase === "recording" && <HudBadge label="FRAMES" value={recordedPosesRef.current.length} color="#f15bb5" />}
        </div>

        {/* HUD top-right: status */}
        <div style={{
          position: "absolute", top: 12, right: 12,
          background: "#00000088", border: `1px solid ${phaseInfo.color}`,
          borderRadius: 8, padding: "4px 12px", fontSize: 13,
          color: phaseInfo.color, fontWeight: 700, letterSpacing: 2
        }}>
          {phaseInfo.label}
          {phase === "recording" && <span style={{ marginLeft: 8 }}>{duration}s</span>}
        </div>

        {/* Countdown overlay */}
        {phase === "countdown" && (
          <div style={{
            position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center",
            background: "#00000066"
          }}>
            <div style={{
              fontSize: 120, fontWeight: 900, color: "#fee440",
              textShadow: "0 0 60px #fee440",
              animation: "pulse 0.9s ease-in-out infinite"
            }}>
              {countdown}
            </div>
          </div>
        )}

        {/* Skeleton toggle */}
        <button onClick={() => setSkeletonVisible(v => !v)} style={{
          position: "absolute", bottom: 12, left: 12,
          background: "#00000088", border: `1px solid ${skeletonVisible ? "#00f5d4" : "#444"}`,
          borderRadius: 6, padding: "4px 10px", color: skeletonVisible ? "#00f5d4" : "#666",
          fontSize: 11, cursor: "pointer", letterSpacing: 1
        }}>
          {skeletonVisible ? "SKELETON ON" : "SKELETON OFF"}
        </button>
      </div>

      {/* Controls */}
      <div style={{ display: "flex", gap: 12, marginTop: 20 }}>
        {phase === "idle" && (
          <ActionButton onClick={startCountdown} color="#00f5d4" disabled={!mpLoaded}>
            ⬤ START RECORDING
          </ActionButton>
        )}
        {phase === "recording" && (
          <ActionButton onClick={stopRecording} color="#f15bb5">
            ■ STOP & SAVE
          </ActionButton>
        )}
        {(phase === "countdown" || phase === "processing") && (
          <ActionButton color="#666" disabled>
            {phase === "countdown" ? `Starting in ${countdown}…` : "Saving…"}
          </ActionButton>
        )}
      </div>

      {/* Instructions */}
      <div style={{
        marginTop: 20, display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10,
        maxWidth: 640, width: "100%"
      }}>
        {[
          { icon: "①", text: "Press START and do your warm-up move" },
          { icon: "②", text: "Skeleton is captured frame-by-frame" },
          { icon: "③", text: "Video + JSON saved as your answer" },
        ].map(({ icon, text }) => (
          <div key={icon} style={{
            background: "#ffffff08", border: "1px solid #ffffff11",
            borderRadius: 10, padding: "12px", textAlign: "center"
          }}>
            <div style={{ fontSize: 20, color: "#9b5de5", marginBottom: 4 }}>{icon}</div>
            <div style={{ fontSize: 11, color: "#888", lineHeight: 1.5 }}>{text}</div>
          </div>
        ))}
      </div>

      {/* Recordings list */}
      {recordings.length > 0 && (
        <div style={{ marginTop: 28, maxWidth: 640, width: "100%" }}>
          <div style={{ fontSize: 11, letterSpacing: 4, color: "#9b5de5", marginBottom: 12 }}>
            SAVED ANSWERS ({recordings.length})
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {recordings.map(rec => (
              <div key={rec.id} style={{
                background: "#ffffff08", border: "1px solid #00f5d422",
                borderRadius: 12, padding: "14px 16px",
                display: "flex", alignItems: "center", gap: 14,
                flexWrap: "wrap"
              }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, color: "#00f5d4", fontSize: 14 }}>{rec.label}</div>
                  <div style={{ fontSize: 11, color: "#666", marginTop: 2 }}>
                    {rec.duration}s · {rec.frameCount} pose frames captured
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <a href={rec.url} download={`${rec.label.replace(" ","_")}.webm`}>
                    <SmallBtn color="#00f5d4">⬇ Video</SmallBtn>
                  </a>
                  <a href={rec.posesUrl} download={`${rec.label.replace(" ","_")}_poses.json`}>
                    <SmallBtn color="#9b5de5">⬇ Poses JSON</SmallBtn>
                  </a>
                  <SmallBtn color="#fee440" onClick={() => setSelectedRec(rec.id === selectedRec ? null : rec.id)}>
                    {selectedRec === rec.id ? "Hide Preview" : "▶ Preview"}
                  </SmallBtn>
                </div>
                {selectedRec === rec.id && (
                  <div style={{ width: "100%", marginTop: 8, display: "flex", gap: 12, flexWrap: "wrap" }}>
                    <video src={rec.url} controls style={{ borderRadius: 8, maxWidth: 300, width: "100%" }} />
                    <div style={{
                      flex: 1, background: "#00000088", borderRadius: 8, padding: 10,
                      fontSize: 10, color: "#00f5d4", fontFamily: "monospace",
                      overflowY: "auto", maxHeight: 160, whiteSpace: "pre-wrap", minWidth: 180
                    }}>
                      {JSON.stringify(JSON.parse(rec.posesJson).frames.slice(0, 3), null, 2)}
                      {"\n…"}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <style>{`
        @keyframes pulse { 0%,100%{transform:scale(1);opacity:1} 50%{transform:scale(1.1);opacity:.8} }
        @keyframes spin { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
        a { text-decoration: none; }
      `}</style>
    </div>
  );
}

function HudBadge({ label, value, color }) {
  return (
    <div style={{ background: "#00000099", borderRadius: 5, padding: "2px 8px", fontSize: 11, color }}>
      <span style={{ color: "#555", marginRight: 4 }}>{label}</span>{value}
    </div>
  );
}

function ActionButton({ onClick, color, disabled, children }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{
      background: disabled ? "#ffffff08" : `${color}18`,
      border: `2px solid ${disabled ? "#333" : color}`,
      borderRadius: 10, padding: "12px 28px", fontSize: 14, fontWeight: 700,
      letterSpacing: 2, color: disabled ? "#444" : color,
      cursor: disabled ? "not-allowed" : "pointer",
      transition: "all 0.2s", fontFamily: "inherit",
      boxShadow: disabled ? "none" : `0 0 20px ${color}44`
    }}>
      {children}
    </button>
  );
}

function SmallBtn({ onClick, color, children }) {
  return (
    <button onClick={onClick} style={{
      background: `${color}18`, border: `1px solid ${color}66`,
      borderRadius: 6, padding: "5px 12px", fontSize: 11, color,
      cursor: "pointer", fontFamily: "inherit", letterSpacing: 1
    }}>
      {children}
    </button>
  );
}
