# Firmware Flowcharts — Swiss-Army Gadget (PRO) v1

## 1. Complete Boot & Main Loop Flowchart

```mermaid
flowchart TD
    Start(["Power On / ESP32 Reset"]) --> Serial["Serial.begin(115200)<br/>delay(200)"]
    Serial --> Pins["Configure INPUT_PULLUP:<br/>Buttons: 32, 33, 27, 14, 13<br/>DIP[0..7]: 4, 16, 17, 18, 19, 23, 5, 25"]
    Pins --> I2C["Wire.begin(SDA=21, SCL=22, 100000 Hz)"]
    I2C --> OLED["display.begin(SSD1306_SWITCHCAPVCC, 0x3C)"]
    OLED --> Accel["accel.begin() & setRange(ADXL345_RANGE_16_G)"]
    Accel --> Prefs["prefs.begin('sawg', false)<br/>stepCount = prefs.getLong('steps', 0)"]
    Prefs --> Splash["Render Splash: 'Swiss-Army Gadget v1'<br/>delay(800)"]
    Splash --> InitTimer["lastMillis = millis()"]

    InitTimer --> LoopStart(["loop() iteration"])
    LoopStart --> UpdateBtn["updateButtons() (40 ms debounce)"]
    UpdateBtn --> SelCheck{"consumedButtonEvent(4)<br/>BTN_SEL (GPIO13)?"}

    SelCheck -- Yes --> IsPom{"currentMode ==<br/>MODE_POMODORO?"}
    IsPom -- Yes --> TogglePom["pomRunning = !pomRunning<br/>if running: pomStart = millis()"]
    IsPom -- No --> NextMode["currentMode = (currentMode + 1) % 5"]
    SelCheck -- No --> UpCheck

    TogglePom --> UpCheck
    NextMode --> UpCheck

    UpCheck{"consumedButtonEvent(0)<br/>BTN_UP (GPIO32)?"}
    UpCheck -- "Yes & MODE_STEPS" --> IncStep["stepCount++<br/>prefs.putLong('steps', stepCount)"]
    UpCheck -- No / Other --> DownCheck
    IncStep --> DownCheck

    DownCheck{"consumedButtonEvent(1)<br/>BTN_DOWN (GPIO33)?"}
    DownCheck -- "Yes & MODE_STEPS & > 0" --> DecStep["stepCount--<br/>prefs.putLong('steps', stepCount)"]
    DownCheck -- No / Other --> TickCheck
    DecStep --> TickCheck

    TickCheck{"now - lastMillis >= 120 ms?"}
    TickCheck -- No --> LoopStart
    TickCheck -- Yes --> SaveTime["lastMillis = now"]
    SaveTime --> DetectSteps["detectSteps()"]
    DetectSteps --> RenderSwitch{"switch (currentMode)"}

    RenderSwitch -- "0" --> M0["showHome()<br/>Uptime HH:MM:SS"]
    RenderSwitch -- "1" --> M1["showSteps()<br/>stepCount"]
    RenderSwitch -- "2" --> M2["showTilt()<br/>Pitch/Roll + Bubble"]
    RenderSwitch -- "3" --> M3["showPomodoro()<br/>25:00 Countdown"]
    RenderSwitch -- "4" --> M4["showSettings()<br/>8-bit DIP Mask"]

    M0 & M1 & M2 & M3 & M4 --> LoopStart
```

## 2. Step Detection DSP (`detectSteps()`)

```mermaid
flowchart TD
    A["accel.getEvent(&event)"] --> B["mag = sqrt(ax² + ay² + az²)"]
    B --> C["delta = |mag - 9.81|"]
    C --> D{"delta > 1.8<br/>AND !stepActive<br/>AND (now - lastStepMillis > 300)?"}
    D -- Yes --> E["stepCount++<br/>stepActive = true<br/>lastStepMillis = now"]
    E --> F{"stepCount % 20 == 0?"}
    F -- Yes --> G["prefs.putLong('steps', stepCount)"]
    F -- No --> H
    G --> H
    D -- No --> H{"delta < 1.8 * 0.55<br/>(0.99 m/s²)?"}
    H -- Yes --> I["stepActive = false"]
    H -- No --> J(["Return"])
    I --> J
```

## 3. UI Mode State Machine

```mermaid
stateDiagram-v2
    [*] --> MODE_HOME : Boot Splash (800 ms)
    MODE_HOME --> MODE_STEPS : SELECT (GPIO13)
    MODE_STEPS --> MODE_TILT : SELECT (GPIO13)
    MODE_STEPS --> MODE_STEPS : UP/DOWN (stepCount ± 1)
    MODE_TILT --> MODE_POMODORO : SELECT (GPIO13)
    MODE_POMODORO --> MODE_POMODORO : SELECT toggles timer<br/>(note: traps SELECT in v1)
    MODE_SETTINGS --> MODE_HOME : SELECT (GPIO13)
```
