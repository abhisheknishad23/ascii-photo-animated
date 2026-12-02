# Animated ASCII Portrait

Turn any photo into a living, breathing portrait made of ASCII characters on an HTML5 `<canvas>`.  
Everything runs **100% locally in your browser** using plain JavaScript—no external libraries, no build step, and no image uploads.

---

## ✨ Features

- **Perceptual Luminance & Smooth Tonal Mapping:** Converts image brightness using perceptual RGB weights (`0.299R + 0.587G + 0.114B`), controlled local contrast, and a balanced character density ramp (` .:-=+*#%@`) for sharp facial detail.
- **Cinematic Reveal & Motion:**
  - Smooth camera pull-back reveal with character scramble-to-settle animation.
  - Natural breathing motion across the chest/shoulders and wind-driven hair & flyaway strands.
  - Automatic blinking eyes that track your mouse cursor.
- **Interactive Canvas Effects:**
  - Soft cursor spotlight and water-like hover ripples.
  - Click-triggered expanding light ripples across characters.
  - Drifting ASCII fog backdrop with a diagonal light beam, floating dust particles, bloom glow, vignette, and film grain.
- **Themes & Color Grades:**
  - Switch between **Dark** and **Paper** themes (`T` or floating control bar).
  - Cycle through **Natural**, **Amber**, and **Mono** color grades (`M` or floating control bar).
- **Interactive Calibration & Export:**
  - 3-click eye & chin calibration (`C`) to align blinking and gaze tracking to any photo.
  - Debug wireframe overlay (`D`) and one-key PNG snapshot download (`S`).

---

## 📁 Project Structure

```text
animated-ASCII-portrait/
├── index.html          # Main HTML entry point, welcome overlay, and floating controls
├── style.css           # Layout, themes (dark/paper), toast notifications, and control bar styles
├── animated-ascii.js   # Core ASCII conversion, canvas rendering, and animation engine
├── my-portrait.js      # Optional user settings (eye/face coordinates) and embedded photo data
└── README.md           # Project documentation