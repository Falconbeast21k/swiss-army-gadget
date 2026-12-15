# Swiss-Army Gadget (PRO) — v1

> **Interactive Live 3D Simulator, Blast-View Animation, Circuit & Flowchart:** [https://falconbeast21k.github.io/swiss-army-gadget/](https://falconbeast21k.github.io/swiss-army-gadget/) *(Click the animation below to launch the interactive WebGL 3D model)*

[![Swiss-Army Gadget 3D Blast-View Animation](docs/hardware-blast-demo.gif)](https://falconbeast21k.github.io/swiss-army-gadget/)

---

## Introduction

**Swiss-Army Gadget (PRO) — v1** is a compact, pocket-sized **ESP32 multi-tool handheld device** designed to pack everyday maker, productivity, and motion-sensing utilities into a single open-hardware build.

Instead of carrying separate single-purpose tools—or relying on a smartphone for quick bench checks—the gadget pairs an **ESP32 microcontroller** with an **ADXL345 3-axis accelerometer**, a crisp **128×64 monochrome SSD1306 OLED screen**, a **5-button D-pad navigation cluster**, and an **8-channel hardware DIP switch bank**. Everything runs in a single non-blocking firmware loop (`120 ms` UI/sensor tick, `40 ms` button debounce) with persistent **NVS flash storage** (`Preferences`) so step progress survives power cycles.

---

## Real-World Use Cases

| Use Case | Primary Mode(s) | How It Helps |
| :--- | :--- | :--- |
| **1. Portable Spirit Level & Alignment Tool** | `MODE_TILT` (`TILT / LEVEL`) | Place the flat enclosure on a 3D-printer bed, CNC gantry, camera rig, or shelf to read real-time pitch/roll degrees and level with the live bubble reticle. |
| **2. Daily Pedometer & Motion Counter** | `MODE_STEPS` (`STEPS`) | Tracks walking cadence using RMS acceleration magnitude (`±16g` range, `1.8 m/s²` delta threshold) and auto-saves step totals to flash memory (`Preferences`). |
| **3. Deep-Work Desk Focus Timer** | `MODE_POMODORO` (`POMODORO`) | Distraction-free 25-minute countdown clock for coding, soldering, or study sessions—toggled with one click on `SELECT`. |
| **4. Hardware Profile & Feature Toggling** | `MODE_SETTINGS` (`SETTINGS (DIP)`) | Physical 8-bit configuration bank (`0x00`–`0xFF`) for toggling firmware flags, sensitivity profiles, or lab bench test modes without reflashing code. |
| **5. Lab Bench Uptime & Session Clock** | `MODE_HOME` (`HOME - CLOCK`) | Displays `HH:MM:SS` runtime clock on boot to track test-bench run duration or power-on time. |

---

## How the Physical Hardware Looks

The hardware stacks cleanly onto a compact handheld carrier PCB housed inside a two-part **3D protective enclosure** (`~160 × 114 mm` prototype footprint):
- **Top Faceplate:** Windowed bezel framing the `0.96"` OLED screen, tactile D-pad (`UP`, `DOWN`, `LEFT`, `RIGHT`, center `SELECT`), and recessed access slot for the 8-channel red DIP switch bank.
- **Internal Stack:** ESP32 DevKit (`ESP-WROOM-32`) mounted beside the I²C bus (`GPIO21`/`GPIO22`), feeding both the SSD1306 (`0x3C`) and ADXL345 (`0x53`, strapped `CS → 3.3V`, `SDO → GND`).
- **Interactive 3D Blast View:** Open the **[Live 3D Viewer](https://falconbeast21k.github.io/swiss-army-gadget/viewer/)** and press **Play Blast View** to watch the enclosure, OLED, ADXL345, buttons, DIP bank, ESP32, and color-coded wiring harness explode apart with interactive controls.

---

## Features & Operating Modes

| Mode | Enum | OLED Title | Functionality |
| :--- | :--- | :--- | :--- |
| **0. Home / Clock** | `MODE_HOME` | `HOME - CLOCK` | Displays `HH:MM:SS` uptime counter derived from `millis()`. |
| **1. Step Counter** | `MODE_STEPS` | `STEPS` | Real-time pedometer using RMS acceleration magnitude ($\|\text{mag} - 9.81\| > 1.8\text{ m/s}^2$, `300 ms` debounce, hysteresis reset at `0.55 × threshold`). Saves to NVS (`"sawg"` / `"steps"`) every 20 steps; `UP`/`DOWN` manually adjust count. |
| **2. Tilt / Spirit Level** | `MODE_TILT` | `TILT / LEVEL` | Computes pitch & roll angles (in degrees via `atan2`) and renders a live bubble inside a circular reticle (`±30°` full scale). |
| **3. Pomodoro Timer** | `MODE_POMODORO` | `POMODORO` | 25-minute (`25:00`) focus countdown timer toggled via `SELECT`. |
| **4. DIP Settings** | `MODE_SETTINGS` | `SETTINGS (DIP)` | Reads all 8 DIP switches (`INPUT_PULLUP`, active LOW when ON) into an 8-bit hex mask (`0x00`–`0xFF`) and displays individual switch states `1:x ... 8:x`. |

---

## Hardware Bill of Materials (BOM)

| Qty | Component | Notes / Configuration |
| :-: | :--- | :--- |
| 1 | **ESP32 DevKit** (30/38-pin) | 3.3V logic, hardware I²C on `GPIO21`/`GPIO22`, NVS flash (`Preferences`) |
| 1 | **SSD1306 0.96" OLED** (128×64) | I²C interface, address `0x3C`, `VCC → 3.3V` |
| 1 | **ADXL345 Accelerometer** | I²C mode (`CS → 3.3V`, `SDO/AD0 → GND` → address `0x53`), `±16g` range |
| 5 | **Tactile Pushbuttons** | Active LOW (`INPUT_PULLUP`), wired between GPIO and `GND` |
| 1 | **8-Channel DIP Switch** | Active LOW when ON (`INPUT_PULLUP`), common rail wired to `GND` |

---

## Pinout Summary

### I²C Bus (`100 kHz`)
| Signal | ESP32 GPIO | Connected Devices |
| :--- | :---: | :--- |
| `I2C_SDA` | `GPIO21` | SSD1306 `SDA`, ADXL345 `SDA` |
| `I2C_SCL` | `GPIO22` | SSD1306 `SCL`, ADXL345 `SCL` |
| ADXL345 `CS` | `3.3V` | Tied HIGH to enable I²C mode |
| ADXL345 `SDO/AD0` | `GND` | Tied LOW to select address `0x53` |

### 5 Tactile Pushbuttons (`INPUT_PULLUP`, Active LOW)
| Macro | Function | ESP32 GPIO |
| :--- | :--- | :---: |
| `BTN_UP` | Increment steps in `MODE_STEPS` | `GPIO32` |
| `BTN_DOWN` | Decrement steps in `MODE_STEPS` | `GPIO33` |
| `BTN_LEFT` | Reserved for future use | `GPIO27` |
| `BTN_RIGHT` | Reserved for future use | `GPIO14` |
| `BTN_SEL` | Cycle mode / toggle Pomodoro | `GPIO13` |

### 8-Channel DIP Switch (`dipPins[8]`, `INPUT_PULLUP`, Active LOW = `1`)
| DIP Bit | Switch # | ESP32 GPIO |
| :---: | :---: | :---: |
| Bit 0 | `DIP 1` | `GPIO4` |
| Bit 1 | `DIP 2` | `GPIO16` |
| Bit 2 | `DIP 3` | `GPIO17` |
| Bit 3 | `DIP 4` | `GPIO18` |
| Bit 4 | `DIP 5` | `GPIO19` |
| Bit 5 | `DIP 6` | `GPIO23` |
| Bit 6 | `DIP 7` | `GPIO5` |
| Bit 7 | `DIP 8` | `GPIO25` |

---

## System Flowchart (Overview)

```mermaid
flowchart TD
    A(["Power On / Reset"]) --> B["Serial 115200 & GPIO INPUT_PULLUP<br/>5 Buttons + 8 DIP Switches"]
    B --> C["Wire.begin(SDA=21, SCL=22, 100kHz)"]
    C --> D["Init SSD1306 (0x3C) & ADXL345 (±16g)"]
    D --> E["Load stepCount from NVS ('sawg')"]
    E --> F["Splash Screen (800 ms)"]
    F --> G{"Main loop()"}
    G --> H["updateButtons() (40 ms debounce)"]
    H --> I{"SELECT pressed?"}
    I -- "Yes (in POMODORO)" --> J["Toggle pomRunning / set pomStart"]
    I -- "Yes (other modes)" --> K["currentMode = (currentMode + 1) % 5"]
    I -- No --> L{"UP / DOWN in STEPS?"}
    L -- Yes --> M["stepCount ± 1 & save to NVS"]
    L -- No --> N{"now - lastMillis >= 120 ms?"}
    J --> N
    K --> N
    M --> N
    N -- No --> G
    N -- Yes --> O["detectSteps(): RMS accel vs 9.81 ± 1.8 m/s²"]
    O --> P{"Render currentMode"}
    P --> P0["0: HOME - CLOCK"]
    P --> P1["1: STEPS"]
    P --> P2["2: TILT / LEVEL"]
    P --> P3["3: POMODORO"]
    P --> P4["4: SETTINGS (DIP)"]
    P0 & P1 & P2 & P3 & P4 --> G
```

Full detailed diagrams:
- [docs/FLOWCHART.md](docs/FLOWCHART.md) & [docs/flowchart.svg](docs/flowchart.svg)
- [docs/CIRCUIT.md](docs/CIRCUIT.md) & [docs/circuit-diagram.svg](docs/circuit-diagram.svg)

### Circuit Diagram
![Swiss-Army Gadget Circuit Diagram](docs/circuit-diagram.svg)

### Firmware Execution Flowchart
![Swiss-Army Gadget Firmware Flowchart](docs/flowchart.svg)

---

## Interactive 3D Hardware Model & Simulator

Open [`viewer/index.html`](viewer/index.html) in any browser (or serve locally with `python -m http.server 8080` from the repo root) to explore:
- **3D Interactive Model (WebGL / Three.js):** Orbit, zoom, toggle exploded view, inspect every wire and pin, click any of the **5 3D pushbuttons** or **8 3D DIP switches**, tilt the assembly with Pitch/Roll sliders, or trigger simulated steps while watching the **live 128×64 OLED screen** on the 3D model update in real time.
- **Interactive Circuit Diagram:** Hover or click pins/nets to inspect electrical paths, pull-up states, and I²C addresses.
- **Interactive Flowchart:** Step through the firmware execution pipeline synced to the live simulator state.

---

## Building & Flashing

### Option 1: Arduino IDE
1. Open [`firmware/swiss_army_gadget/swiss_army_gadget.ino`](firmware/swiss_army_gadget/swiss_army_gadget.ino).
2. Select your **ESP32 Dev Module** board.
3. Install these libraries via **Library Manager**:
   - `Adafruit GFX Library`
   - `Adafruit SSD1306`
   - `Adafruit Unified Sensor`
   - `Adafruit ADXL345`
4. Compile and upload (`115200` baud serial monitor).

### Option 2: PlatformIO
```bash
pio run -e esp32dev -t upload
pio device monitor -b 115200
```

---

## Engineering Notes & Known Firmware Quirks

1. **Boot Strapping Pins:** `GPIO5` (`DIP 7`) is an ESP32 strapping pin (controls SDIO slave timing), and `GPIO13`/`GPIO14` (`BTN_SEL`/`BTN_RIGHT`) are JTAG pins on some dev boards. Avoid holding `BTN_SEL` or leaving `DIP 7` ON during reset if your board fails to boot cleanly.
2. **Pomodoro Navigation:** In `loop()`, pressing `SELECT` while in `MODE_POMODORO` toggles `pomRunning` instead of cycling to `MODE_SETTINGS`, so `MODE_SETTINGS` cannot be exited into/from `MODE_POMODORO` via `SELECT` without adding `LEFT`/`RIGHT` navigation or long-press handling.
3. **Pomodoro Expiry Underflow:** When `elapsed >= pomDuration`, `pomRunning` becomes `false`, and `rem = (pomDuration - elapsed) / 1000` is still computed once in that frame using unsigned subtraction.
4. **Tilt Bubble Overlap:** In `showTilt()`, `cy = 48` with `radius = 18` spans `y = 30..66`, slightly clipping the bottom 2 pixels of the 64px screen and overlapping the `Roll` text at `y = 32`.
5. **Button Hold Auto-Repeat:** Because `updateButtons()` clears `lastDebounceTime = 0` on stable reads after `DEBOUNCE_MS`, holding a button causes `consumedButtonEvent()` to re-trigger periodically while held.
6. **Calibration:** Tune `STEP_THRESHOLD` (`1.8` m/s²) and `STEP_DEBOUNCE_MS` (`300` ms) based on mounting orientation and walking cadence.

---

## Repository Structure

```text
swiss-army-gadget/
├── firmware/
│   └── swiss_army_gadget/
│       └── swiss_army_gadget.ino   # Main ESP32 Arduino sketch (v1)
├── docs/
│   ├── CIRCUIT.md                  # Detailed wiring tables & electrical notes
│   ├── FLOWCHART.md                # Detailed Mermaid firmware flowcharts
│   ├── circuit-diagram.svg         # Standalone vector circuit schematic
│   └── flowchart.svg               # Standalone vector firmware flowchart
├── viewer/
│   ├── index.html                  # Interactive 3D model, circuit & flowchart app
│   ├── app.js                      # 3D scene, raycasting, live OLED simulator
│   ├── styles.css                  # Viewer UI styling
│   └── vendor/                     # Local Three.js + OrbitControls (offline-ready)
├── platformio.ini                  # PlatformIO build configuration
├── .gitignore
└── README.md
```
