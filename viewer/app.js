(function () {
  "use strict";

  // ---------- Firmware State Simulator ----------
  const MODES = [
    { id: 0, enumName: "MODE_HOME", label: "Home", title: "HOME - CLOCK" },
    { id: 1, enumName: "MODE_STEPS", label: "Steps", title: "STEPS" },
    { id: 2, enumName: "MODE_TILT", label: "Tilt", title: "TILT / LEVEL" },
    { id: 3, enumName: "MODE_POMODORO", label: "Pomodoro", title: "POMODORO" },
    { id: 4, enumName: "MODE_SETTINGS", label: "Settings", title: "SETTINGS (DIP)" }
  ];

  const DIP_PINS = [4, 16, 17, 18, 19, 23, 5, 25];
  const BTN_DEFS = [
    { idx: 0, macro: "BTN_UP", label: "UP", gpio: 32 },
    { idx: 1, macro: "BTN_DOWN", label: "DOWN", gpio: 33 },
    { idx: 2, macro: "BTN_LEFT", label: "LEFT", gpio: 27 },
    { idx: 3, macro: "BTN_RIGHT", label: "RIGHT", gpio: 14 },
    { idx: 4, macro: "BTN_SEL", label: "SELECT", gpio: 13 }
  ];

  const sim = {
    bootTime: performance.now(),
    mode: 0,
    stepCount: 42,
    pitch: 0,
    roll: 0,
    pomRunning: false,
    pomStart: 0,
    pomDurationMs: 25 * 60 * 1000,
    dips: [false, false, false, false, false, false, false, false],
    shakeEnergy: 0,
    explodeCurrent: 0,
    explodeTarget: 0,
    autoLoopBlast: true,
    shellMode: "xray" // "xray" | "solid" | "hidden"
  };

  // ---------- Component / Net Metadata ----------
  const COMPONENT_INFO = {
    enclosure: {
      title: "2-Part Handheld Protective Enclosure",
      pins: ["OLED Display Window", "D-Pad Cutout", "DIP Access Slot", "Micro-USB Port Cutout"],
      body: "Pocket-sized top faceplate and bottom tray housing the carrier PCB on brass standoffs. Toggle Shell mode (X-Ray / Assembled / PCB Only) or run Blast View to inspect internal layers."
    },
    esp32: {
      title: "ESP32 DevKit (ESP-WROOM-32)",
      pins: ["GPIO21 (SDA)", "GPIO22 (SCL)", "GPIO32..13 (Buttons)", "GPIO4..25 (DIP)", "3V3", "GND"],
      body: "Dual-core 3.3V microcontroller running the non-blocking loop (120 ms UI/sensor tick, 40 ms button debounce) and NVS Preferences ('sawg' namespace, 'steps' key)."
    },
    oled: {
      title: "SSD1306 0.96\" 128×64 OLED Display",
      pins: ["VCC → 3.3V", "GND → GND", "SDA → GPIO21", "SCL → GPIO22"],
      body: "Monochrome 128×64 I²C OLED at address 0x3C (100 kHz bus, reset pin -1). Renders the 5 gadget modes via Adafruit_SSD1306 + Adafruit_GFX."
    },
    adxl345: {
      title: "ADXL345 3-Axis Accelerometer (GY-291)",
      pins: ["VCC → 3.3V", "GND → GND", "SDA → GPIO21", "SCL → GPIO22", "CS → 3.3V", "SDO/AD0 → GND"],
      body: "Configured via Adafruit_ADXL345_Unified(12345) at ±16g range. Tying CS to 3.3V selects I²C mode and SDO/AD0 to GND sets address 0x53. Feeds detectSteps() and showTilt()."
    },
    buttons: {
      title: "5× Tactile Pushbuttons (Active LOW)",
      pins: ["UP: GPIO32", "DOWN: GPIO33", "LEFT: GPIO27", "RIGHT: GPIO14", "SELECT: GPIO13", "Common: GND"],
      body: "All 5 pins use internal INPUT_PULLUP. Pressing pulls the GPIO LOW. SELECT cycles modes (or toggles Pomodoro); UP/DOWN adjust stepCount in STEPS mode; LEFT/RIGHT are reserved."
    },
    dip: {
      title: "8-Channel DIP Switch Bank (Active LOW)",
      pins: ["SW1: GPIO4", "SW2: GPIO16", "SW3: GPIO17", "SW4: GPIO18", "SW5: GPIO19", "SW6: GPIO23", "SW7: GPIO5", "SW8: GPIO25"],
      body: "Each switch connects its GPIO to GND when ON. readDipMask() builds an 8-bit bitmask (0x00–0xFF) shown on SETTINGS (DIP). Note: GPIO5 (SW7) is an ESP32 strapping pin."
    }
  };

  // ---------- Offscreen 128x64 OLED Canvas ----------
  const oledCanvas = document.createElement("canvas");
  oledCanvas.width = 128;
  oledCanvas.height = 64;
  const octx = oledCanvas.getContext("2d");
  const mirrorCanvas = document.getElementById("oled-mirror");
  const mctx = mirrorCanvas.getContext("2d");

  let oledTexture = null;

  function renderOledScreen() {
    const ctx = octx;
    ctx.fillStyle = "#030712";
    ctx.fillRect(0, 0, 128, 64);

    ctx.fillStyle = "#38bdf8";
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1;
    ctx.textBaseline = "top";

    const elapsedSinceBoot = performance.now() - sim.bootTime;
    if (elapsedSinceBoot < 800) {
      ctx.font = "bold 9px monospace";
      ctx.fillText("Swiss-Army Gadget v1", 2, 20);
      ctx.fillText("Booting...", 2, 36);
    } else {
      const m = MODES[sim.mode];
      ctx.font = "bold 8px monospace";
      ctx.fillText(m.title, 0, 1);
      ctx.beginPath();
      ctx.moveTo(0, 10);
      ctx.lineTo(128, 10);
      ctx.stroke();

      if (sim.mode === 0) {
        const s = Math.floor(elapsedSinceBoot / 1000);
        const hh = String(Math.floor(s / 3600) % 24).padStart(2, "0");
        const mm = String(Math.floor(s / 60) % 60).padStart(2, "0");
        const ss = String(s % 60).padStart(2, "0");
        ctx.font = "bold 17px monospace";
        ctx.fillText(`${hh}:${mm}:${ss}`, 18, 22);
        ctx.font = "8px monospace";
        ctx.fillText("Press SELECT for menu", 0, 54);
      } else if (sim.mode === 1) {
        ctx.font = "bold 18px monospace";
        ctx.fillText(String(sim.stepCount), 10, 20);
        ctx.font = "8px monospace";
        ctx.fillText("UP/DOWN to reset+/-", 0, 54);
      } else if (sim.mode === 2) {
        ctx.font = "8px monospace";
        ctx.fillText(`Pitch: ${sim.pitch.toFixed(1)} deg`, 0, 18);
        ctx.fillText(`Roll : ${sim.roll.toFixed(1)} deg`, 0, 32);
        const cx = 64, cy = 48, r = 18;
        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const px = cx + Math.round(clamp((sim.pitch / 30) * r, -r, r));
        const py = cy + Math.round(clamp((sim.roll / 30) * r, -r, r));
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (sim.mode === 3) {
        if (!sim.pomRunning) {
          ctx.font = "bold 18px monospace";
          ctx.fillText("25:00", 18, 20);
          ctx.font = "8px monospace";
          ctx.fillText("Press SELECT to start", 0, 54);
        } else {
          let elapsed = performance.now() - sim.pomStart;
          if (elapsed >= sim.pomDurationMs) {
            sim.pomRunning = false;
            elapsed = sim.pomDurationMs;
          }
          const rem = Math.max(0, Math.floor((sim.pomDurationMs - elapsed) / 1000));
          const mins = String(Math.floor(rem / 60)).padStart(2, "0");
          const secs = String(rem % 60).padStart(2, "0");
          ctx.font = "bold 24px monospace";
          ctx.fillText(`${mins}:${secs}`, 24, 18);
          ctx.font = "8px monospace";
          ctx.fillText("SELECT: start/stop", 0, 54);
        }
      } else if (sim.mode === 4) {
        const mask = getDipMask();
        ctx.font = "8px monospace";
        ctx.fillText(`DIP mask: 0x${mask.toString(16).toUpperCase().padStart(2, "0")}`, 0, 14);
        let row1 = "";
        let row2 = "";
        for (let i = 0; i < 4; i++) row1 += `${i + 1}:${(mask >> i) & 1} `;
        for (let i = 4; i < 8; i++) row2 += `${i + 1}:${(mask >> i) & 1} `;
        ctx.fillText(row1.trim(), 0, 30);
        ctx.fillText(row2.trim(), 0, 42);
      }
    }

    mctx.imageSmoothingEnabled = false;
    mctx.clearRect(0, 0, 128, 64);
    mctx.drawImage(oledCanvas, 0, 0);

    if (oledTexture) oledTexture.needsUpdate = true;
  }

  function getDipMask() {
    let mask = 0;
    for (let i = 0; i < 8; i++) {
      if (sim.dips[i]) mask |= (1 << i);
    }
    return mask;
  }

  // ---------- Simulator Actions ----------
  function pressButton(btnIndex) {
    const cap = buttonCaps[btnIndex];
    if (cap) cap.userData.pressAnim = 1.0;

    if (btnIndex === 4) {
      if (sim.mode === 3) {
        sim.pomRunning = !sim.pomRunning;
        if (sim.pomRunning) sim.pomStart = performance.now();
      } else {
        sim.mode = (sim.mode + 1) % MODES.length;
      }
      flashFlow("flow-select");
    } else if (btnIndex === 0) {
      if (sim.mode === 1) sim.stepCount++;
      flashFlow("flow-updown");
    } else if (btnIndex === 1) {
      if (sim.mode === 1 && sim.stepCount > 0) sim.stepCount--;
      flashFlow("flow-updown");
    }
    syncUiControls();
  }

  function toggleDip(idx) {
    sim.dips[idx] = !sim.dips[idx];
    updateDipVisual(idx);
    syncUiControls();
  }

  function simulateStep() {
    sim.stepCount++;
    sim.shakeEnergy = 1.0;
    flashFlow("flow-steps");
    syncUiControls();
  }

  function syncUiControls() {
    document.getElementById("mode-badge").textContent = MODES[sim.mode].enumName;
    document.getElementById("pomodoro-note").style.display = sim.mode === 3 ? "block" : "none";
    document.querySelectorAll(".mode-pill").forEach((el) => {
      el.classList.toggle("active", Number(el.dataset.mode) === sim.mode);
    });

    const mask = getDipMask();
    document.getElementById("dip-mask-badge").textContent =
      "0x" + mask.toString(16).toUpperCase().padStart(2, "0");

    document.querySelectorAll(".dip-btn").forEach((el, i) => {
      el.classList.toggle("on", sim.dips[i]);
    });

    updateFlowchartActiveNodes();
  }

  // ---------- Build DIP Controls in Sidebar ----------
  const dipStrip = document.getElementById("dip-strip");
  DIP_PINS.forEach((pin, idx) => {
    const btn = document.createElement("button");
    btn.className = "dip-btn";
    btn.title = `DIP ${idx + 1} (GPIO${pin})`;
    btn.textContent = String(idx + 1);
    btn.addEventListener("click", () => toggleDip(idx));
    dipStrip.appendChild(btn);
  });

  // ---------- Three.js 3D Hardware Model ----------
  const canvas = document.getElementById("three-canvas");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1222);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  camera.position.set(15, 14, 17);

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.target.set(0, 1.4, 0);

  // Lights
  scene.add(new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9));

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
  keyLight.position.set(12, 18, 10);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 50;
  keyLight.shadow.camera.left = -16;
  keyLight.shadow.camera.right = 16;
  keyLight.shadow.camera.top = 16;
  keyLight.shadow.camera.bottom = -16;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.5);
  rimLight.position.set(-14, 8, -12);
  scene.add(rimLight);

  // Floor Grid
  const grid = new THREE.GridHelper(44, 44, 0x334155, 0x172033);
  grid.position.y = -0.02;
  scene.add(grid);

  const floorPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(44, 44),
    new THREE.ShadowMaterial({ opacity: 0.3 })
  );
  floorPlane.rotation.x = -Math.PI / 2;
  floorPlane.receiveShadow = true;
  scene.add(floorPlane);

  const gadgetRoot = new THREE.Group();
  gadgetRoot.position.y = 1.1;
  scene.add(gadgetRoot);

  const interactiveMeshes = [];
  const wireGroups = { power: [], i2c: [], buttons: [], dip: [] };
  const explodeTargets = [];
  const blastLabels = [];
  const shellMaterials = [];
  const buttonCaps = [];
  const dipActuators = [];

  function registerExplode(obj, offsetVec, rotOffsetVec = null) {
    explodeTargets.push({
      obj,
      base: obj.position.clone(),
      offset: offsetVec.clone(),
      baseRot: obj.rotation.clone(),
      rotOffset: rotOffsetVec ? rotOffsetVec.clone() : null
    });
  }

  function makeLabelTexture(text, bg, fg, w = 256, h = 64, font = "bold 26px monospace") {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = fg;
    g.font = font;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, w / 2, h / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    return tex;
  }

  function addCalloutSprite(parent, text, localPos, accentHex = "#38bdf8") {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 68;
    const g = c.getContext("2d");
    g.fillStyle = "rgba(15, 23, 42, 0.92)";
    g.strokeStyle = accentHex;
    g.lineWidth = 4;
    const x = 4, y = 4, w = 312, h = 60, r = 12;
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y);
    g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r);
    g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r);
    g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = "#f8fafc";
    g.font = "bold 22px Inter, Segoe UI, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 160, 35);

    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthTest: false });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(localPos);
    sp.scale.set(3.4, 0.72, 1);
    parent.add(sp);
    blastLabels.push(sp);
  }

  // 0A) Bottom Protective Shell (Handheld Enclosure Base)
  const bottomShellGroup = new THREE.Group();
  const shellMatBottom = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.25,
    transparent: true,
    opacity: 0.55
  });
  shellMaterials.push({ mat: shellMatBottom, solidOpacity: 1.0, xrayOpacity: 0.55 });

  const bottomFloor = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.24, 11.4), shellMatBottom);
  bottomFloor.position.set(0, -0.78, 0);
  bottomFloor.receiveShadow = true;
  bottomFloor.userData = { componentKey: "enclosure" };
  bottomShellGroup.add(bottomFloor);
  interactiveMeshes.push(bottomFloor);

  // Side walls (front wall has USB cutout gap at x=-3.3)
  const wallNorth = new THREE.Mesh(new THREE.BoxGeometry(16.0, 1.35, 0.26), shellMatBottom);
  wallNorth.position.set(0, -0.02, -5.57);
  const wallLeft = new THREE.Mesh(new THREE.BoxGeometry(0.26, 1.35, 11.4), shellMatBottom);
  wallLeft.position.set(-7.87, -0.02, 0);
  const wallRight = new THREE.Mesh(new THREE.BoxGeometry(0.26, 1.35, 11.4), shellMatBottom);
  wallRight.position.set(7.87, -0.02, 0);
  const wallFrontLeft = new THREE.Mesh(new THREE.BoxGeometry(3.7, 1.35, 0.26), shellMatBottom);
  wallFrontLeft.position.set(-6.15, -0.02, 5.57);
  const wallFrontRight = new THREE.Mesh(new THREE.BoxGeometry(10.2, 1.35, 0.26), shellMatBottom);
  wallFrontRight.position.set(2.9, -0.02, 5.57);
  [wallNorth, wallLeft, wallRight, wallFrontLeft, wallFrontRight].forEach((w) => {
    w.userData = { componentKey: "enclosure" };
    bottomShellGroup.add(w);
    interactiveMeshes.push(w);
  });
  addCalloutSprite(bottomShellGroup, "Bottom Case + USB Cutout", new THREE.Vector3(-4.5, -1.2, 5.9), "#94a3b8");
  gadgetRoot.add(bottomShellGroup);
  registerExplode(bottomShellGroup, new THREE.Vector3(0, -3.4, 0));

  // 0B) Top Protective Faceplate / Bezel Shell (With Window Cutouts)
  const topShellGroup = new THREE.Group();
  topShellGroup.position.set(0, 1.52, 0);
  const shellMatTop = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.35,
    metalness: 0.3,
    transparent: true,
    opacity: 0.42
  });
  shellMaterials.push({ mat: shellMatTop, solidOpacity: 0.96, xrayOpacity: 0.42 });

  // Frame strips leaving OLED window open around x=2.5, z=-1.85
  const topStripBack = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.22, 2.3), shellMatTop);
  topStripBack.position.set(0, 0, -4.55);
  const topStripLeft = new THREE.Mesh(new THREE.BoxGeometry(8.3, 0.22, 3.0), shellMatTop);
  topStripLeft.position.set(-3.85, 0, -1.9);
  const topStripRight = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.22, 3.0), shellMatTop);
  topStripRight.position.set(6.45, 0, -1.9);
  const topStripMid = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.22, 1.2), shellMatTop);
  topStripMid.position.set(0, 0, 0.2);
  const topStripFrontLeft = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.22, 4.9), shellMatTop);
  topStripFrontLeft.position.set(-4.75, 0, 3.25);
  const topStripFrontEdge = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.22, 1.2), shellMatTop);
  topStripFrontEdge.position.set(3.25, 0, 5.1);

  // Raised OLED bezel ring
  const bezelFrame = new THREE.Mesh(
    new THREE.BoxGeometry(4.45, 0.16, 2.7),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.4, transparent: true, opacity: 0.75 })
  );
  bezelFrame.position.set(2.5, 0.08, -1.85);
  // Make bezel hollow-looking via dark glass window cover
  const oledLens = new THREE.Mesh(
    new THREE.PlaneGeometry(3.8, 2.1),
    new THREE.MeshStandardMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.14, roughness: 0.1, metalness: 0.1 })
  );
  oledLens.rotation.x = -Math.PI / 2;
  oledLens.position.set(2.5, 0.17, -1.85);

  // Printed Faceplate Branding Plaque
  const brandPlaque = new THREE.Mesh(
    new THREE.PlaneGeometry(5.4, 1.5),
    new THREE.MeshBasicMaterial({
      map: makeLabelTexture("SWISS-ARMY GADGET PRO v1", "#0f172a", "#38bdf8", 512, 128, "bold 30px Inter, sans-serif"),
      transparent: true,
      opacity: 0.92
    })
  );
  brandPlaque.rotation.x = -Math.PI / 2;
  brandPlaque.position.set(-4.2, 0.13, 3.2);

  [topStripBack, topStripLeft, topStripRight, topStripMid, topStripFrontLeft, topStripFrontEdge, bezelFrame].forEach((m) => {
    m.userData = { componentKey: "enclosure" };
    topShellGroup.add(m);
    interactiveMeshes.push(m);
  });
  topShellGroup.add(oledLens, brandPlaque);
  addCalloutSprite(topShellGroup, "Top Faceplate & OLED Bezel", new THREE.Vector3(-4.2, 1.0, -3.5), "#38bdf8");
  gadgetRoot.add(topShellGroup);
  registerExplode(topShellGroup, new THREE.Vector3(0, 4.4, 0), new THREE.Vector3(-0.08, 0, 0));

  // 1) Carrier Base PCB (Perfboard)
  const baseBoard = new THREE.Group();
  const baseMesh = new THREE.Mesh(
    new THREE.BoxGeometry(15.2, 0.25, 10.6),
    new THREE.MeshStandardMaterial({ color: 0x115e38, roughness: 0.6, metalness: 0.1 })
  );
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  baseBoard.add(baseMesh);

  const standoffGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.7, 16);
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.85, roughness: 0.25 });
  [[-7.0, -4.7], [7.0, -4.7], [-7.0, 4.7], [7.0, 4.7]].forEach(([x, z]) => {
    const s = new THREE.Mesh(standoffGeo, goldMat);
    s.position.set(x, -0.45, z);
    s.castShadow = true;
    baseBoard.add(s);
  });
  addCalloutSprite(baseBoard, "Carrier Perfboard + Standoffs", new THREE.Vector3(-5.2, -0.8, 4.8), "#22c55e");
  gadgetRoot.add(baseBoard);
  registerExplode(baseBoard, new THREE.Vector3(0, -1.6, 0));

  // 2) ESP32 DevKit
  const espGroup = new THREE.Group();
  espGroup.position.set(-3.3, 0.75, -0.2);

  const espPcb = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.2, 6.2),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55 })
  );
  espPcb.castShadow = true;
  espPcb.userData = { componentKey: "esp32" };
  espGroup.add(espPcb);
  interactiveMeshes.push(espPcb);

  const shieldTex = makeLabelTexture("ESP-WROOM-32", "#cbd5e1", "#1e293b", 256, 128, "bold 24px monospace");
  const shieldMat = [
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.3 }),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.3 }),
    new THREE.MeshStandardMaterial({ map: shieldTex, metalness: 0.75, roughness: 0.3 }),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.3 }),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.3 }),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.3 })
  ];
  const shield = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.38, 2.3), shieldMat);
  shield.position.set(0, 0.29, -1.5);
  shield.castShadow = true;
  shield.userData = { componentKey: "esp32" };
  espGroup.add(shield);
  interactiveMeshes.push(shield);

  const usbPort = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.32, 0.7),
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.2 })
  );
  usbPort.position.set(0, 0.25, 2.85);
  espGroup.add(usbPort);

  const pwrLed = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.1, 0.12),
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 1.5 })
  );
  pwrLed.position.set(-0.7, 0.15, 2.3);
  espGroup.add(pwrLed);

  const pinGeo = new THREE.BoxGeometry(0.08, 0.65, 0.08);
  const blackPlastic = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.8 });
  for (let side of [-1, 1]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 5.2), blackPlastic);
    strip.position.set(side * 1.38, -0.22, 0.1);
    espGroup.add(strip);
    for (let i = 0; i < 15; i++) {
      const p = new THREE.Mesh(pinGeo, goldMat);
      p.position.set(side * 1.38, -0.35, -2.35 + i * 0.35);
      espGroup.add(p);
    }
  }
  addCalloutSprite(espGroup, "ESP32 DevKit MCU", new THREE.Vector3(0, 1.15, 0), "#38bdf8");
  gadgetRoot.add(espGroup);
  registerExplode(espGroup, new THREE.Vector3(-2.4, 1.6, -0.8));

  // 3) SSD1306 128x64 OLED Module
  const oledGroup = new THREE.Group();
  oledGroup.position.set(2.5, 1.05, -2.1);

  const oledPcb = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 0.2, 3.8),
    new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5 })
  );
  oledPcb.castShadow = true;
  oledPcb.userData = { componentKey: "oled" };
  oledGroup.add(oledPcb);
  interactiveMeshes.push(oledPcb);

  const oledBezel = new THREE.Mesh(
    new THREE.BoxGeometry(3.8, 0.22, 2.3),
    new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.25, metalness: 0.2 })
  );
  oledBezel.position.set(0, 0.2, 0.25);
  oledBezel.userData = { componentKey: "oled" };
  oledGroup.add(oledBezel);
  interactiveMeshes.push(oledBezel);

  oledTexture = new THREE.CanvasTexture(oledCanvas);
  oledTexture.minFilter = THREE.NearestFilter;
  oledTexture.magFilter = THREE.NearestFilter;

  const oledScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(3.45, 1.725),
    new THREE.MeshBasicMaterial({ map: oledTexture })
  );
  oledScreen.rotation.x = -Math.PI / 2;
  oledScreen.position.set(0, 0.32, 0.25);
  oledScreen.userData = { componentKey: "oled" };
  oledGroup.add(oledScreen);
  interactiveMeshes.push(oledScreen);

  const oledHdrTex = makeLabelTexture("GND VCC SCL SDA", "#1d4ed8", "#e2e8f0", 256, 48, "bold 20px monospace");
  const oledHdrLabel = new THREE.Mesh(
    new THREE.PlaneGeometry(2.0, 0.35),
    new THREE.MeshBasicMaterial({ map: oledHdrTex })
  );
  oledHdrLabel.rotation.x = -Math.PI / 2;
  oledHdrLabel.position.set(0, 0.11, -1.25);
  oledGroup.add(oledHdrLabel);
  for (let i = 0; i < 4; i++) {
    const p = new THREE.Mesh(pinGeo, goldMat);
    p.position.set(-0.6 + i * 0.4, -0.25, -1.6);
    oledGroup.add(p);
  }
  addCalloutSprite(oledGroup, "SSD1306 OLED (0x3C)", new THREE.Vector3(0, 1.1, 0), "#60a5fa");
  gadgetRoot.add(oledGroup);
  registerExplode(oledGroup, new THREE.Vector3(0.4, 2.5, -1.9));

  // 4) ADXL345 Accelerometer Module
  const adxlGroup = new THREE.Group();
  adxlGroup.position.set(5.9, 0.8, -2.3);

  const adxlPcb = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 0.2, 2.7),
    new THREE.MeshStandardMaterial({ color: 0x0e7490, roughness: 0.5 })
  );
  adxlPcb.castShadow = true;
  adxlPcb.userData = { componentKey: "adxl345" };
  adxlGroup.add(adxlPcb);
  interactiveMeshes.push(adxlPcb);

  const adxlLabel = new THREE.Mesh(
    new THREE.PlaneGeometry(1.8, 0.5),
    new THREE.MeshBasicMaterial({ map: makeLabelTexture("ADXL345 0x53", "#0e7490", "#ecfeff", 256, 64, "bold 24px monospace") })
  );
  adxlLabel.rotation.x = -Math.PI / 2;
  adxlLabel.position.set(0, 0.11, 0.7);
  adxlGroup.add(adxlLabel);

  const adxlIc = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.16, 0.55),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4 })
  );
  adxlIc.position.set(0, 0.18, -0.1);
  adxlIc.userData = { componentKey: "adxl345" };
  adxlGroup.add(adxlIc);
  interactiveMeshes.push(adxlIc);

  for (let i = 0; i < 6; i++) {
    const p = new THREE.Mesh(pinGeo, goldMat);
    p.position.set(-0.75 + i * 0.3, -0.25, -1.1);
    adxlGroup.add(p);
  }
  addCalloutSprite(adxlGroup, "ADXL345 Accel (0x53)", new THREE.Vector3(0, 1.05, 0), "#34d399");
  gadgetRoot.add(adxlGroup);
  registerExplode(adxlGroup, new THREE.Vector3(3.1, 2.0, -1.8));

  // 5) 5 Tactile Pushbuttons (D-Pad + Select)
  const buttonsGroup = new THREE.Group();
  buttonsGroup.position.set(1.2, 0.52, 2.3);

  const btnPositions = [
    [0, -1.15],   // UP (0)
    [0, 1.15],    // DOWN (1)
    [-1.25, 0],   // LEFT (2)
    [1.25, 0],    // RIGHT (3)
    [0, 0]        // SELECT (4)
  ];

  btnPositions.forEach(([bx, bz], i) => {
    const swGroup = new THREE.Group();
    swGroup.position.set(bx, 0, bz);

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.82, 0.32, 0.82),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.3 })
    );
    body.castShadow = true;
    body.userData = { componentKey: "buttons", btnIndex: i };
    swGroup.add(body);
    interactiveMeshes.push(body);

    const isSelect = i === 4;
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.26, 0.26, 0.65, 18),
      new THREE.MeshStandardMaterial({
        color: isSelect ? 0x38bdf8 : 0xe2e8f0,
        roughness: 0.35
      })
    );
    cap.position.y = 0.45;
    cap.castShadow = true;
    cap.userData = { componentKey: "buttons", btnIndex: i, baseY: 0.45, pressAnim: 0 };
    swGroup.add(cap);
    interactiveMeshes.push(cap);
    buttonCaps[i] = cap;

    const lbl = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 0.28),
      new THREE.MeshBasicMaterial({
        map: makeLabelTexture(BTN_DEFS[i].label, "#115e38", "#e2e8f0", 128, 40, "bold 20px monospace"),
        transparent: true
      })
    );
    lbl.rotation.x = -Math.PI / 2;
    lbl.position.set(0, -0.1, 0.58);
    swGroup.add(lbl);

    buttonsGroup.add(swGroup);
  });
  addCalloutSprite(buttonsGroup, "5× Tactile D-Pad", new THREE.Vector3(0, 1.35, 0), "#38bdf8");
  gadgetRoot.add(buttonsGroup);
  registerExplode(buttonsGroup, new THREE.Vector3(-0.3, 1.8, 2.2));

  // 6) 8-Channel Red DIP Switch Module
  const dipGroup = new THREE.Group();
  dipGroup.position.set(5.1, 0.55, 2.3);

  const dipHousing = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 0.48, 1.5),
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.45 })
  );
  dipHousing.castShadow = true;
  dipHousing.userData = { componentKey: "dip" };
  dipGroup.add(dipHousing);
  interactiveMeshes.push(dipHousing);

  const dipHdr = new THREE.Mesh(
    new THREE.PlaneGeometry(3.1, 0.32),
    new THREE.MeshBasicMaterial({ map: makeLabelTexture("1 2 3 4 5 6 7 8 (ON=LOW)", "#b91c1c", "#fef2f2", 256, 36, "bold 18px monospace") })
  );
  dipHdr.rotation.x = -Math.PI / 2;
  dipHdr.position.set(0, 0.25, -0.52);
  dipGroup.add(dipHdr);

  for (let i = 0; i < 8; i++) {
    const x = -1.33 + i * 0.38;
    const slot = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.1, 0.62),
      new THREE.MeshStandardMaterial({ color: 0x1e293b })
    );
    slot.position.set(x, 0.23, 0.1);
    slot.userData = { componentKey: "dip", dipIndex: i };
    dipGroup.add(slot);
    interactiveMeshes.push(slot);

    const slider = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.22, 0.26),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 })
    );
    slider.position.set(x, 0.3, 0.24);
    slider.castShadow = true;
    slider.userData = { componentKey: "dip", dipIndex: i };
    dipGroup.add(slider);
    interactiveMeshes.push(slider);
    dipActuators.push(slider);
  }
  addCalloutSprite(dipGroup, "8-Ch DIP Bank", new THREE.Vector3(0, 1.15, 0), "#f97316");
  gadgetRoot.add(dipGroup);
  registerExplode(dipGroup, new THREE.Vector3(2.8, 1.9, 2.2));

  function updateDipVisual(idx) {
    const act = dipActuators[idx];
    if (!act) return;
    act.position.z = sim.dips[idx] ? -0.06 : 0.24;
    act.material.color.setHex(sim.dips[idx] ? 0x86efac : 0xf8fafc);
  }

  // 7) 3D Color-Coded Dupont Wires
  const wireMaterials = {
    powerRed: new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.45 }),
    powerGnd: new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5 }),
    sda: new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.4 }),
    scl: new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.4 }),
    btn: new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.4 }),
    dip: new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.4 })
  };

  function addWire(netName, mat, points) {
    const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    const geo = new THREE.TubeGeometry(curve, 24, 0.045, 8, false);
    const mesh = new THREE.Mesh(geo, mat.clone());
    mesh.castShadow = true;
    gadgetRoot.add(mesh);
    wireGroups[netName].push(mesh);
    registerExplode(mesh, new THREE.Vector3(0, 0.45, 0));
  }

  addWire("i2c", wireMaterials.sda, [[-1.9, 0.35, -1.2], [-0.4, 0.25, -3.5], [2.7, 0.3, -3.7]]);
  addWire("i2c", wireMaterials.sda, [[2.7, 0.3, -3.7], [4.2, 0.28, -3.9], [5.5, 0.35, -3.4]]);
  addWire("i2c", wireMaterials.scl, [[-1.9, 0.35, -0.85], [-0.2, 0.22, -3.3], [2.3, 0.3, -3.7]]);
  addWire("i2c", wireMaterials.scl, [[2.3, 0.3, -3.7], [4.1, 0.25, -3.7], [5.8, 0.35, -3.4]]);

  addWire("power", wireMaterials.powerRed, [[-4.7, 0.35, -2.4], [-4.8, 0.2, -4.3], [2.0, 0.2, -4.3], [2.0, 0.4, -3.7]]);
  addWire("power", wireMaterials.powerRed, [[2.0, 0.2, -4.3], [5.2, 0.2, -4.3], [5.2, 0.4, -3.4]]);
  addWire("power", wireMaterials.powerGnd, [[-4.7, 0.35, -2.05], [-5.2, 0.16, -4.55], [1.6, 0.16, -4.55], [1.6, 0.4, -3.7]]);
  addWire("power", wireMaterials.powerGnd, [[1.6, 0.16, -4.55], [6.4, 0.16, -4.55], [6.4, 0.4, -3.4]]);
  addWire("power", wireMaterials.powerGnd, [[-4.7, 0.35, -2.05], [-5.4, 0.16, 4.1], [1.2, 0.16, 4.1], [1.2, 0.35, 3.45]]);
  addWire("power", wireMaterials.powerGnd, [[1.2, 0.16, 4.1], [5.1, 0.16, 4.1], [5.1, 0.35, 3.0]]);

  btnPositions.forEach(([bx, bz], i) => {
    const startZ = -0.3 + i * 0.45;
    addWire("buttons", wireMaterials.btn, [
      [-4.7, 0.35, startZ],
      [-5.1, 0.22, 1.5 + i * 0.35],
      [1.2 + bx, 0.22, 2.3 + bz]
    ]);
  });

  for (let i = 0; i < 8; i++) {
    const startZ = -0.2 + i * 0.35;
    const dipX = 5.1 - 1.33 + i * 0.38;
    addWire("dip", wireMaterials.dip, [
      [-1.9, 0.35, startZ],
      [0.6, 0.18, 0.5 + i * 0.18],
      [dipX, 0.22, 1.65]
    ]);
  }

  // ---------- Shell Visibility Control ----------
  function setShellMode(mode) {
    sim.shellMode = mode;
    document.querySelectorAll("[data-shell]").forEach((b) => {
      b.classList.toggle("active", b.dataset.shell === mode);
    });
    const visible = mode !== "hidden";
    bottomShellGroup.visible = visible;
    topShellGroup.visible = visible;
    shellMaterials.forEach(({ mat, solidOpacity, xrayOpacity }) => {
      const op = mode === "solid" ? solidOpacity : xrayOpacity;
      mat.opacity = op;
      mat.transparent = op < 0.99;
      mat.needsUpdate = true;
    });
  }

  document.querySelectorAll("[data-shell]").forEach((btn) => {
    btn.addEventListener("click", () => setShellMode(btn.dataset.shell));
  });

  // ---------- Blast View Animation Controls ----------
  const explodeSlider = document.getElementById("slider-explode");
  const explodeVal = document.getElementById("val-explode");

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function applyExplodeFactor(rawFactor) {
    const eased = easeInOutCubic(Math.max(0, Math.min(1, rawFactor)));
    explodeTargets.forEach(({ obj, base, offset, baseRot, rotOffset }) => {
      obj.position.copy(base).addScaledVector(offset, eased);
      if (rotOffset) {
        obj.rotation.set(
          baseRot.x + rotOffset.x * eased,
          baseRot.y + rotOffset.y * eased,
          baseRot.z + rotOffset.z * eased
        );
      }
    });
    const labelOpacity = Math.max(0, Math.min(1, (eased - 0.15) / 0.35));
    blastLabels.forEach((sp) => {
      sp.material.opacity = labelOpacity;
      sp.visible = labelOpacity > 0.02;
    });
    const pct = Math.round(rawFactor * 100);
    explodeSlider.value = String(pct);
    explodeVal.textContent = `${pct}%`;
  }

  function triggerBlast(target) {
    sim.autoLoopBlast = false;
    const loopBtn = document.getElementById("btn-hud-loop");
    loopBtn.textContent = "🔁 Auto-Loop: OFF";
    loopBtn.classList.remove("active");
    sim.explodeTarget = target;
  }

  document.getElementById("btn-hud-blast").addEventListener("click", () => {
    triggerBlast(sim.explodeTarget > 0.5 ? 0 : 1);
  });

  document.getElementById("btn-blast-toggle").addEventListener("click", () => triggerBlast(1));
  document.getElementById("btn-blast-collapse").addEventListener("click", () => triggerBlast(0));

  document.getElementById("btn-hud-loop").addEventListener("click", (e) => {
    sim.autoLoopBlast = !sim.autoLoopBlast;
    e.target.textContent = `🔁 Auto-Loop: ${sim.autoLoopBlast ? "ON" : "OFF"}`;
    e.target.classList.toggle("active", sim.autoLoopBlast);
  });

  explodeSlider.addEventListener("input", (e) => {
    sim.autoLoopBlast = false;
    const loopBtn = document.getElementById("btn-hud-loop");
    loopBtn.textContent = "🔁 Auto-Loop: OFF";
    loopBtn.classList.remove("active");
    const val = Number(e.target.value) / 100;
    sim.explodeCurrent = val;
    sim.explodeTarget = val;
    applyExplodeFactor(val);
  });

  // ---------- Wire Highlighting ----------
  function setWireHighlight(net) {
    Object.entries(wireGroups).forEach(([name, list]) => {
      const active = net === "all" || net === name;
      list.forEach((m) => {
        m.material.transparent = !active;
        m.material.opacity = active ? 1.0 : 0.12;
        m.material.emissive.setHex(active && net !== "all" ? m.material.color.getHex() : 0x000000);
        m.material.emissiveIntensity = active && net !== "all" ? 0.35 : 0;
      });
    });
  }

  document.querySelectorAll("[data-net]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-net]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      setWireHighlight(btn.dataset.net);
    });
  });

  // ---------- 3D Raycasting ----------
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downPos = { x: 0, y: 0 };

  canvas.addEventListener("pointerdown", (e) => {
    downPos = { x: e.clientX, y: e.clientY };
  });

  canvas.addEventListener("pointerup", (e) => {
    const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
    if (dist > 6) return;

    const rect = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    const hits = raycaster.intersectObjects(interactiveMeshes, false);
    if (hits.length === 0) return;

    const data = hits[0].object.userData;
    if (data.componentKey) showInspector(data.componentKey);
    if (typeof data.btnIndex === "number") pressButton(data.btnIndex);
    if (typeof data.dipIndex === "number") toggleDip(data.dipIndex);
  });

  function showInspector(key) {
    const info = COMPONENT_INFO[key];
    if (!info) return;
    const el = document.getElementById("component-inspector");
    el.innerHTML = `
      <div class="title">${info.title}</div>
      <div style="margin:6px 0">${info.pins.map((p) => `<span class="pin-tag">${p}</span>`).join("")}</div>
      <p style="margin:6px 0 0">${info.body}</p>
    `;
  }

  // ---------- Camera Presets & Sensor Sliders ----------
  const CAM_PRESETS = {
    iso: { pos: [15, 14, 17], target: [0, 1.4, 0] },
    top: { pos: [0, 23, 0.01], target: [0, 1.0, 0] },
    front: { pos: [0, 6.0, 21], target: [0, 1.4, 0] },
    side: { pos: [22, 7.0, 0], target: [0, 1.4, 0] }
  };

  document.querySelectorAll("[data-cam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = CAM_PRESETS[btn.dataset.cam];
      if (!p) return;
      camera.position.set(...p.pos);
      controls.target.set(...p.target);
      controls.update();
    });
  });

  document.getElementById("slider-pitch").addEventListener("input", (e) => {
    sim.pitch = Number(e.target.value);
    document.getElementById("val-pitch").textContent = `${sim.pitch.toFixed(1)}°`;
  });

  document.getElementById("slider-roll").addEventListener("input", (e) => {
    sim.roll = Number(e.target.value);
    document.getElementById("val-roll").textContent = `${sim.roll.toFixed(1)}°`;
  });

  document.getElementById("btn-zero-tilt").addEventListener("click", () => {
    sim.pitch = 0;
    sim.roll = 0;
    document.getElementById("slider-pitch").value = 0;
    document.getElementById("slider-roll").value = 0;
    document.getElementById("val-pitch").textContent = "0.0°";
    document.getElementById("val-roll").textContent = "0.0°";
  });

  document.querySelectorAll("[data-btn]").forEach((btn) => {
    btn.addEventListener("click", () => pressButton(Number(btn.dataset.btn)));
  });

  document.getElementById("btn-sim-step").addEventListener("click", simulateStep);

  document.querySelectorAll(".mode-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      sim.mode = Number(pill.dataset.mode);
      syncUiControls();
    });
  });

  // ---------- Resize & Animation Loop ----------
  function resizeRenderer() {
    const wrap = canvas.parentElement;
    if (!wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resizeRenderer);
  resizeRenderer();

  let lastOledRender = 0;
  let lastFrame = performance.now();

  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    // Blast View Animation
    if (sim.autoLoopBlast) {
      const wave = 0.5 - 0.5 * Math.cos(now * 0.0012);
      sim.explodeCurrent = wave;
      sim.explodeTarget = wave;
      applyExplodeFactor(wave);
    } else if (Math.abs(sim.explodeTarget - sim.explodeCurrent) > 0.002) {
      const step = dt * 1.45;
      if (sim.explodeTarget > sim.explodeCurrent) {
        sim.explodeCurrent = Math.min(sim.explodeTarget, sim.explodeCurrent + step);
      } else {
        sim.explodeCurrent = Math.max(sim.explodeTarget, sim.explodeCurrent - step);
      }
      applyExplodeFactor(sim.explodeCurrent);
    }

    // Button spring return
    buttonCaps.forEach((cap) => {
      if (cap && cap.userData.pressAnim > 0) {
        cap.userData.pressAnim = Math.max(0, cap.userData.pressAnim - 0.12);
        cap.position.y = cap.userData.baseY - cap.userData.pressAnim * 0.14;
      }
    });

    // Step shake decay + physical Pitch/Roll orientation
    let shakeX = 0, shakeY = 0;
    if (sim.shakeEnergy > 0.01) {
      shakeX = Math.sin(now * 0.06) * sim.shakeEnergy * 0.15;
      shakeY = Math.abs(Math.cos(now * 0.06)) * sim.shakeEnergy * 0.25;
      sim.shakeEnergy *= 0.88;
    } else {
      sim.shakeEnergy = 0;
    }

    gadgetRoot.rotation.x = THREE.MathUtils.degToRad(sim.pitch) + shakeX * 0.2;
    gadgetRoot.rotation.z = THREE.MathUtils.degToRad(-sim.roll);
    gadgetRoot.position.y = 1.1 + shakeY;

    if (now - lastOledRender >= 120) {
      lastOledRender = now;
      renderOledScreen();
    }

    controls.update();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);

  // ---------- Tabs Switching & Intro CTAs ----------
  function switchTab(tabId) {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
    const targetBtn = document.querySelector(`.tab-btn[data-tab="${tabId}"]`);
    if (targetBtn) targetBtn.classList.add("active");
    document.getElementById(tabId).classList.add("active");
    if (tabId === "tab-3d") resizeRenderer();
  }

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("btn-launch-blast").addEventListener("click", () => {
    switchTab("tab-3d");
    setShellMode("xray");
    sim.explodeCurrent = 0;
    triggerBlast(1);
  });

  document.getElementById("btn-open-solid-3d").addEventListener("click", () => {
    switchTab("tab-3d");
    setShellMode("solid");
    triggerBlast(0);
  });

  document.getElementById("btn-open-circuit").addEventListener("click", () => {
    switchTab("tab-circuit");
  });

  // ---------- Interactive Circuit Diagram Tab ----------
  const CIRCUIT_DETAILS = {
    esp32: {
      title: "ESP32 DevKit MCU",
      pins: ["I2C: GPIO21/22", "Buttons: 32,33,27,14,13", "DIP: 4,16,17,18,19,23,5,25"],
      text: "Central controller powered via USB 5V→3.3V regulator. Provides internal INPUT_PULLUP on all 13 user inputs."
    },
    oled: {
      title: "SSD1306 OLED (0x3C)",
      pins: ["VCC → 3V3", "GND → GND", "SDA → GPIO21", "SCL → GPIO22"],
      text: "128×64 pixel I²C display initialized with SSD1306_SWITCHCAPVCC at 0x3C."
    },
    adxl: {
      title: "ADXL345 Accelerometer (0x53)",
      pins: ["VCC → 3V3", "CS → 3V3", "SDO/AD0 → GND", "SDA → GPIO21", "SCL → GPIO22"],
      text: "I²C mode requires CS pulled HIGH (3.3V). Grounding SDO/AD0 selects address 0x53. Range set to ±16g."
    },
    buttons: {
      title: "5× Tactile Pushbuttons",
      pins: ["UP: 32", "DOWN: 33", "LEFT: 27", "RIGHT: 14", "SEL: 13"],
      text: "Each switch sits between its GPIO and GND. Configured as INPUT_PULLUP so pressed = LOW."
    },
    dip: {
      title: "8-Channel DIP Switch",
      pins: ["1: 4", "2: 16", "3: 17", "4: 18", "5: 19", "6: 23", "7: 5", "8: 25"],
      text: "Common rail wired to GND. Switch ON pulls GPIO LOW, mapped to bit (1 << i) in readDipMask()."
    }
  };

  document.getElementById("circuit-svg-host").innerHTML = `
  <svg viewBox="0 0 1160 760" width="1160" height="760" xmlns="http://www.w3.org/2000/svg">
    <rect width="1160" height="760" fill="#0f172a"/>
    <text x="36" y="40" fill="#f8fafc" font-size="20" font-weight="700">Interactive Circuit Schematic — Click any module to inspect</text>
    <text x="36" y="62" fill="#94a3b8" font-size="13">I²C Bus @ 100 kHz (GPIO21 SDA / GPIO22 SCL) | Active-LOW INPUT_PULLUP Controls</text>

    <path d="M440 155 H280 V115 H820" fill="none" stroke="#ef4444" stroke-width="2.5"/>
    <path d="M440 185 H260 V710 H1090" fill="none" stroke="#64748b" stroke-width="2.5"/>
    <path d="M700 175 H790 V140 H840" fill="none" stroke="#22c55e" stroke-width="2.5"/>
    <path d="M790 175 V330 H840" fill="none" stroke="#22c55e" stroke-width="2.5"/>
    <path d="M700 205 H810 V165 H840" fill="none" stroke="#eab308" stroke-width="2.5"/>
    <path d="M810 205 V355 H840" fill="none" stroke="#eab308" stroke-width="2.5"/>

    <g fill="none" stroke="#38bdf8" stroke-width="2">
      <path d="M440 260 H340 V290 H275"/>
      <path d="M440 295 H355 V326 H275"/>
      <path d="M440 330 H370 V362 H275"/>
      <path d="M440 365 H385 V398 H275"/>
      <path d="M440 400 H400 V434 H275"/>
    </g>
    <path d="M160 480 V710" fill="none" stroke="#64748b" stroke-width="2.5"/>

    <g fill="none" stroke="#f97316" stroke-width="1.8">
      <path d="M700 285 H760 V540 H840"/>
      <path d="M700 320 H752 V560 H840"/>
      <path d="M700 355 H744 V580 H840"/>
      <path d="M700 390 H736 V600 H840"/>
      <path d="M700 425 H728 V620 H840"/>
      <path d="M700 460 H720 V640 H840"/>
      <path d="M700 495 H712 V660 H840"/>
      <path d="M700 530 H704 V680 H840"/>
    </g>
    <path d="M1040 695 V710" fill="none" stroke="#64748b" stroke-width="2.5"/>

    <g class="interactive-node" data-cnode="esp32" transform="translate(440, 120)">
      <rect width="260" height="535" rx="12" fill="#1e293b" stroke="#38bdf8" stroke-width="2.5"/>
      <rect x="45" y="20" width="170" height="62" rx="6" fill="#334155" stroke="#94a3b8"/>
      <text x="130" y="48" text-anchor="middle" fill="#f8fafc" font-size="15" font-weight="700">ESP-WROOM-32</text>
      <text x="130" y="68" text-anchor="middle" fill="#94a3b8" font-size="11">ESP32 DevKit</text>
      <g font-size="12" fill="#e2e8f0">
        <circle cx="0" cy="35" r="5" fill="#ef4444"/><text x="12" y="39">3V3</text>
        <circle cx="0" cy="65" r="5" fill="#64748b"/><text x="12" y="69">GND</text>
        <circle cx="0" cy="140" r="5" fill="#38bdf8"/><text x="12" y="144">GPIO32 — BTN_UP</text>
        <circle cx="0" cy="175" r="5" fill="#38bdf8"/><text x="12" y="179">GPIO33 — BTN_DOWN</text>
        <circle cx="0" cy="210" r="5" fill="#38bdf8"/><text x="12" y="214">GPIO27 — BTN_LEFT</text>
        <circle cx="0" cy="245" r="5" fill="#38bdf8"/><text x="12" y="249">GPIO14 — BTN_RIGHT</text>
        <circle cx="0" cy="280" r="5" fill="#38bdf8"/><text x="12" y="284">GPIO13 — BTN_SEL</text>
      </g>
      <g font-size="12" fill="#e2e8f0" text-anchor="end">
        <circle cx="260" cy="55" r="5" fill="#22c55e"/><text x="248" y="59">GPIO21 — SDA</text>
        <circle cx="260" cy="85" r="5" fill="#eab308"/><text x="248" y="89">GPIO22 — SCL</text>
        <circle cx="260" cy="165" r="5" fill="#f97316"/><text x="248" y="169">GPIO4 — DIP 1</text>
        <circle cx="260" cy="200" r="5" fill="#f97316"/><text x="248" y="204">GPIO16 — DIP 2</text>
        <circle cx="260" cy="235" r="5" fill="#f97316"/><text x="248" y="239">GPIO17 — DIP 3</text>
        <circle cx="260" cy="270" r="5" fill="#f97316"/><text x="248" y="274">GPIO18 — DIP 4</text>
        <circle cx="260" cy="305" r="5" fill="#f97316"/><text x="248" y="309">GPIO19 — DIP 5</text>
        <circle cx="260" cy="340" r="5" fill="#f97316"/><text x="248" y="344">GPIO23 — DIP 6</text>
        <circle cx="260" cy="375" r="5" fill="#f97316"/><text x="248" y="379">GPIO5 — DIP 7</text>
        <circle cx="260" cy="410" r="5" fill="#f97316"/><text x="248" y="414">GPIO25 — DIP 8</text>
      </g>
    </g>

    <g class="interactive-node" data-cnode="oled" transform="translate(840, 95)">
      <rect width="265" height="160" rx="10" fill="#0c192c" stroke="#60a5fa" stroke-width="2"/>
      <text x="132" y="24" text-anchor="middle" fill="#93c5fd" font-size="14" font-weight="700">SSD1306 OLED (0x3C)</text>
      <text x="132" y="42" text-anchor="middle" fill="#64748b" font-size="11">128×64 I²C Display</text>
      <g font-size="11" fill="#e2e8f0">
        <circle cx="0" cy="20" r="4" fill="#ef4444"/><text x="12" y="24">VCC (3.3V)</text>
        <circle cx="0" cy="45" r="4" fill="#22c55e"/><text x="12" y="49">SDA (GPIO21)</text>
        <circle cx="0" cy="70" r="4" fill="#eab308"/><text x="12" y="74">SCL (GPIO22)</text>
        <circle cx="0" cy="95" r="4" fill="#64748b"/><text x="12" y="99">GND</text>
      </g>
    </g>

    <g class="interactive-node" data-cnode="adxl" transform="translate(840, 285)">
      <rect width="265" height="170" rx="10" fill="#0f2942" stroke="#34d399" stroke-width="2"/>
      <text x="132" y="24" text-anchor="middle" fill="#6ee7b7" font-size="14" font-weight="700">ADXL345 (0x53)</text>
      <text x="132" y="42" text-anchor="middle" fill="#94a3b8" font-size="11">3-Axis Accel (±16g)</text>
      <g font-size="11" fill="#e2e8f0">
        <circle cx="0" cy="25" r="4" fill="#ef4444"/><text x="12" y="29">VCC (3.3V)</text>
        <circle cx="0" cy="45" r="4" fill="#22c55e"/><text x="12" y="49">SDA</text>
        <circle cx="0" cy="70" r="4" fill="#eab308"/><text x="12" y="74">SCL</text>
        <circle cx="0" cy="100" r="4" fill="#ef4444"/><text x="12" y="104">CS → 3.3V (I²C)</text>
        <circle cx="0" cy="125" r="4" fill="#64748b"/><text x="12" y="129">SDO/AD0 → GND</text>
      </g>
    </g>

    <g class="interactive-node" data-cnode="buttons" transform="translate(45, 220)">
      <rect width="230" height="260" rx="10" fill="#1e293b" stroke="#38bdf8" stroke-width="2"/>
      <text x="115" y="26" text-anchor="middle" fill="#7dd3fc" font-size="14" font-weight="700">5× Pushbuttons</text>
      <text x="115" y="44" text-anchor="middle" fill="#94a3b8" font-size="11">Active LOW → GND</text>
      <g font-size="12" fill="#e2e8f0">
        <text x="20" y="76">BTN_UP (GPIO32)</text>
        <text x="20" y="112">BTN_DOWN (GPIO33)</text>
        <text x="20" y="148">BTN_LEFT (GPIO27)</text>
        <text x="20" y="184">BTN_RIGHT (GPIO14)</text>
        <text x="20" y="220">BTN_SEL (GPIO13)</text>
      </g>
    </g>

    <g class="interactive-node" data-cnode="dip" transform="translate(840, 480)">
      <rect width="265" height="215" rx="10" fill="#3b0d14" stroke="#fb923c" stroke-width="2"/>
      <text x="132" y="24" text-anchor="middle" fill="#fdba74" font-size="14" font-weight="700">8-Ch DIP Switch</text>
      <text x="132" y="42" text-anchor="middle" fill="#fca5a5" font-size="11">ON = LOW (GND)</text>
      <g font-size="11" fill="#fde68a">
        <text x="16" y="64">SW1 ← GPIO4</text>
        <text x="16" y="84">SW2 ← GPIO16</text>
        <text x="16" y="104">SW3 ← GPIO17</text>
        <text x="16" y="124">SW4 ← GPIO18</text>
        <text x="16" y="144">SW5 ← GPIO19</text>
        <text x="16" y="164">SW6 ← GPIO23</text>
        <text x="16" y="184">SW7 ← GPIO5</text>
        <text x="16" y="204">SW8 ← GPIO25</text>
      </g>
    </g>
  </svg>`;

  document.querySelectorAll("[data-cnode]").forEach((node) => {
    node.addEventListener("click", () => {
      document.querySelectorAll("[data-cnode]").forEach((n) => n.classList.remove("selected-node"));
      node.classList.add("selected-node");
      const info = CIRCUIT_DETAILS[node.dataset.cnode];
      if (!info) return;
      document.getElementById("circuit-inspector").innerHTML = `
        <div class="title">${info.title}</div>
        <div style="margin:6px 0">${info.pins.map((p) => `<span class="pin-tag">${p}</span>`).join("")}</div>
        <p style="margin:6px 0 0">${info.text}</p>
      `;
    });
  });

  // ---------- Interactive Flowchart Tab ----------
  const FLOW_DETAILS = {
    "flow-setup": {
      title: "setup() Initialization",
      text: "Starts Serial (115200), enables INPUT_PULLUP on 5 buttons + 8 DIP switches, initializes Wire(21,22,100kHz), SSD1306 (0x3C), ADXL345 (±16g), loads NVS 'steps', and displays 800 ms splash."
    },
    "flow-debounce": {
      title: "updateButtons() — 40 ms Debounce",
      text: "Polls all 5 button GPIOs non-blockingly. Transitions are accepted once raw state remains stable for DEBOUNCE_MS (40 ms)."
    },
    "flow-select": {
      title: "SELECT Button Handler (GPIO13)",
      text: "In MODE_POMODORO, toggles pomRunning and sets pomStart = millis(). In all other modes, advances currentMode = (currentMode + 1) % MODE_COUNT."
    },
    "flow-updown": {
      title: "UP / DOWN Handler (GPIO32 / GPIO33)",
      text: "Active in MODE_STEPS: UP increments stepCount and writes to Preferences; DOWN decrements stepCount (if > 0) and saves to NVS."
    },
    "flow-steps": {
      title: "detectSteps() — Pedometer DSP",
      text: "Computes mag = sqrt(ax²+ay²+az²) and delta = |mag - 9.81|. Increments stepCount when delta > 1.8 and 300 ms passed; resets hysteresis below 0.55 × 1.8. Saves NVS every 20 steps."
    },
    "flow-mode-0": { title: "MODE_HOME — showHome()", text: "Formats millis()/1000 into HH:MM:SS uptime clock and renders prompt 'Press SELECT for menu'." },
    "flow-mode-1": { title: "MODE_STEPS — showSteps()", text: "Displays stepCount in large text plus UP/DOWN manual adjustment hint." },
    "flow-mode-2": { title: "MODE_TILT — showTilt()", text: "Computes pitch & roll via atan2 and plots a spirit-level bubble inside an 18px-radius circle." },
    "flow-mode-3": { title: "MODE_POMODORO — showPomodoro()", text: "Shows 25:00 idle screen or live MM:SS countdown while pomRunning is true." },
    "flow-mode-4": { title: "MODE_SETTINGS — showSettings()", text: "Calls readDipMask() and displays DIP mask: 0xXX alongside individual 1:x..8:x states." }
  };

  document.getElementById("flowchart-svg-host").innerHTML = `
  <svg viewBox="0 0 1040 820" width="1040" height="820" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <marker id="f-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8"/>
      </marker>
    </defs>
    <rect width="1040" height="820" fill="#0f172a"/>
    <text x="36" y="38" fill="#f8fafc" font-size="20" font-weight="700">Interactive Firmware Flowchart — Click any stage</text>
    <text x="36" y="60" fill="#94a3b8" font-size="13">Active mode in the 3D simulator is highlighted in green</text>

    <g class="interactive-node" data-fnode="flow-setup" transform="translate(40, 95)">
      <rect width="260" height="220" rx="10" fill="#1e293b" stroke="#38bdf8" stroke-width="2"/>
      <text x="130" y="32" text-anchor="middle" fill="#38bdf8" font-size="14" font-weight="700">setup()</text>
      <text x="130" y="62" text-anchor="middle" fill="#e2e8f0" font-size="12">Serial 115200 + INPUT_PULLUP</text>
      <text x="130" y="88" text-anchor="middle" fill="#e2e8f0" font-size="12">Wire.begin(21, 22, 100kHz)</text>
      <text x="130" y="114" text-anchor="middle" fill="#e2e8f0" font-size="12">Init SSD1306 (0x3C)</text>
      <text x="130" y="140" text-anchor="middle" fill="#e2e8f0" font-size="12">Init ADXL345 (±16g)</text>
      <text x="130" y="166" text-anchor="middle" fill="#c084fc" font-size="12">prefs.begin("sawg")</text>
      <text x="130" y="194" text-anchor="middle" fill="#94a3b8" font-size="11">Splash Screen (800 ms)</text>
    </g>

    <path d="M300 205 H370 V140 H415" fill="none" stroke="#38bdf8" stroke-width="2.5" marker-end="url(#f-arr)"/>

    <g id="flow-debounce" class="interactive-node" data-fnode="flow-debounce" transform="translate(420, 100)">
      <rect width="280" height="62" rx="8" fill="#1e293b" stroke="#34d399" stroke-width="2"/>
      <text x="140" y="26" text-anchor="middle" fill="#f8fafc" font-size="13" font-weight="700">updateButtons()</text>
      <text x="140" y="46" text-anchor="middle" fill="#94a3b8" font-size="11">40 ms debounce across 5 buttons</text>
    </g>
    <line x1="560" y1="162" x2="560" y2="198" stroke="#94a3b8" stroke-width="2" marker-end="url(#f-arr)"/>

    <g id="flow-select" class="interactive-node" data-fnode="flow-select" transform="translate(420, 200)">
      <rect width="280" height="72" rx="8" fill="#1e293b" stroke="#38bdf8" stroke-width="2"/>
      <text x="140" y="25" text-anchor="middle" fill="#f8fafc" font-size="13" font-weight="700">SELECT (GPIO13) Event</text>
      <text x="140" y="45" text-anchor="middle" fill="#c084fc" font-size="11">POMODORO: toggle pomRunning</text>
      <text x="140" y="61" text-anchor="middle" fill="#94a3b8" font-size="11">Other: currentMode = (mode + 1) % 5</text>
    </g>
    <line x1="560" y1="272" x2="560" y2="308" stroke="#94a3b8" stroke-width="2" marker-end="url(#f-arr)"/>

    <g id="flow-updown" class="interactive-node" data-fnode="flow-updown" transform="translate(420, 310)">
      <rect width="280" height="64" rx="8" fill="#1e293b" stroke="#f59e0b" stroke-width="2"/>
      <text x="140" y="26" text-anchor="middle" fill="#f8fafc" font-size="13" font-weight="700">UP / DOWN (GPIO32 / 33)</text>
      <text x="140" y="46" text-anchor="middle" fill="#94a3b8" font-size="11">If MODE_STEPS: stepCount ± 1 &amp; NVS save</text>
    </g>
    <line x1="560" y1="374" x2="560" y2="412" stroke="#94a3b8" stroke-width="2" marker-end="url(#f-arr)"/>

    <g id="flow-steps" class="interactive-node" data-fnode="flow-steps" transform="translate(360, 414)">
      <rect width="400" height="80" rx="8" fill="#1e293b" stroke="#22c55e" stroke-width="2"/>
      <text x="200" y="26" text-anchor="middle" fill="#6ee7b7" font-size="13" font-weight="700">Every 120 ms → detectSteps()</text>
      <text x="200" y="46" text-anchor="middle" fill="#e2e8f0" font-size="11">|mag - 9.81| &gt; 1.8 m/s² (300ms debounce, 0.55× reset)</text>
      <text x="200" y="64" text-anchor="middle" fill="#94a3b8" font-size="11">Saves to NVS every 20 steps</text>
    </g>
    <line x1="560" y1="494" x2="560" y2="534" stroke="#94a3b8" stroke-width="2" marker-end="url(#f-arr)"/>

    <g transform="translate(80, 538)">
      <g id="flow-mode-0" class="interactive-node" data-fnode="flow-mode-0" transform="translate(0,0)">
        <rect width="165" height="105" rx="8" fill="#1e293b" stroke="#38bdf8" stroke-width="2"/>
        <text x="82" y="26" text-anchor="middle" fill="#38bdf8" font-size="12" font-weight="700">0: MODE_HOME</text>
        <text x="82" y="52" text-anchor="middle" fill="#e2e8f0" font-size="12">HH:MM:SS</text>
        <text x="82" y="76" text-anchor="middle" fill="#94a3b8" font-size="11">showHome()</text>
      </g>
      <g id="flow-mode-1" class="interactive-node" data-fnode="flow-mode-1" transform="translate(182,0)">
        <rect width="165" height="105" rx="8" fill="#1e293b" stroke="#22c55e" stroke-width="2"/>
        <text x="82" y="26" text-anchor="middle" fill="#22c55e" font-size="12" font-weight="700">1: MODE_STEPS</text>
        <text x="82" y="52" text-anchor="middle" fill="#e2e8f0" font-size="12">Step Counter</text>
        <text x="82" y="76" text-anchor="middle" fill="#94a3b8" font-size="11">showSteps()</text>
      </g>
      <g id="flow-mode-2" class="interactive-node" data-fnode="flow-mode-2" transform="translate(364,0)">
        <rect width="165" height="105" rx="8" fill="#1e293b" stroke="#eab308" stroke-width="2"/>
        <text x="82" y="26" text-anchor="middle" fill="#eab308" font-size="12" font-weight="700">2: MODE_TILT</text>
        <text x="82" y="52" text-anchor="middle" fill="#e2e8f0" font-size="12">Spirit Level</text>
        <text x="82" y="76" text-anchor="middle" fill="#94a3b8" font-size="11">showTilt()</text>
      </g>
      <g id="flow-mode-3" class="interactive-node" data-fnode="flow-mode-3" transform="translate(546,0)">
        <rect width="165" height="105" rx="8" fill="#1e293b" stroke="#a855f7" stroke-width="2"/>
        <text x="82" y="26" text-anchor="middle" fill="#c084fc" font-size="12" font-weight="700">3: POMODORO</text>
        <text x="82" y="52" text-anchor="middle" fill="#e2e8f0" font-size="12">25:00 Timer</text>
        <text x="82" y="76" text-anchor="middle" fill="#94a3b8" font-size="11">showPomodoro()</text>
      </g>
      <g id="flow-mode-4" class="interactive-node" data-fnode="flow-mode-4" transform="translate(728,0)">
        <rect width="165" height="105" rx="8" fill="#1e293b" stroke="#f97316" stroke-width="2"/>
        <text x="82" y="26" text-anchor="middle" fill="#fb923c" font-size="12" font-weight="700">4: SETTINGS</text>
        <text x="82" y="52" text-anchor="middle" fill="#e2e8f0" font-size="12">8-bit DIP Mask</text>
        <text x="82" y="76" text-anchor="middle" fill="#94a3b8" font-size="11">showSettings()</text>
      </g>
    </g>

    <path d="M560 643 V720 H990 V131 H704" fill="none" stroke="#34d399" stroke-width="2" marker-end="url(#f-arr)"/>
    <text x="775" y="742" fill="#34d399" font-size="12" text-anchor="middle">Repeat non-blocking loop()</text>
  </svg>`;

  document.querySelectorAll("[data-fnode]").forEach((node) => {
    node.addEventListener("click", () => {
      document.querySelectorAll("[data-fnode]").forEach((n) => n.classList.remove("selected-node"));
      node.classList.add("selected-node");
      const info = FLOW_DETAILS[node.dataset.fnode];
      if (!info) return;
      document.getElementById("flowchart-inspector").innerHTML = `
        <div class="title">${info.title}</div>
        <p style="margin:6px 0 0">${info.text}</p>
      `;
    });
  });

  function updateFlowchartActiveNodes() {
    for (let i = 0; i < 5; i++) {
      const el = document.getElementById(`flow-mode-${i}`);
      if (el) el.classList.toggle("flow-active", sim.mode === i);
    }
  }

  let flashTimer = null;
  function flashFlow(id) {
    ["flow-select", "flow-updown", "flow-steps"].forEach((k) => {
      const el = document.getElementById(k);
      if (el) el.classList.remove("flow-active");
    });
    const target = document.getElementById(id);
    if (target) {
      target.classList.add("flow-active");
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => target.classList.remove("flow-active"), 900);
    }
  }

  // Initial sync
  setShellMode("xray");
  applyExplodeFactor(0);
  syncUiControls();
  renderOledScreen();
})();
