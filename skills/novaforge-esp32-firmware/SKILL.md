---
name: novaforge-esp32-firmware
title: ESP32 固件开发与烧录
description: 开发、烧录、排障 ESP32 固件时使用：PlatformIO 工程、mDNS 自动发现、无需 MQTT Broker 的直连、OTA 升级、串口日志与看门狗。
version: 1.0.0
license: MIT
author: NovaForge
tags: [esp32, platformio, firmware, mdns, ota, iot]
---

# ESP32 固件开发与烧录

## 何时使用

- 新建 ESP32 / ESP32-S3 / ESP32-C3 的 PlatformIO 工程
- 设备接入 NovaForge / Home Assistant，需要局域网自动发现而非手填 IP
- 加 OTA、配网、掉线重连、看门狗与日志
- 烧录失败、串口无输出、设备反复重启

## 前置条件

- PlatformIO Core（`pio`）或 VS Code + PlatformIO 插件
- USB 数据线（**不是充电线**），驱动正常：CP210x / CH340 / CH9102
- `pio device list` 能看到串口

## 工程骨架

```ini
; platformio.ini
[env:esp32dev]
platform = espressif32
board = esp32dev
framework = arduino
monitor_speed = 115200
upload_speed = 921600
board_build.partitions = default.csv
lib_deps =
    knolleary/PubSubClient@^2.8
    bblanchon/ArduinoJson@^7.0.4
build_flags =
    -DCORE_DEBUG_LEVEL=3
    -DNOVAFORGE_FW_VERSION="1.0.0"
```

## 工作流程

1. **先点亮、再联网、最后接业务**：最小可运行版本只做「串口打印 + WiFi 连接」，稳定后再加协议层。跳过这步会让后面所有问题都混在一起。
2. **配网**：优先 SmartConfig / BLE 配网，或在首次启动时开 AP 门户（`WiFi.softAP` + 简易 HTTP 表单）。**不要把 WiFi 密码硬编码进固件**，也不要提交到仓库。
3. **发现**：设备启动后广播 mDNS 服务，`_novaforge._tcp`，TXT 里带 `model`、`fw`、`serial`。HA 端用 Zeroconf 即可零配置发现，不需要 MQTT Broker。
4. **通信**：局域网直连 HTTP / WebSocket。请求体用 ArduinoJson 解析，**必须检查 `deserializeJson` 返回值**；所有入参做长度与范围校验。
5. **保活**：`WiFi.setAutoReconnect(true)` + 应用层心跳；主循环里 `delay()` 不超过 20ms，长任务用状态机而非阻塞。
6. **OTA**：`ArduinoOTA`（局域网推送）+ 可选 HTTP OTA（拉取指定 URL）。OTA 前校验版本号，失败自动回滚，绝不做「半包刷入」。
7. **日志**：统一前缀 `[NF]`，级别可编译期裁剪；串口 115200，异常路径必须留日志。

## 常用命令

```bash
pio device list
pio run -t upload
pio device monitor -b 115200
pio run -t erase                      # 彻底擦除（会清 NVS，慎用）
pio run -e esp32dev -t upload --upload-port COM5
```

## 校验清单

- [ ] 冷启动 3 秒内串口有 `[NF] boot` 日志
- [ ] 断网 30 秒后自动重连，不需要重启
- [ ] 设备能通过 mDNS 被发现，主机名唯一
- [ ] OTA 升级成功且版本号在状态接口里可见
- [ ] 连续运行 24 小时无重启（看门狗未触发）
- [ ] 固件不含任何明文密码 / 令牌

## 常见坑

- **烧录时一直 `Connecting....`**：按住 BOOT 再点 EN 进下载模式；或降低 `upload_speed` 到 115200。
- **串口乱码**：波特率不匹配，或 `CORE_DEBUG_LEVEL` 与 `monitor_speed` 不一致。
- **反复重启**：多半是看门狗被长阻塞喂不到，或供电不足（USB 口带不动 WiFi 峰值电流）。
- **mDNS 在 Windows 上发现不到**：Windows 需要 Bonjour 或走 HA 侧发现；调试期用 IP 直连排除问题。
- **NVS 写坏**：频繁写 flash 会磨损，状态类数据加节流（≥10s 一次）。
- **分区表不够**：OTA 需要两个 app 分区，`default.csv` 只够 1.2MB 左右，固件超了要换 `huge_app.csv` 或自定义。

## 参考

- PlatformIO：https://docs.platformio.org
- ESP32 Arduino Core：https://docs.espressif.com/projects/arduino-esp32
