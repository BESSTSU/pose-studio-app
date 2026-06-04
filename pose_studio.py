#!/usr/bin/env python3
"""
Pose Studio — all-in-one pose tracking toolkit
  Tab 1 · Recorder  : live webcam → .mp4 + poses.json
  Tab 2 · Extractor : video file  → poses.json
  Tab 3 · Game      : live warm-up challenge with leaderboard

Install : pip install mediapipe opencv-python pillow
Run     : python pose_studio.py
"""

import cv2, json, os, time, threading
import tkinter as tk
from tkinter import ttk, filedialog
from PIL import Image, ImageTk
import mediapipe as mp
import numpy as np
from types import SimpleNamespace
from datetime import datetime

# ─── Sizes & colours ─────────────────────────────────────────────────────────
CAM_W, CAM_H   = 640, 480
DISP_W, DISP_H = 560, 420

BG, FG       = "#0d0d14", "#e0e0e0"
C_CYAN       = "#00f5d4"
C_PURP       = "#9b5de5"
C_GREEN      = "#22ff88"
C_YEL        = "#ffdd00"
C_RED        = "#ff4466"
C_PINK       = "#f15bb5"

# ─── Skeleton connections (MediaPipe 33-point model) ─────────────────────────
CONNECTIONS = [
    (11,12),(11,13),(13,15),(12,14),(14,16),(11,23),(12,24),
    (23,24),(23,25),(24,26),(25,27),(26,28),(27,29),(28,30),
    (29,31),(30,32),(0,11),(0,12),
]
KEY_JOINTS = {0,11,12,13,14,15,16,23,24,25,26,27,28}

def _sbgr(s):
    """Score (0-100) → BGR colour tuple."""
    if s >= 80: return (136, 255, 34)
    if s >= 50: return (0,   221, 255)
    return              (70,  68,  255)

def _shex(s):
    """Score (0-100) → hex colour string."""
    if s >= 80: return C_GREEN
    if s >= 50: return C_YEL
    return C_RED

def draw_skeleton(frame, lms, color=(0, 245, 212), mirror=True, score=None):
    """Draw pose skeleton on an OpenCV BGR frame (in-place)."""
    if lms is None:
        return
    h, w  = frame.shape[:2]
    pts   = lms.landmark
    col   = _sbgr(score) if score is not None else color
    for a, b in CONNECTIONS:
        la, lb = pts[a], pts[b]
        if la.visibility < 0.3 or lb.visibility < 0.3:
            continue
        xa = int((1 - la.x if mirror else la.x) * w); ya = int(la.y * h)
        xb = int((1 - lb.x if mirror else lb.x) * w); yb = int(lb.y * h)
        cv2.line(frame, (xa, ya), (xb, yb), col, 2, cv2.LINE_AA)
    for i, pt in enumerate(pts):
        if pt.visibility < 0.3:
            continue
        x = int((1 - pt.x if mirror else pt.x) * w)
        y = int(pt.y * h)
        cv2.circle(frame, (x, y), 6 if i in KEY_JOINTS else 3, col, -1)

class _Landmarks:
    """Wraps stored pose dicts to look like MediaPipe landmarks."""
    def __init__(self, data):
        self.landmark = [
            SimpleNamespace(x=d["x"], y=d["y"], z=d["z"],
                            visibility=d.get("visibility", d.get("v", 0)))
            for d in data
        ]

def pose_similarity(ref_lms, usr_lms):
    """Compare two landmark sets (MediaPipe or _Landmarks), return 0-100."""
    if ref_lms is None or usr_lms is None:
        return 0
    joints = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
    a = ref_lms.landmark
    b = usr_lms.landmark

    def normalize(pts):
        cx = (pts[11].x + pts[12].x + pts[23].x + pts[24].x) / 4
        cy = (pts[11].y + pts[12].y + pts[23].y + pts[24].y) / 4
        scale = max(((pts[11].x-pts[12].x)**2 + (pts[11].y-pts[23].y)**2)**0.5, 0.01)
        return [((pts[i].x-cx)/scale, (pts[i].y-cy)/scale) for i in joints]

    na, nb = normalize(a), normalize(b)
    diffs = [((ax-bx)**2+(ay-by)**2)**0.5 for (ax,ay),(bx,by) in zip(na,nb)]
    return max(0, min(100, int(100 * (1 - sum(diffs)/len(diffs) * 1.5))))

# ══ GAME MOVES ════════════════════════════════════════════════════════════════
# Add, remove, or edit entries here to change the warm-up sequence.
# check(p) receives a list of 33 MediaPipe landmarks; return 0-100.
MOVES = [
    dict(name="Arms Up",       dur=3, hint="Raise both arms above your head",
         check=lambda p: (50 if p[15].y < p[11].y - 0.10 else 0)
                        +(50 if p[16].y < p[12].y - 0.10 else 0)),

    dict(name="Arms Out",      dur=3, hint="Stretch arms wide to the sides",
         check=lambda p: (50 if abs(p[15].x - p[11].x) > 0.18 else 0)
                        +(50 if abs(p[16].x - p[12].x) > 0.18 else 0)),

    dict(name="Hands on Hips", dur=3, hint="Place both hands on your hips",
         check=lambda p: (50 if abs(p[15].x-p[23].x)<0.12 and abs(p[15].y-p[23].y)<0.15 else 0)
                        +(50 if abs(p[16].x-p[24].x)<0.12 and abs(p[16].y-p[24].y)<0.15 else 0)),

    dict(name="Left Arm Up",   dur=3, hint="Raise your left arm high",
         check=lambda p: (70 if p[15].y < p[11].y - 0.12 else 0)
                        +(30 if p[16].y > p[12].y - 0.05 else 0)),

    dict(name="Right Arm Up",  dur=3, hint="Raise your right arm high",
         check=lambda p: (70 if p[16].y < p[12].y - 0.12 else 0)
                        +(30 if p[15].y > p[11].y - 0.05 else 0)),

    dict(name="Power Squat",   dur=4, hint="Bend your knees into a deep squat",
         check=lambda p: (50 if p[25].y > p[23].y + 0.06 else 0)
                        +(50 if p[26].y > p[24].y + 0.06 else 0)),

    dict(name="Reach Right",   dur=3, hint="Lean and reach to your right",
         check=lambda p: (60 if p[16].x < p[12].x - 0.08 else 0)
                        +(40 if p[12].y < p[11].y - 0.02 else 0)),

    dict(name="Reach Left",    dur=3, hint="Lean and reach to your left",
         check=lambda p: (60 if p[15].x > p[11].x + 0.08 else 0)
                        +(40 if p[11].y < p[12].y - 0.02 else 0)),
]


# ══ Main application ══════════════════════════════════════════════════════════
class PoseStudio:

    def __init__(self, root: tk.Tk):
        self.root = root
        root.title("Pose Studio")
        root.configure(bg=BG)
        root.geometry("720x900")
        root.protocol("WM_DELETE_WINDOW", self._on_close)

        # shared webcam state (written by camera thread, read by main thread)
        self._lock        = threading.Lock()
        self.latest_frame = None
        self.latest_lms   = None
        self.cam_running  = False

        # ── recorder state ────────────────────────────────────────────────────
        self.rec_phase  = "idle"   # idle | countdown | recording
        self.rec_writer = None
        self.rec_poses  = []
        self.rec_nf     = 0        # frame counter
        self.rec_t0     = 0.0      # phase start time
        self.rec_video_path = ""

        # ── game state ────────────────────────────────────────────────────────
        self.g_scene    = "intro"  # intro | countdown | playing | between | results | board
        self.g_move_idx = 0
        self.g_accum    = []       # score samples for the current move
        self.g_scores   = []       # [{name, score}, …] one per move
        self.g_live     = 0        # score shown this frame
        self.g_total    = 0
        self.g_lboard   = [
            {"n": "ACE", "s": 94}, {"n": "ZEN", "s": 88},
            {"n": "KAI", "s": 81}, {"n": "MAX", "s": 76},
        ]

        # ── video game state ──────────────────────────────────────────────────
        self.vg_video_path  = None
        self.vg_json_path   = None
        self.vg_json_frames = {}     # {frame_index: _Landmarks}
        self.vg_ref_fps     = 30.0
        self.vg_ref_total   = 0      # total frames in reference video
        self.vg_ref_cap     = None   # VideoCapture for playback
        self.vg_playing     = False
        self.vg_start_time  = 0.0
        self.vg_total_score = []

        self._apply_style()
        self._build_ui()

        self.mp_pose = mp.solutions.pose.Pose(
            model_complexity=1, smooth_landmarks=True,
            min_detection_confidence=0.6, min_tracking_confidence=0.6)

        threading.Thread(target=self._cam_loop, daemon=True).start()
        self._ui_tick()

    # ── Tkinter styling ───────────────────────────────────────────────────────
    def _apply_style(self):
        s = ttk.Style()
        s.theme_use("clam")
        s.configure("T.TFrame",      background=BG)
        s.configure("TNotebook",     background=BG, borderwidth=0)
        s.configure("TNotebook.Tab", background="#1a1a2a", foreground="#777",
                    font=("Courier New", 10, "bold"), padding=[12, 6])
        s.map("TNotebook.Tab",
              background=[("selected", "#2a2a3a")],
              foreground=[("selected", C_CYAN)])
        s.configure("TProgressbar", troughcolor="#1a1a2a",
                    background=C_CYAN, borderwidth=0, thickness=8)

    # ── Widget helpers ────────────────────────────────────────────────────────
    def _lbl(self, parent, text, fg=FG, size=11, bold=False):
        return tk.Label(parent, text=text, bg=BG, fg=fg,
                        font=("Courier New", size, "bold" if bold else "normal"))

    def _btn(self, parent, text, cmd, fg=C_CYAN, state="normal"):
        b = tk.Button(parent, text=text, command=cmd,
                      bg="#1a1a2a", fg=fg, activebackground="#2a2a3a",
                      activeforeground=fg, relief="flat",
                      highlightbackground=fg, highlightthickness=1,
                      font=("Courier New", 11, "bold"), padx=14, pady=6,
                      cursor="hand2", state=state)
        return b

    def _to_photo(self, frame, w=DISP_W, h=DISP_H):
        """Convert OpenCV BGR frame → Tkinter PhotoImage."""
        img = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        img = img.resize((w, h), Image.LANCZOS)
        return ImageTk.PhotoImage(img)

    def _show_photo(self, label: tk.Label, photo):
        label.config(image=photo)
        label.image = photo   # keep reference so GC doesn't collect it

    # ── Camera loop (daemon thread) ───────────────────────────────────────────
    def _cam_loop(self):
        cap = cv2.VideoCapture(0)
        if not cap.isOpened():
            return
        cap.set(cv2.CAP_PROP_FRAME_WIDTH,  CAM_W)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, CAM_H)
        self.cam_running = True
        while self.cam_running:
            ok, frame = cap.read()
            if not ok:
                time.sleep(0.01)
                continue
            rgb     = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            results = self.mp_pose.process(rgb)
            with self._lock:
                self.latest_frame = frame.copy()
                self.latest_lms   = results.pose_landmarks
        cap.release()

    # ── UI tick (~30 fps, always on main thread) ──────────────────────────────
    def _ui_tick(self):
        with self._lock:
            frame = self.latest_frame
            lms   = self.latest_lms

        if frame is not None:
            tab = self.notebook.index("current")
            if tab == 0:
                self._tick_recorder(frame, lms)
            elif tab == 2:
                if self.vg_playing:
                    self._tick_vgame(frame, lms)
                else:
                    self._tick_game(frame, lms)

        self.root.after(33, self._ui_tick)

    def _on_close(self):
        self.cam_running = False
        time.sleep(0.05)
        self.root.destroy()

    # ══════════════════════════════════════════════════════════════════════════
    # UI BUILDER
    # ══════════════════════════════════════════════════════════════════════════
    def _build_ui(self):
        self.notebook = ttk.Notebook(self.root)
        self.notebook.pack(fill="both", expand=True, padx=6, pady=6)

        self._tab_rec  = tk.Frame(self.notebook, bg=BG)
        self._tab_ext  = tk.Frame(self.notebook, bg=BG)
        self._tab_game = tk.Frame(self.notebook, bg=BG)

        self.notebook.add(self._tab_rec,  text="  ● Recorder  ")
        self.notebook.add(self._tab_ext,  text="  ⚡ Extractor ")
        self.notebook.add(self._tab_game, text="  🎮 Game      ")

        self._build_recorder_tab()
        self._build_extractor_tab()
        self._build_game_tab()

    # ══════════════════════════════════════════════════════════════════════════
    # TAB 1 — RECORDER
    # ══════════════════════════════════════════════════════════════════════════
    def _build_recorder_tab(self):
        f = self._tab_rec
        self._lbl(f, "POSE RECORDER", fg=C_CYAN, size=15, bold=True).pack(pady=(12, 2))
        self._lbl(f, "Record webcam video and save skeleton as JSON", fg="#555").pack()

        self.rec_canvas = tk.Label(f, bg="#000")
        self.rec_canvas.pack(pady=8)

        self.rec_status_var = tk.StringVar(value="Ready — press Start")
        tk.Label(f, textvariable=self.rec_status_var, bg=BG, fg=C_CYAN,
                 font=("Courier New", 12, "bold")).pack(pady=2)

        row = tk.Frame(f, bg=BG)
        row.pack(pady=6)
        self.rec_start_btn = self._btn(row, "⬤  START RECORDING", self._rec_start, C_CYAN)
        self.rec_start_btn.pack(side="left", padx=6)
        self.rec_stop_btn  = self._btn(row, "■  STOP & SAVE", self._rec_stop, C_PINK, state="disabled")
        self.rec_stop_btn.pack(side="left", padx=6)

        self._lbl(f, "─" * 60, fg="#222").pack(pady=4)
        self.rec_list = tk.Frame(f, bg=BG)
        self.rec_list.pack(fill="x", padx=20)

    def _tick_recorder(self, frame, lms):
        display = cv2.flip(frame.copy(), 1)
        draw_skeleton(display, lms, mirror=True)

        if self.rec_phase == "countdown":
            left = 3 - int(time.time() - self.rec_t0)
            if left > 0:
                cv2.putText(display, str(left), (260, 280),
                            cv2.FONT_HERSHEY_SIMPLEX, 7, (255, 220, 0), 10, cv2.LINE_AA)
            else:
                self._rec_begin()

        elif self.rec_phase == "recording":
            elapsed = int(time.time() - self.rec_t0)
            cv2.circle(display, (20, 20), 8, (0, 0, 255), -1)
            cv2.putText(display, f"REC  {elapsed}s", (36, 28),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 255), 2)
            if self.rec_writer:
                self.rec_writer.write(frame)
            if lms:
                self.rec_poses.append({
                    "frame": self.rec_nf,
                    "timestamp": int(time.time() * 1000),
                    "landmarks": [
                        {"x": round(lm.x, 4), "y": round(lm.y, 4),
                         "z": round(lm.z, 4), "v": round(lm.visibility, 3)}
                        for lm in lms.landmark
                    ]
                })
            self.rec_nf += 1

        self._show_photo(self.rec_canvas, self._to_photo(display))

    def _rec_start(self):
        if self.rec_phase != "idle":
            return
        self.rec_phase = "countdown"
        self.rec_t0    = time.time()
        self.rec_start_btn.config(state="disabled")
        self.rec_status_var.set("Get ready…")

    def _rec_begin(self):
        self.rec_phase  = "recording"
        self.rec_poses  = []
        self.rec_nf     = 0
        self.rec_t0     = time.time()
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        self.rec_video_path = f"recording_{ts}.mp4"
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        self.rec_writer = cv2.VideoWriter(self.rec_video_path, fourcc, 30, (CAM_W, CAM_H))
        self.rec_stop_btn.config(state="normal")
        self.rec_status_var.set("● RECORDING")

    def _rec_stop(self):
        if self.rec_phase != "recording":
            return
        self.rec_phase = "idle"
        if self.rec_writer:
            self.rec_writer.release()
            self.rec_writer = None
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        json_path = f"recording_{ts}_poses.json"
        with open(json_path, "w") as fp:
            json.dump({"frames": self.rec_poses, "total": len(self.rec_poses)}, fp, indent=2)
        self.rec_start_btn.config(state="normal")
        self.rec_stop_btn.config(state="disabled")
        self.rec_status_var.set(f"Saved  {len(self.rec_poses)} frames  →  {json_path}")
        # add entry to list
        row = tk.Frame(self.rec_list, bg="#1a1a2a")
        row.pack(fill="x", pady=2)
        tk.Label(row, text=f"  {os.path.basename(self.rec_video_path)}  ·  {len(self.rec_poses)} pose frames",
                 bg="#1a1a2a", fg=C_CYAN, font=("Courier New", 10)).pack(side="left", padx=4, pady=4)
        self._btn(row, "Open folder",
                  lambda: os.startfile(os.path.abspath(".")),
                  fg="#555").pack(side="right", padx=4)

    # ══════════════════════════════════════════════════════════════════════════
    # TAB 2 — EXTRACTOR
    # ══════════════════════════════════════════════════════════════════════════
    def _build_extractor_tab(self):
        f = self._tab_ext
        self._lbl(f, "VIDEO → POSE JSON", fg=C_CYAN, size=15, bold=True).pack(pady=(12, 2))
        self._lbl(f, "Upload any video · extract skeleton frame-by-frame · download JSON", fg="#555").pack()

        # file picker
        row = tk.Frame(f, bg=BG); row.pack(pady=10)
        self._btn(row, "Choose Video…", self._ext_pick).pack(side="left", padx=6)
        self.ext_file_lbl = tk.Label(row, text="No file selected", bg=BG, fg="#555",
                                     font=("Courier New", 10))
        self.ext_file_lbl.pack(side="left")

        # sample rate selector
        sr_row = tk.Frame(f, bg=BG); sr_row.pack(pady=4)
        self._lbl(sr_row, "Sample rate (fps):").pack(side="left", padx=(0, 8))
        self.ext_fps = tk.IntVar(value=3)
        for fps, note in [(1,"light"),(3,"balanced"),(5,"smooth"),(10,"detailed")]:
            tk.Radiobutton(sr_row, text=f"{fps} ({note})", variable=self.ext_fps, value=fps,
                           bg=BG, fg=FG, selectcolor="#1a1a2a", activebackground=BG,
                           font=("Courier New", 10)).pack(side="left", padx=4)

        self.ext_btn = self._btn(f, "⚡  EXTRACT POSES", self._ext_start, C_CYAN, state="disabled")
        self.ext_btn.pack(pady=6)

        self.ext_progress_var = tk.DoubleVar(value=0)
        ttk.Progressbar(f, variable=self.ext_progress_var, maximum=100, length=580)\
            .pack(pady=4)

        self.ext_preview = tk.Label(f, bg="#000")
        self.ext_preview.pack(pady=4)

        self.ext_status_var = tk.StringVar(value="")
        tk.Label(f, textvariable=self.ext_status_var, bg=BG, fg=C_GREEN,
                 font=("Courier New", 11)).pack()

        self._ext_video_path = None

    def _ext_pick(self):
        path = filedialog.askopenfilename(
            title="Select video file",
            filetypes=[("Video files", "*.mp4 *.avi *.mov *.webm *.mkv"), ("All", "*.*")])
        if not path:
            return
        self._ext_video_path = path
        self.ext_file_lbl.config(text=os.path.basename(path), fg=C_GREEN)
        self.ext_btn.config(state="normal")

    def _ext_start(self):
        if not self._ext_video_path:
            return
        self.ext_btn.config(state="disabled")
        self.ext_progress_var.set(0)
        threading.Thread(target=self._ext_run, daemon=True).start()

    def _ext_run(self):
        path = self._ext_video_path
        cap  = cv2.VideoCapture(path)
        src_fps     = cap.get(cv2.CAP_PROP_FPS) or 30
        total_f     = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        duration    = total_f / src_fps
        sample_fps  = self.ext_fps.get()
        step        = max(1, int(src_fps / sample_fps))
        indices     = list(range(0, total_f, step))

        pose_eng = mp.solutions.pose.Pose(
            model_complexity=1, smooth_landmarks=False,
            min_detection_confidence=0.5, min_tracking_confidence=0.5)

        frames_out, detected = [], 0

        for i, idx in enumerate(indices):
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, frame = cap.read()
            if not ok:
                continue
            rgb     = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            results = pose_eng.process(rgb)
            t       = round(idx / src_fps, 3)

            if results.pose_landmarks:
                detected += 1
                lms_data = [{"x": round(lm.x, 4), "y": round(lm.y, 4),
                             "z": round(lm.z, 4), "v": round(lm.visibility, 3)}
                            for lm in results.pose_landmarks.landmark]
                frames_out.append({"time": t, "frameIndex": i, "landmarks": lms_data})

                preview = frame.copy()
                draw_skeleton(preview, results.pose_landmarks, mirror=False)
                cv2.putText(preview, f"t = {t:.2f}s", (10, 26),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
                preview_arr = cv2.cvtColor(preview, cv2.COLOR_BGR2RGB)

                def _update_preview(arr=preview_arr):
                    img   = Image.fromarray(arr).resize((480, 360), Image.LANCZOS)
                    photo = ImageTk.PhotoImage(img)
                    self._show_photo(self.ext_preview, photo)
                self.root.after(0, _update_preview)

            pct = (i + 1) / len(indices) * 100
            self.root.after(0, self.ext_progress_var.set, pct)
            self.root.after(0, self.ext_status_var.set,
                            f"Frame {i+1}/{len(indices)}  ·  {detected} detected")

        cap.release()
        pose_eng.close()

        out = {
            "version": 1,
            "source": "pose-studio-extractor",
            "videoName": os.path.basename(path),
            "videoDuration": round(duration, 3),
            "totalFrames": len(frames_out),
            "detectedFrames": detected,
            "sampleRate": sample_fps,
            "extractedAt": datetime.now().isoformat(),
            "frames": frames_out,
        }
        out_path = os.path.splitext(path)[0] + "_poses.json"
        with open(out_path, "w") as fp:
            json.dump(out, fp, indent=2)

        self.root.after(0, self.ext_status_var.set,
                        f"Done!  {len(frames_out)} frames saved  →  {os.path.basename(out_path)}")
        self.root.after(0, self.ext_btn.config, {"state": "normal"})

    # ══════════════════════════════════════════════════════════════════════════
    # TAB 3 — GAME
    # ══════════════════════════════════════════════════════════════════════════
    def _build_game_tab(self):
        f = self._tab_game
        # Build all panels; only one is shown at a time
        self._gp_intro   = self._build_gp_intro(f)
        self._gp_play    = self._build_gp_play(f)
        self._gp_results = self._build_gp_results(f)
        self._gp_board   = self._build_gp_board(f)
        self._gp_video   = self._build_gp_video(f)
        self._show_gp("intro")

    def _show_gp(self, name):
        for p in [self._gp_intro, self._gp_play, self._gp_results,
                  self._gp_board, self._gp_video]:
            p.pack_forget()
        panel = {"intro": self._gp_intro, "countdown": self._gp_play,
                 "playing": self._gp_play, "between": self._gp_play,
                 "results": self._gp_results, "board": self._gp_board,
                 "video": self._gp_video}.get(name, self._gp_intro)
        panel.pack(fill="both", expand=True)

    # ── intro panel ───────────────────────────────────────────────────────────
    def _build_gp_intro(self, parent):
        f = tk.Frame(parent, bg=BG)
        self._lbl(f, "WARM-UP CHALLENGE", fg=C_PURP, size=11, bold=True).pack(pady=(24, 0))
        self._lbl(f, "MOVE & GROOVE", fg=C_GREEN, size=28, bold=True).pack()
        self._lbl(f, f"{len(MOVES)} moves · live skeleton scoring · leaderboard", fg="#666").pack(pady=4)

        self._lbl(f, "Your name (3 chars):", fg="#888").pack(pady=(20, 4))
        self.g_name_entry = tk.Entry(f, width=6, bg="#1a1a2a", fg="#fff",
                                     insertbackground="#fff",
                                     font=("Courier New", 20, "bold"), justify="center")
        self.g_name_entry.pack()

        self.g_cam_lbl = tk.Label(f, text="● Camera loading…", bg=BG, fg=C_YEL,
                                   font=("Courier New", 11))
        self.g_cam_lbl.pack(pady=12)

        btn_row = tk.Frame(f, bg=BG); btn_row.pack(pady=4)
        self.g_start_btn = self._btn(btn_row, "▶  START GAME", self._game_start, C_GREEN, state="disabled")
        self.g_start_btn.pack(side="left", padx=6)
        self._btn(btn_row, "🎬  VIDEO MATCH", lambda: self._show_gp("video"), C_PURP).pack(side="left", padx=6)

        # how-to-play
        hw = tk.Frame(f, bg="#0f0f1a", highlightbackground="#222", highlightthickness=1)
        hw.pack(padx=60, pady=16, fill="x")
        for num, tip in [("①","Allow camera access"),
                         ("②","Copy each move shown on screen"),
                         ("③","Green skeleton = correct pose"),
                         ("④","Beat your friends on the leaderboard")]:
            row = tk.Frame(hw, bg="#0f0f1a"); row.pack(fill="x", padx=12, pady=3)
            tk.Label(row, text=num, bg="#0f0f1a", fg=C_PURP,
                     font=("Courier New", 13, "bold")).pack(side="left", padx=(0,8))
            tk.Label(row, text=tip, bg="#0f0f1a", fg="#aaa",
                     font=("Courier New", 11)).pack(side="left")
        return f

    # ── play panel ────────────────────────────────────────────────────────────
    def _build_gp_play(self, parent):
        f = tk.Frame(parent, bg=BG)
        self.g_progress_var = tk.DoubleVar(value=0)
        ttk.Progressbar(f, variable=self.g_progress_var, maximum=100, length=600)\
            .pack(pady=(6, 2))
        self.g_move_lbl = tk.Label(f, text="", bg=BG, fg="#fff",
                                    font=("Courier New", 15, "bold"))
        self.g_move_lbl.pack()
        self.g_hint_lbl = tk.Label(f, text="", bg=BG, fg="#777",
                                    font=("Courier New", 11))
        self.g_hint_lbl.pack(pady=(0, 4))
        self.g_canvas = tk.Label(f, bg="#000")
        self.g_canvas.pack()
        info_row = tk.Frame(f, bg=BG); info_row.pack(pady=4)
        self.g_score_lbl = tk.Label(info_row, text="0", bg=BG, fg=C_GREEN,
                                     font=("Courier New", 34, "bold"))
        self.g_score_lbl.pack(side="left", padx=20)
        self.g_timer_lbl = tk.Label(info_row, text="", bg=BG, fg="#666",
                                     font=("Courier New", 22))
        self.g_timer_lbl.pack(side="left", padx=20)
        self.g_prev_lbl = tk.Label(f, text="", bg=BG, fg="#555",
                                    font=("Courier New", 10))
        self.g_prev_lbl.pack()
        return f

    # ── results panel ─────────────────────────────────────────────────────────
    def _build_gp_results(self, parent):
        f = tk.Frame(parent, bg=BG)
        self._lbl(f, "SESSION COMPLETE", fg=C_PURP, size=11, bold=True).pack(pady=(20, 4))
        self.g_total_lbl = tk.Label(f, text="0%", bg=BG, fg=C_GREEN,
                                     font=("Courier New", 60, "bold"))
        self.g_total_lbl.pack()
        self._lbl(f, "average accuracy", fg="#666").pack(pady=2)
        self.g_breakdown = tk.Frame(f, bg=BG)
        self.g_breakdown.pack(pady=10, fill="x", padx=60)
        row = tk.Frame(f, bg=BG); row.pack(pady=10)
        self._btn(row, "↺  Play Again",     self._game_start,      C_GREEN).pack(side="left", padx=6)
        self._btn(row, "🏆  Post to Board",  self._game_post_score, C_PURP).pack(side="left", padx=6)
        return f

    # ── leaderboard panel ─────────────────────────────────────────────────────
    def _build_gp_board(self, parent):
        f = tk.Frame(parent, bg=BG)
        self._lbl(f, "LEADERBOARD", fg=C_PURP, size=16, bold=True).pack(pady=(20, 12))
        self.g_board_frame = tk.Frame(f, bg=BG)
        self.g_board_frame.pack(fill="x", padx=60)
        row = tk.Frame(f, bg=BG); row.pack(pady=14)
        self._btn(row, "▶  Play Again", self._game_start,
                  C_GREEN).pack(side="left", padx=6)
        self._btn(row, "⌂  Menu",
                  lambda: self._show_gp("intro"), C_CYAN).pack(side="left", padx=6)
        return f

    # ── game logic ────────────────────────────────────────────────────────────
    def _game_start(self):
        self.g_scene    = "countdown"
        self.g_move_idx = 0
        self.g_scores   = []
        self.g_accum    = []
        self.g_live     = 0
        self.g_progress_var.set(0)
        self.g_move_lbl.config(text="GET READY!")
        self.g_hint_lbl.config(text="")
        self.g_timer_lbl.config(text="")
        self.g_prev_lbl.config(text="")
        self._show_gp("playing")
        threading.Thread(target=self._game_countdown_run, daemon=True).start()

    def _game_countdown_run(self):
        for c in [3, 2, 1]:
            self.root.after(0, self.g_move_lbl.config, {"text": str(c)})
            time.sleep(1)
        self.root.after(0, self._game_begin_move, 0)

    def _game_begin_move(self, idx):
        if idx >= len(MOVES):
            self._game_finish()
            return
        move = MOVES[idx]
        self.g_scene    = "playing"
        self.g_move_idx = idx
        self.g_accum    = []
        self.g_move_lbl.config(text=f"{move['name']}  ({idx+1}/{len(MOVES)})")
        self.g_hint_lbl.config(text=move["hint"])
        self.g_progress_var.set(idx / len(MOVES) * 100)
        self.g_timer_lbl.config(text=f"{move['dur']}.0s")

        elapsed = [0.0]

        def tick():
            if self.g_scene != "playing":
                return
            elapsed[0] += 0.1
            remaining   = max(0.0, move["dur"] - elapsed[0])
            self.g_timer_lbl.config(text=f"{remaining:.1f}s")

            if elapsed[0] >= move["dur"]:
                # lock in score for this move
                self.g_scene = "between"
                avg = round(sum(self.g_accum) / len(self.g_accum)) if self.g_accum else 0
                self.g_scores.append({"name": move["name"], "score": avg})
                prev = "  ".join(f"{m['name'][:6]} {m['score']}%" for m in self.g_scores[-3:])
                self.g_prev_lbl.config(text=prev)
                self.root.after(700, self._game_begin_move, idx + 1)
                return
            self.root.after(100, tick)

        tick()

    def _game_finish(self):
        self.g_scene  = "results"
        total         = round(sum(m["score"] for m in self.g_scores) / len(self.g_scores)) \
                        if self.g_scores else 0
        self.g_total  = total
        self.g_total_lbl.config(text=f"{total}%", fg=_shex(total))
        for w in self.g_breakdown.winfo_children():
            w.destroy()
        for m in self.g_scores:
            row = tk.Frame(self.g_breakdown, bg=BG); row.pack(fill="x", pady=2)
            tk.Label(row, text=m["name"], bg=BG, fg=FG,
                     font=("Courier New", 11)).pack(side="left")
            tk.Label(row, text=f"{m['score']}%", bg=BG, fg=_shex(m["score"]),
                     font=("Courier New", 11, "bold")).pack(side="right")
        self._show_gp("results")

    def _game_post_score(self):
        name = (self.g_name_entry.get().strip().upper() or "YOU")[:3]
        self.g_lboard.append({"n": name, "s": self.g_total})
        self.g_lboard.sort(key=lambda e: -e["s"])
        self.g_lboard = self.g_lboard[:8]
        for w in self.g_board_frame.winfo_children():
            w.destroy()
        medals = ["🥇", "🥈", "🥉"]
        for i, e in enumerate(self.g_lboard):
            row = tk.Frame(self.g_board_frame, bg="#111120"); row.pack(fill="x", pady=2)
            tk.Label(row, text=medals[i] if i < 3 else f"#{i+1}",
                     bg="#111120", fg=C_YEL,
                     font=("Courier New", 13)).pack(side="left", padx=8, pady=4)
            tk.Label(row, text=e["n"], bg="#111120", fg=FG,
                     font=("Courier New", 13, "bold")).pack(side="left", padx=8)
            tk.Label(row, text=f"{e['s']}%", bg="#111120", fg=_shex(e["s"]),
                     font=("Courier New", 13, "bold")).pack(side="right", padx=12)
        self._show_gp("board")

    # ── game frame update (called from _ui_tick on main thread) ───────────────
    def _tick_game(self, frame, lms):
        # update intro camera status
        if self.cam_running:
            self.g_cam_lbl.config(text="● Camera ready", fg=C_GREEN)
            self.g_start_btn.config(state="normal")

        if self.g_scene not in ("countdown", "playing", "between"):
            return

        display = cv2.flip(frame.copy(), 1)
        score   = 0

        if self.g_scene == "playing" and lms:
            move = MOVES[self.g_move_idx]
            try:
                score = min(100, int(move["check"](lms.landmark)))
            except Exception:
                score = 0
            self.g_live = score
            self.g_accum.append(score)
            draw_skeleton(display, lms, mirror=True, score=score)
            # score arc overlay
            cx, cy, r = display.shape[1] - 56, 56, 40
            cv2.ellipse(display, (cx, cy), (r, r), -90, 0, int(360*score/100),
                        _sbgr(score), 6)
            cv2.circle(display, (cx, cy), r, (50, 50, 50), 6)
            cv2.putText(display, str(score), (cx - 12, cy + 6),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.55, _sbgr(score), 2)
        else:
            draw_skeleton(display, lms, mirror=True)

        self.g_score_lbl.config(text=str(score), fg=_shex(score))
        self._show_photo(self.g_canvas, self._to_photo(display))


    # ══════════════════════════════════════════════════════════════════════════
    # VIDEO MATCH PANEL
    # ══════════════════════════════════════════════════════════════════════════
    def _build_gp_video(self, parent):
        f = tk.Frame(parent, bg=BG)
        self._lbl(f, "VIDEO MATCH", fg=C_PURP, size=15, bold=True).pack(pady=(12, 2))
        self._lbl(f, "Load a recorded video + poses.json · mirror the moves · scored live", fg="#555").pack()

        # video picker row
        vrow = tk.Frame(f, bg=BG); vrow.pack(pady=(10, 2))
        self._btn(vrow, "Choose Video…", self._vgame_pick_video).pack(side="left", padx=6)
        self.vg_file_lbl = tk.Label(vrow, text="No video selected", bg=BG, fg="#555",
                                     font=("Courier New", 10))
        self.vg_file_lbl.pack(side="left")

        # json picker row
        jrow = tk.Frame(f, bg=BG); jrow.pack(pady=(2, 8))
        self._btn(jrow, "Choose poses.json…", self._vgame_pick_json).pack(side="left", padx=6)
        self.vg_json_lbl = tk.Label(jrow, text="No JSON selected", bg=BG, fg="#555",
                                     font=("Courier New", 10))
        self.vg_json_lbl.pack(side="left")

        self.vg_status_var = tk.StringVar(value="Load a video and its poses.json to begin")
        tk.Label(f, textvariable=self.vg_status_var, bg=BG, fg="#777",
                 font=("Courier New", 10)).pack()

        btn_row = tk.Frame(f, bg=BG); btn_row.pack(pady=6)
        self.vg_start_btn = self._btn(btn_row, "▶  START MATCH", self._vgame_start,
                                       C_GREEN, state="disabled")
        self.vg_start_btn.pack(side="left", padx=6)
        self._btn(btn_row, "⌂  Back", lambda: self._show_gp("intro"), C_CYAN).pack(side="left", padx=6)

        self.vg_canvas = tk.Label(f, bg="#000")
        self.vg_canvas.pack(pady=4)

        info = tk.Frame(f, bg=BG); info.pack()
        self.vg_score_lbl = tk.Label(info, text="--", bg=BG, fg=C_GREEN,
                                      font=("Courier New", 28, "bold"))
        self.vg_score_lbl.pack(side="left", padx=16)
        self.vg_avg_lbl = tk.Label(info, text="Avg --", bg=BG, fg=C_YEL,
                                    font=("Courier New", 16, "bold"))
        self.vg_avg_lbl.pack(side="left", padx=16)
        self.vg_timer_lbl = tk.Label(info, text="", bg=BG, fg="#666",
                                      font=("Courier New", 18))
        self.vg_timer_lbl.pack(side="left", padx=16)

        self._btn(f, "■  Stop", self._vgame_stop, C_PINK).pack(pady=2)
        return f

    def _vgame_pick_video(self):
        path = filedialog.askopenfilename(
            title="Select reference video",
            filetypes=[("Video files", "*.mp4 *.avi *.mov *.webm *.mkv"), ("All", "*.*")])
        if not path:
            return
        self.vg_video_path = path
        self.vg_file_lbl.config(text=os.path.basename(path), fg=C_GREEN)
        self._vgame_check_ready()

    def _vgame_pick_json(self):
        path = filedialog.askopenfilename(
            title="Select poses.json",
            filetypes=[("JSON files", "*.json"), ("All", "*.*")])
        if not path:
            return
        try:
            with open(path, "r") as fp:
                data = json.load(fp)
            frames_dict = {}
            for frm in data.get("frames", []):
                idx = frm.get("frame", frm.get("frameIndex", 0))
                frames_dict[idx] = _Landmarks(frm["landmarks"])
            self.vg_json_frames = frames_dict
            self.vg_json_path   = path
            self.vg_json_lbl.config(text=f"{os.path.basename(path)}  ({len(frames_dict)} frames)", fg=C_GREEN)
            self._vgame_check_ready()
        except Exception as e:
            self.vg_status_var.set(f"Error loading JSON: {e}")

    def _vgame_check_ready(self):
        if self.vg_video_path and self.vg_json_frames:
            self.vg_start_btn.config(state="normal")
            self.vg_status_var.set("Ready! Press Start Match")
        else:
            self.vg_start_btn.config(state="disabled")

    def _vgame_start(self):
        if self.vg_ref_cap:
            self.vg_ref_cap.release()
        cap = cv2.VideoCapture(self.vg_video_path)
        self.vg_ref_fps   = cap.get(cv2.CAP_PROP_FPS) or 30
        self.vg_ref_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        self.vg_ref_cap   = cap
        self.vg_playing    = True
        self.vg_start_time = time.time()
        self.vg_total_score = []
        self.vg_score_lbl.config(text="0", fg=C_GREEN)
        self.vg_timer_lbl.config(text="")
        self.vg_start_btn.config(state="disabled")

    def _vgame_stop(self):
        self.vg_playing = False
        if self.vg_ref_cap:
            self.vg_ref_cap.release()
            self.vg_ref_cap = None
        self.vg_start_btn.config(state="normal" if self.vg_json_frames else "disabled")

    def _tick_vgame(self, frame, lms):
        if not self.vg_playing or not self.vg_ref_cap:
            return

        elapsed = time.time() - self.vg_start_time
        ref_idx = int(elapsed * self.vg_ref_fps)

        if ref_idx >= self.vg_ref_total:
            self.vg_playing = False
            self.vg_ref_cap.release(); self.vg_ref_cap = None
            avg = round(sum(self.vg_total_score)/len(self.vg_total_score)) \
                  if self.vg_total_score else 0
            self.vg_score_lbl.config(text=f"{avg}%", fg=_shex(avg))
            self.vg_avg_lbl.config(text=f"Avg {avg}%", fg=_shex(avg))
            self.vg_status_var.set(f"Match complete!  Your score: {avg}%")
            self.vg_start_btn.config(state="normal")
            return

        self.vg_ref_cap.set(cv2.CAP_PROP_POS_FRAMES, ref_idx)
        ok, ref_frame = self.vg_ref_cap.read()
        if not ok:
            return

        ref_lms = self.vg_json_frames.get(ref_idx)
        score   = pose_similarity(ref_lms, lms)
        if ref_lms is not None:
            self.vg_total_score.append(score)

        # reference side: just the video, skeleton from JSON
        ref_disp = ref_frame.copy()
        draw_skeleton(ref_disp, ref_lms, color=(180, 100, 255), mirror=False)

        # user side: mirrored webcam
        usr_disp = cv2.flip(frame.copy(), 1)
        draw_skeleton(usr_disp, lms, mirror=True, score=score if ref_lms else None)

        # combine side by side
        h = 220
        rw = int(ref_frame.shape[1] * h / ref_frame.shape[0])
        ref_small = cv2.resize(ref_disp, (rw, h))
        usr_small = cv2.resize(usr_disp, (280, h))

        if rw < 280:
            pad = np.zeros((h, 280-rw, 3), dtype=np.uint8)
            ref_small = np.hstack([ref_small, pad])
        else:
            ref_small = ref_small[:, :280]

        divider = np.full((h, 3, 3), [0, 245, 212], dtype=np.uint8)
        combined = np.hstack([ref_small, divider, usr_small])

        cv2.putText(combined, "REFERENCE", (6, 18),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (180, 130, 255), 1)
        cv2.putText(combined, f"YOU  {score}%", (286, 18),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, _sbgr(score), 1)

        # score timeline strip at bottom
        bar_w, strip_h = combined.shape[1], 14
        strip = np.full((strip_h, bar_w, 3), 30, dtype=np.uint8)
        for i, s in enumerate(self.vg_total_score):
            x = int(i / self.vg_ref_total * bar_w)
            if x < bar_w:
                strip[:, x] = _sbgr(s)
        cursor_x = min(int(ref_idx / self.vg_ref_total * bar_w), bar_w - 2)
        strip[:, cursor_x:cursor_x+2] = (255, 255, 255)
        combined = np.vstack([combined, strip])

        remaining = max(0.0, self.vg_ref_total/self.vg_ref_fps - elapsed)
        self.vg_timer_lbl.config(text=f"{remaining:.1f}s")
        self.vg_score_lbl.config(text=str(score), fg=_shex(score))
        if self.vg_total_score:
            avg = round(sum(self.vg_total_score) / len(self.vg_total_score))
            self.vg_avg_lbl.config(text=f"Avg {avg}%", fg=_shex(avg))

        img   = Image.fromarray(cv2.cvtColor(combined, cv2.COLOR_BGR2RGB))
        photo = ImageTk.PhotoImage(img)
        self._show_photo(self.vg_canvas, photo)


# ══ Entry point ═══════════════════════════════════════════════════════════════
if __name__ == "__main__":
    root = tk.Tk()
    app  = PoseStudio(root)
    root.mainloop()
