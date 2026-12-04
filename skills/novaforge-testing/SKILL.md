---
name: novaforge-testing
title: NovaForge 测试与校验
description: 提交前验证 NovaForge 各产物是否真的能用时使用：跑 MCP 冒烟测试、验 JSON-RPC 协议兼容、校验构建产物（APK/HAP/EXE/固件 bin）、核验云端端点与站点线上结果、写 CI 门禁。用于「改完了，怎么确认没坏」这类场景。
version: 1.0.0
license: MIT
author: NovaForge
tags: [testing, smoke-test, ci, json-rpc, verification, python]
---

## 何时使用

- 改完 MCP 服务端（工具、传输、沙箱）要确认不回归
- 改完固件/安卓/桌面端代码，要确认产物真的能装能跑
- 改完官网或云端端点，要确认线上是生效的那一版
- 要给某个仓库补 CI 门禁，或判断「这版能不能发」

## 不适用

- 只改文案、注释，无行为变化（跳过整套测试）
- 需要真机、真实硬件才能验的项目（拆出来人工验，不塞进自动化）
- 性能压测与长稳测试（单独脚本，不进提交门禁）

## 前置条件

- 仓库根目录可读，`tests/` 已存在且能跑
- Python 3.9+，依赖已装（`pip install -e .` 或 `pip install -r requirements.txt`）
- 需要打产物的场景：JDK / Gradle、PlatformIO、Node/Deno 按目标产物准备
- 云端校验需要 `BASE_URL`（默认本地 `http://127.0.0.1:8000`），线上校验用部署域名

## 工作流程

1. **先跑最小门禁**：`python tests/smoke_test.py`。这是唯一必须全 PASS 的命令，任何一条 FAIL 先修，不要往下走。
2. **协议层校验**：起服务后直接打端点，确认返回结构没变。
   ```bash
   curl -s "$BASE_URL/healthz"
   curl -s -X POST "$BASE_URL/mcp" -H 'Content-Type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
   ```
   断言：`result.tools` 里的工具名集合与预期完全一致；少一个、多一个都算回归。
3. **按改动范围补定向校验**（只跑相关那一条）：
   - 服务端：`tools/call` 逐个打一遍，非法参数要返回 `isError` 而不是抛栈
   - 固件：`pio run` 编译过 → 看 `firmware.bin` 大小变化 → 串口冒烟
   - 安卓：`gradlew assembleRelease` → `apksigner verify --print-certs` → 装到设备启动一次
   - 站点：打开线上 URL，核对版本号/下载链接条数/页面标题
4. **线上核验必须看新鲜数据**：加时间戳或 `cache-busting` 参数，避免拿到 CDN / 浏览器缓存。Pages 部署后等 `build` 状态变绿再验。
5. **记录基线**：把本次的关键数字（工具数、产物字节数、页面链接条数）写进 PR 描述，下次回归直接对比。
6. **失败即停**：一条 FAIL 就停下定位，不要连着改三处再一起跑，否则无法归因。

## 校验清单

- [ ] `python tests/smoke_test.py` 全 PASS，`count` 与仓库实际技能/工具数一致
- [ ] `tools/list` 名称集合无增减（有意的增删要在 PR 里写明）
- [ ] 非法入参返回错误对象，不是 500 或栈溢出
- [ ] 构建产物存在且字节数非 0，签名/校验和可验证
- [ ] 线上端点 `/healthz` 返回 200，关键字段与代码一致
- [ ] 站点核验带时间戳，且对应最新 commit
- [ ] 没有把真实令牌、绝对个人路径写进测试断言或日志

## 常见坑

- **缓存冒充新版本**：端点缓存 5 分钟、Pages 有几秒延迟，验之前先看响应头与 commit SHA，否则验的是旧版。
- **只跑 happy path**：改完工具只测正常参数，上线被缺字段打挂。每个工具至少一条非法入参用例。
- **断言依赖顺序**：断言列表第 0 项是什么，仓库重排就误报。改成断言集合包含关系。
- **测试里写死绝对路径**：换机器直接红。用仓库相对路径或环境变量。
- **内存不足伪装成编译失败**：Gradle/Deno 在低内存机器上报 OOM 之外的各种怪错，先看内存再改代码。
- **拿本地结果当线上**：本地 PASS 不等于线上 PASS，部署态要单独验一次。

## 参考

- 仓库：`231ljk/novaforge-mcp`（`tests/smoke_test.py`、`deploy/deno/main.ts`）
- MCP 规范：tools/list、tools/call、resources/list 的结果结构
- 相关技能：`novaforge-mcp-server`、`novaforge-esp32-firmware`、`novaforge-android-build`
