# Circuit & Wiring Documentation — Swiss-Army Gadget (PRO) v1

## 1. Electrical Block Diagram

```mermaid
flowchart LR
    subgraph PWR["Power Distribution"]
        V33["ESP32 3V3 Pin (3.3V)"]
        GND["ESP32 GND Pin"]
    end

    subgraph MCU["ESP32 DevKit"]
        I2C["I²C Bus<br/>GPIO21 (SDA)<br/>GPIO22 (SCL)"]
        BTNS["Button GPIOs (INPUT_PULLUP)<br/>32, 33, 27, 14, 13"]
        DIPS["DIP GPIOs (INPUT_PULLUP)<br/>4, 16, 17, 18, 19, 23, 5, 25"]
    end

    subgraph OLED["SSD1306 128×64 OLED (0x3C)"]
        OLED_PINS["VCC, GND, SDA, SCL"]
    end

    subgraph ACCEL["ADXL345 Breakout (0x53)"]
        ACCEL_PINS["VCC, GND, SDA, SCL, CS, SDO/AD0"]
    end

    subgraph INPUTS["User Controls (Active LOW)"]
        SW5["5× Pushbuttons<br/>UP, DOWN, LEFT, RIGHT, SEL"]
        SW8["8-Ch DIP Switch<br/>SW1..SW8"]
    end

    V33 --> OLED_PINS
    V33 --> ACCEL_PINS
    V33 -- "CS = HIGH (I²C Mode)" --> ACCEL_PINS
    GND --> OLED_PINS
    GND --> ACCEL_PINS
    GND -- "SDO/AD0 = LOW (0x53)" --> ACCEL_PINS

    I2C <--> OLED_PINS
    I2C <--> ACCEL_PINS

    BTNS --- SW5 --- GND
    DIPS --- SW8 --- GND
```

---

## 2. Complete Pin-to-Pin Wiring Table

### Power & I²C Peripherals
| Peripheral | Module Pin | Connect To | Electrical Role |
| :--- | :--- | :--- | :--- |
| **SSD1306 OLED** | `VCC` | ESP32 `3V3` | 3.3V logic/display power |
| **SSD1306 OLED** | `GND` | ESP32 `GND` | Common ground |
| **SSD1306 OLED** | `SDA` | ESP32 `GPIO21` | I²C data (`0x3C`) |
| **SSD1306 OLED** | `SCL` | ESP32 `GPIO22` | I²C clock (`100 kHz`) |
| **ADXL345** | `VCC` | ESP32 `3V3` | 3.3V sensor supply |
| **ADXL345** | `GND` | ESP32 `GND` | Common ground |
| **ADXL345** | `SDA` | ESP32 `GPIO21` | I²C data (`0x53`) |
| **ADXL345** | `SCL` | ESP32 `GPIO22` | I²C clock (`100 kHz`) |
| **ADXL345** | `CS` | ESP32 `3V3` | Required HIGH to select I²C interface instead of SPI |
| **ADXL345** | `SDO / AD0` | ESP32 `GND` | Selects alternate I²C address `0x53` |

### 5 Tactile Pushbuttons (`INPUT_PULLUP`)
Each button has one leg connected to its assigned ESP32 GPIO and the opposite leg connected to `GND`. No external pull-up resistors are required.

| Button | Firmware Constant | ESP32 GPIO | Rest State | Pressed State |
| :--- | :--- | :---: | :---: | :---: |
| Up | `BTN_UP` | `GPIO32` | `HIGH` (3.3V) | `LOW` (0V) |
| Down | `BTN_DOWN` | `GPIO33` | `HIGH` (3.3V) | `LOW` (0V) |
| Left | `BTN_LEFT` | `GPIO27` | `HIGH` (3.3V) | `LOW` (0V) |
| Right | `BTN_RIGHT` | `GPIO14` | `HIGH` (3.3V) | `LOW` (0V) |
| Select | `BTN_SEL` | `GPIO13` | `HIGH` (3.3V) | `LOW` (0V) |

### 8-Channel DIP Switch (`INPUT_PULLUP`)
Each switch channel bridges its assigned ESP32 GPIO to `GND` when flipped **ON**.

| Channel | Bit Weight (`readDipMask()`) | ESP32 GPIO | Switch OFF | Switch ON |
| :---: | :---: | :---: | :---: | :---: |
| DIP 1 | `0x01` (Bit 0) | `GPIO4` | `HIGH` (`0`) | `LOW` (`1`) |
| DIP 2 | `0x02` (Bit 1) | `GPIO16` | `HIGH` (`0`) | `LOW` (`1`) |
| DIP 3 | `0x04` (Bit 2) | `GPIO17` | `HIGH` (`0`) | `LOW` (`1`) |
| DIP 4 | `0x08` (Bit 3) | `GPIO18` | `HIGH` (`0`) | `LOW` (`1`) |
| DIP 5 | `0x10` (Bit 4) | `GPIO19` | `HIGH` (`0`) | `LOW` (`1`) |
| DIP 6 | `0x20` (Bit 5) | `GPIO23` | `HIGH` (`0`) | `LOW` (`1`) |
| DIP 7 | `0x40` (Bit 6) | `GPIO5` | `HIGH` (`0`) | `LOW` (`1`) |
| DIP 8 | `0x80` (Bit 7) | `GPIO25` | `HIGH` (`0`) | `LOW` (`1`) |

---

## 3. Hardware Design Considerations

1. **Internal Pull-Ups Validated:** All 13 input GPIOs (`4, 5, 13, 14, 16, 17, 18, 19, 23, 25, 27, 32, 33`) support ESP32 internal pull-up resistors (`GPIO34–39` are intentionally avoided).
2. **I²C Pull-Up Resistors:** Most SSD1306 and GY-291 ADXL345 breakout boards include onboard `4.7 kΩ`–`10 kΩ` pull-up resistors to `3.3V`. If using bare chips, add `4.7 kΩ` pull-ups on `SDA` (`GPIO21`) and `SCL` (`GPIO22`) to `3.3V`.
3. **Voltage Levels:** Both SSD1306 and ADXL345 (bare chip) operate at `3.3V`—matching ESP32 GPIO levels directly. Do not connect ADXL345 `CS` or `SDA/SCL` to `5V` unless your breakout board integrates a 5V regulator + level shifter.
