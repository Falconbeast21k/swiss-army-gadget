/* Swiss-Army Gadget (PRO) - v1
   ESP32 + ADXL345 + SSD1306 OLED + 5 buttons + 8 DIP switches

   Wiring notes (must match):
   SDA  = GPIO21
   SCL  = GPIO22
   ADXL345: CS -> 3.3V, SDO/AD0 -> GND
   Buttons -> other pin -> GND (use INPUT_PULLUP)
*/

#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_ADXL345_U.h>
#include <Preferences.h>

// ---------- CONFIG ----------
#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_ADDR 0x3C

// I2C pins
#define I2C_SDA 21
#define I2C_SCL 22

// Buttons (active LOW -> use INPUT_PULLUP)
#define BTN_UP    32
#define BTN_DOWN  33
#define BTN_LEFT  27
#define BTN_RIGHT 14
#define BTN_SEL   13

// DIP switches (active LOW when ON)
const int dipPins[8] = {4, 16, 17, 18, 19, 23, 5, 25};

// ADXL345 instance
Adafruit_ADXL345_Unified accel = Adafruit_ADXL345_Unified(12345);

// OLED instance
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);

// Preferences for storing data
Preferences prefs;

// ---------- UI / Modes ----------
enum Mode { MODE_HOME=0, MODE_STEPS, MODE_TILT, MODE_POMODORO, MODE_SETTINGS, MODE_COUNT };
Mode currentMode = MODE_HOME;

// ---------- Timing ----------
unsigned long lastMillis = 0;
const unsigned long UI_UPDATE_MS = 120;

// ---------- Step counter ----------
volatile long stepCount = 0;
bool stepActive = false;
unsigned long lastStepMillis = 0;
const unsigned long STEP_DEBOUNCE_MS = 300; // tune
float STEP_THRESHOLD = 1.8; // acceleration magnitude threshold (tune by testing)

// ---------- Pomodoro ----------
bool pomRunning = false;
unsigned long pomStart = 0;
unsigned long pomDuration = 25UL * 60UL * 1000UL; // 25 minutes

// ---------- Button debounce ----------
struct BtnState {
  int pin;
  bool state;          // current stable state
  bool lastRead;       // last raw read
  unsigned long lastDebounceTime;
};
BtnState buttons[] = {
  {BTN_UP, HIGH, HIGH, 0},
  {BTN_DOWN, HIGH, HIGH, 0},
  {BTN_LEFT, HIGH, HIGH, 0},
  {BTN_RIGHT, HIGH, HIGH, 0},
  {BTN_SEL, HIGH, HIGH, 0}
};
const int NUM_BUTTONS = sizeof(buttons)/sizeof(buttons[0]);
const unsigned long DEBOUNCE_MS = 40;

// ---------- Helpers ----------
void drawHeader(const char *title) {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0,0);
  display.print(title);
  display.drawFastHLine(0, 10, SCREEN_WIDTH, SSD1306_WHITE);
}

// Read DIP switches into an 8-bit mask (1 if ON)
uint8_t readDipMask() {
  uint8_t mask = 0;
  for (int i=0;i<8;i++) {
    int v = digitalRead(dipPins[i]);
    if (v == LOW) mask |= (1<<i); // switch ON -> LOW
  }
  return mask;
}

// Non-blocking button update + event detection
bool buttonPressed(int btnIndex) {
  // returns true only once when a stable transition HIGH->LOW occurs
  return (buttons[btnIndex].state==LOW && buttons[btnIndex].lastDebounceTime == 0);
}

void updateButtons() {
  unsigned long now = millis();
  for (int i=0;i<NUM_BUTTONS;i++) {
    bool raw = digitalRead(buttons[i].pin);
    if (raw != buttons[i].lastRead) {
      // reset debounce timer
      buttons[i].lastDebounceTime = now;
      buttons[i].lastRead = raw;
    } else {
      // stable for DEBOUNCE_MS?
      if (buttons[i].lastDebounceTime != 0 && (now - buttons[i].lastDebounceTime) > DEBOUNCE_MS) {
        // update stable state
        bool newStable = raw;
        if (newStable != buttons[i].state) {
          // state changed
          buttons[i].state = newStable;
          // mark event timestamp by zeroing lastDebounceTime for detection
          // We'll set it to 0 to indicate event unread; caller should clear it.
          // But to avoid confusion, we store timestamp then clear after reading in buttonPressed.
          // For simpler logic: set lastDebounceTime to 0 to indicate a new stable edge occurred.
          buttons[i].lastDebounceTime = 0;
        } else {
          // nothing new: mark lastDebounceTime to zero to show no unread event
          buttons[i].lastDebounceTime = 0;
        }
      }
    }
  }
}

// Poll one-shot button event (HIGH->LOW)
bool consumedButtonEvent(int idx) {
  // if stable state is LOW and lastDebounceTime==0 indicates a new stable state (we use this mechanic)
  if (buttons[idx].state == LOW && buttons[idx].lastDebounceTime == 0) {
    // consume it by setting lastDebounceTime to 1 (non-zero)
    buttons[idx].lastDebounceTime = 1;
    return true;
  }
  return false;
}

// Step detection routine (called in loop periodically)
void detectSteps() {
  sensors_event_t event;
  accel.getEvent(&event);

  // compute approximate magnitude (use abs sum to save sqrt)
  float ax = event.acceleration.x;
  float ay = event.acceleration.y;
  float az = event.acceleration.z;

  // Use RMS magnitude
  float mag = sqrt(ax*ax + ay*ay + az*az);

  unsigned long now = millis();
  // Gravity ~9.81 m/s2; you're interested in changes from baseline - so compute delta
  // For a quick method, compare mag to expected g and threshold
  float g = 9.81;
  float delta = fabs(mag - g);

  if (delta > STEP_THRESHOLD && !stepActive && (now - lastStepMillis > STEP_DEBOUNCE_MS)) {
    stepCount++;
    stepActive = true;
    lastStepMillis = now;
    // optional: save to prefs occasionally
    if ((stepCount % 20) == 0) prefs.putLong("steps", stepCount);
  }
  if (delta < (STEP_THRESHOLD * 0.55)) {
    // reset active when below smaller fraction
    stepActive = false;
  }
}

// ---------- Mode screens ----------
void showHome() {
  drawHeader("HOME - CLOCK");
  display.setTextSize(2);
  unsigned long s = (millis()/1000);
  unsigned int hh = (s/3600)%24;
  unsigned int mm = (s/60)%60;
  unsigned int ss = s%60;
  char buf[16];
  sprintf(buf, "%02u:%02u:%02u", hh, mm, ss);
  int16_t x = (SCREEN_WIDTH - (6*strlen(buf))) / 2; // approx; textSize=2 width ~6 per char
  display.setCursor(16,22);
  display.print(buf);
  display.setTextSize(1);
  display.setCursor(0, 54);
  display.print("Press SELECT for menu");
  display.display();
}

void showSteps() {
  drawHeader("STEPS");
  display.setTextSize(2);
  display.setCursor(10, 20);
  display.print(stepCount);
  display.setTextSize(1);
  display.setCursor(0, 54);
  display.print("UP/DOWN to reset+/- (hold SELECT reset)");
  display.display();
}

void showTilt() {
  drawHeader("TILT / LEVEL");
  sensors_event_t event;
  accel.getEvent(&event);
  // convert accel to angles (approx)
  float ax = event.acceleration.x;
  float ay = event.acceleration.y;
  float az = event.acceleration.z;
  // compute pitch & roll approx (degrees)
  float pitch = atan2(ax, sqrt(ay*ay + az*az)) * 57.2957795;
  float roll  = atan2(ay, sqrt(ax*ax + az*az)) * 57.2957795;

  display.setTextSize(1);
  display.setCursor(0, 18);
  display.printf("Pitch: %.1f deg\n", pitch);
  display.setCursor(0, 32);
  display.printf("Roll : %.1f deg\n", roll);

  // bubble display
  int cx = SCREEN_WIDTH/2;
  int cy = 48;
  int radius = 18;
  int posx = cx + (int)constrain((pitch/30.0)*radius, -radius, radius);
  int posy = cy + (int)constrain((roll/30.0)*radius, -radius, radius);
  display.drawCircle(cx, cy, radius, SSD1306_WHITE);
  display.fillCircle(posx, posy, 3, SSD1306_WHITE);
  display.display();
}

void showPomodoro() {
  drawHeader("POMODORO");
  display.setTextSize(1);
  display.setCursor(0, 14);
  if (!pomRunning) {
    display.setTextSize(2);
    display.setCursor(18, 20);
    display.print("25:00");
    display.setTextSize(1);
    display.setCursor(0, 54);
    display.print("Press SELECT to start");
  } else {
    unsigned long elapsed = millis() - pomStart;
    if (elapsed >= pomDuration) {
      pomRunning = false;
      // beep? not implemented
    }
    unsigned long rem = (pomDuration - elapsed) / 1000;
    int mins = rem / 60;
    int secs = rem % 60;
    char buf[8];
    sprintf(buf, "%02d:%02d", mins, secs);
    display.setTextSize(3);
    display.setCursor(25, 18);
    display.print(buf);
    display.setTextSize(1);
    display.setCursor(0, 54);
    display.print("SELECT: start/stop");
  }
  display.display();
}

void showSettings() {
  drawHeader("SETTINGS (DIP)");
  uint8_t mask = readDipMask();
  display.setTextSize(1);
  display.setCursor(0, 14);
  display.printf("DIP mask: 0x%02X", mask);
  display.setCursor(0, 30);
  for (int i=0;i<8;i++) {
    display.printf("%d:%d ", i+1, ((mask>>i)&1));
  }
  display.display();
}

// ---------- Setup ----------
void setupAccel() {
  if (!accel.begin()) {
    Serial.println("No ADXL345 detected. Check wiring.");
    // continue but will show zeros
  } else {
    accel.setRange(ADXL345_RANGE_16_G); // or 4G/8G tune
    Serial.println("ADXL345 init ok");
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);

  // Pins
  pinMode(BTN_UP, INPUT_PULLUP);
  pinMode(BTN_DOWN, INPUT_PULLUP);
  pinMode(BTN_LEFT, INPUT_PULLUP);
  pinMode(BTN_RIGHT, INPUT_PULLUP);
  pinMode(BTN_SEL, INPUT_PULLUP);

  for (int i=0;i<8;i++) pinMode(dipPins[i], INPUT_PULLUP);

  Wire.begin(I2C_SDA, I2C_SCL, 100000);

  // OLED init
  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {
    Serial.println(F("SSD1306 allocation failed"));
    // don't hang; allow serial debug
  }
  display.clearDisplay();
  display.display();

  // ADXL345
  setupAccel();

  // load stored steps
  prefs.begin("sawg", false);
  stepCount = prefs.getLong("steps", 0);

  // splash
  display.clearDisplay();
  display.setTextSize(1);
  display.setCursor(0, 20);
  display.print("Swiss-Army Gadget v1");
  display.setCursor(0, 36);
  display.print("Booting...");
  display.display();
  delay(800);

  lastMillis = millis();
}

// ---------- Loop ----------
void loop() {
  unsigned long now = millis();

  // update button states
  updateButtons();

  // handle consumed button events (one-shot)
  if (consumedButtonEvent(4)) { // SELECT pressed
    // cycle mode or trigger action
    if (currentMode == MODE_POMODORO) {
      // toggle pomodoro
      pomRunning = !pomRunning;
      if (pomRunning) pomStart = millis();
    } else {
      currentMode = Mode((currentMode + 1) % MODE_COUNT);
    }
  }

  // navigation buttons for Settings / increments
  if (consumedButtonEvent(0)) { // UP
    if (currentMode==MODE_STEPS) {
      stepCount++;
      prefs.putLong("steps", stepCount);
    } else if (currentMode==MODE_SETTINGS) {
      // do nothing for now
    }
  }
  if (consumedButtonEvent(1)) { // DOWN
    if (currentMode==MODE_STEPS && stepCount>0) {
      stepCount--;
      prefs.putLong("steps", stepCount);
    }
  }
  if (consumedButtonEvent(2)) { // LEFT
    // future use
  }
  if (consumedButtonEvent(3)) { // RIGHT
    // future use
  }

  // Periodic sensor work
  if (now - lastMillis >= UI_UPDATE_MS) {
    lastMillis = now;

    // read ADXL for step detection and tilt when needed
    detectSteps();

    // draw current screen
    switch (currentMode) {
      case MODE_HOME:    showHome(); break;
      case MODE_STEPS:   showSteps(); break;
      case MODE_TILT:    showTilt(); break;
      case MODE_POMODORO: showPomodoro(); break;
      case MODE_SETTINGS: showSettings(); break;
      default: showHome(); break;
    }
  }
}
