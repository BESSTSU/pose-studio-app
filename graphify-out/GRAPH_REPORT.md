# Graph Report - .  (2026-06-04)

## Corpus Check
- Corpus is ~15,502 words - fits in a single context window. You may not need a graph.

## Summary
- 179 nodes · 235 edges · 19 communities (17 shown, 2 thin omitted)
- Extraction: 90% EXTRACTED · 10% INFERRED · 0% AMBIGUOUS · INFERRED: 23 edges (avg confidence: 0.88)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Pose Studio UI Core|Pose Studio UI Core]]
- [[_COMMUNITY_Tech Stack & Dependencies|Tech Stack & Dependencies]]
- [[_COMMUNITY_Graphify Detection Data|Graphify Detection Data]]
- [[_COMMUNITY_Pose Studio Logic|Pose Studio Logic]]
- [[_COMMUNITY_React Package Config|React Package Config]]
- [[_COMMUNITY_Warmup Game Engine|Warmup Game Engine]]
- [[_COMMUNITY_Dev Toolchain|Dev Toolchain]]
- [[_COMMUNITY_App Entry & Game|App Entry & Game]]
- [[_COMMUNITY_Social & UI Icons|Social & UI Icons]]
- [[_COMMUNITY_Favicon Brand Design|Favicon Brand Design]]
- [[_COMMUNITY_Pose Recorder (Web)|Pose Recorder (Web)]]
- [[_COMMUNITY_Pose Recorder Legacy|Pose Recorder Legacy]]
- [[_COMMUNITY_Video Pose Extractor|Video Pose Extractor]]
- [[_COMMUNITY_Hero Visual Assets|Hero Visual Assets]]
- [[_COMMUNITY_Claude Settings|Claude Settings]]
- [[_COMMUNITY_React Brand Assets|React Brand Assets]]
- [[_COMMUNITY_Vite Build Tool|Vite Build Tool]]

## God Nodes (most connected - your core abstractions)
1. `PoseStudio` - 32 edges
2. `Label` - 10 edges
3. `files` - 6 edges
4. `draw_skeleton()` - 6 edges
5. `Favicon SVG` - 6 edges
6. `Icons SVG Sprite Sheet` - 6 edges
7. `scripts` - 5 edges
8. `_shex()` - 5 edges
9. `React + Vite (JSX)` - 5 edges
10. `React + Vite Template` - 5 edges

## Surprising Connections (you probably didn't know these)
- `React + Vite (JSX)` --semantically_similar_to--> `React + Vite Template`  [INFERRED] [semantically similar]
  CLAUDE.md → README.md
- `index.html (Entry HTML)` --conceptually_related_to--> `React + Vite (JSX)`  [INFERRED]
  index.html → CLAUDE.md
- `src/main.jsx` --conceptually_related_to--> `React + Vite (JSX)`  [INFERRED]
  index.html → CLAUDE.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Web Tool Stack (React + Vite + MediaPipe JS)** — claude_stack_react_vite, claude_mediapipe_js, readme_react_vite_template, index_html, index_main_jsx [INFERRED 0.85]
- **Desktop Tool Stack (Python + MediaPipe + GUI)** — claude_pose_studio, claude_mediapipe_python, claude_python_gui, claude_tkinter, claude_opencv, claude_pillow [EXTRACTED 1.00]

## Communities (19 total, 2 thin omitted)

### Community 0 - "Pose Studio UI Core"
Cohesion: 0.16
Nodes (3): Label, PoseStudio, Tk

### Community 1 - "Tech Stack & Dependencies"
Cohesion: 0.10
Nodes (22): MediaPipe JS (CDN), MediaPipe Python Package, OpenCV, Pillow, Pose Detection, pose_studio.py, my-project, Python GUI (+14 more)

### Community 2 - "Graphify Detection Data"
Cohesion: 0.14
Nodes (13): files, code, document, image, paper, video, graphifyignore_patterns, needs_graph (+5 more)

### Community 3 - "Pose Studio Logic"
Cohesion: 0.20
Nodes (7): draw_skeleton(), Convert OpenCV BGR frame → Tkinter PhotoImage., Score (0-100) → BGR colour tuple., Score (0-100) → hex colour string., Draw pose skeleton on an OpenCV BGR frame (in-place)., _sbgr(), _shex()

### Community 4 - "React Package Config"
Cohesion: 0.15
Nodes (12): dependencies, react, react-dom, name, private, scripts, build, dev (+4 more)

### Community 5 - "Warmup Game Engine"
Cohesion: 0.20
Nodes (7): angleBetween(), CONNECTIONS, extractAngles(), ghostBtn, InteractiveWarmup(), KEY_JOINTS, scoreColor()

### Community 6 - "Dev Toolchain"
Cohesion: 0.20
Nodes (10): devDependencies, eslint, @eslint/js, eslint-plugin-react-hooks, eslint-plugin-react-refresh, globals, @types/react, @types/react-dom (+2 more)

### Community 7 - "App Entry & Game"
Cohesion: 0.24
Nodes (6): btnStyle(), CONNECTIONS, MOVES, scoreColor(), SEED_BOARD, WarmUpGame()

### Community 8 - "Social & UI Icons"
Cohesion: 0.42
Nodes (9): Bluesky Social Icon, Discord Icon, Documentation Icon, GitHub Icon, Social/User Profile Icon, Social Media Icons Group, Icons SVG Sprite Sheet, UI/Navigation Icons Group (+1 more)

### Community 9 - "Favicon Brand Design"
Cohesion: 0.39
Nodes (8): Alpha Mask Layer, Application Brand Identity, Cyan Blue Accent (#47bfff), Gaussian Blur Glow Filters, Light Purple Glow Effect (#ede6ff), Lightning Bolt Shape, Purple Color Scheme (#863bff / #7e14ff), Favicon SVG

### Community 10 - "Pose Recorder (Web)"
Cohesion: 0.25
Nodes (3): JOINT_NAMES, PHASES, POSE_CONNECTIONS

### Community 11 - "Pose Recorder Legacy"
Cohesion: 0.25
Nodes (3): JOINT_NAMES, PHASES, POSE_CONNECTIONS

### Community 12 - "Video Pose Extractor"
Cohesion: 0.33
Nodes (3): CONNECTIONS, scoreColor(), VideoPoseExtractor()

### Community 13 - "Hero Visual Assets"
Cohesion: 0.53
Nodes (6): Bottom Layer (Purple/Violet Gradient), Branding / Hero Visual Asset, Hero Image, Isometric Design Style, Layered Platform Illustration, Top Layer (Transparent/White)

### Community 15 - "React Brand Assets"
Cohesion: 0.67
Nodes (3): Iconify Logos Collection, React Brand Identity, React Logo SVG

## Knowledge Gaps
- **56 isolated node(s):** `allow`, `code`, `document`, `paper`, `image` (+51 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `PoseStudio` connect `Pose Studio UI Core` to `Pose Studio Logic`?**
  _High betweenness centrality (0.039) - this node is a cross-community bridge._
- **Why does `devDependencies` connect `Dev Toolchain` to `React Package Config`?**
  _High betweenness centrality (0.010) - this node is a cross-community bridge._
- **What connects `allow`, `code`, `document` to the rest of the system?**
  _64 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Tech Stack & Dependencies` be split into smaller, more focused modules?**
  _Cohesion score 0.1038961038961039 - nodes in this community are weakly interconnected._
- **Should `Graphify Detection Data` be split into smaller, more focused modules?**
  _Cohesion score 0.14285714285714285 - nodes in this community are weakly interconnected._