# Pose Studio

An all-in-one pose tracking desktop app built with Python, MediaPipe, and Tkinter.

![Python](https://img.shields.io/badge/Python-3.8+-blue) ![MediaPipe](https://img.shields.io/badge/MediaPipe-0.10.14-green) ![License](https://img.shields.io/badge/License-MIT-yellow)

## Features

### Recorder
- Live webcam feed with real-time skeleton overlay
- 3-second countdown before recording starts
- Saves `.mp4` video + `poses.json` (33 landmarks per frame)

### Extractor
- Upload any video file
- Extract pose landmarks frame-by-frame in the background
- Adjustable sample rate (1 / 3 / 5 / 10 fps)
- Saves `poses.json` with timestamps

### Game — Warm-Up Challenge
- 8 warm-up moves with live scoring
- Color-coded skeleton (green = correct pose)
- Leaderboard with your best scores

### Video Match
- Load a reference video + its `poses.json`
- Side-by-side view: reference video vs your live webcam
- Per-frame score compared against recorded poses
- Live running average + score timeline bar synced to video

## Installation

```bash
pip install mediapipe==0.10.14 opencv-python pillow numpy
```

## Run

```bash
python pose_studio.py
```

## How to Use Video Match

1. Record a move in the **Recorder** tab → saves `recording_*.mp4` + `recording_*_poses.json`
2. Go to **Game → Video Match**
3. Load the `.mp4` and its `_poses.json`
4. Press **Start Match** — mirror the moves and get scored live!

## Project Structure

```
pose_studio.py        # Main desktop app (all-in-one)
src/
  pose-recorder.jsx           # Web recorder (React)
  video-pose-extractor.jsx    # Web extractor (React)
  assets/
    interactive-warmup-game.jsx  # Web warm-up game (React)
graphify-out/
  graph.html          # Knowledge graph visualization
  graph.json          # GraphRAG-ready JSON
```

## Tech Stack

- **Python** — Tkinter (GUI), OpenCV (video), Pillow (image display)
- **MediaPipe** — 33-point pose landmark detection
- **NumPy** — frame compositing
- **React + Vite** — original web versions of the tools

## Requirements

- Python 3.8+
- Webcam
- `mediapipe==0.10.14` (newer versions removed the legacy `solutions` API)
