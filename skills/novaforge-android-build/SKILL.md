---
name: novaforge-android-build
title: 安卓构建与签名排障（Chaquopy 场景）
description: 用 Gradle 构建安卓 APK 失败时使用：Chaquopy 打包 Python 报错、内存不足、lint 联网失败、签名与 V1-V4 校验、产物检查。
version: 1.0.0
license: MIT
author: NovaForge
tags: [android, gradle, chaquopy, apk, signing, troubleshooting]
---

# 安卓构建与签名排障（Chaquopy 场景）

## 何时使用

- `./gradlew assembleDebug` / `assembleRelease` 失败，日志里出现 pip、distlib、Chaquopy 字样
- Gradle daemon 崩在 `malloc failed` / OOM
- 构建卡在 `lintVitalAnalyzeRelease` 联网下载
- APK 生成了但装不上（签名 / ABI / minSdk 问题）
- 需要校验 V1-V4 签名与产物内容

## 前置条件

- JDK 17，`JAVA_HOME` 指向它
- `ANDROID_HOME` 指向 SDK，`local.properties` 或环境变量二者之一
- 磁盘与内存余量：Gradle 建议 ≥3GB 空闲内存；不够就降堆参数

## 工作流程

### 1. 先定位失败阶段

构建失败只有四类：依赖解析 → Python 打包（Chaquopy）→ 编译 → 校验（lint/shrink）。看日志最后 40 行里出现的 task 名即可判断，不要在错阶段瞎改。

### 2. Python 打包类错误（Chaquopy）

典型症状与处置：

| 症状 | 根因 | 处置 |
|---|---|---|
| `'NoneType' object has no attribute 'as_stream'` | pip 读 RECORD 的流对象为 None | 用 csv 解析 RECORD，跳过流式读取 |
| `RECORD` 里出现 `../../bin/idna.exe` | pip 在非目标环境生成 RECORD 路径 | 跳过 outside 记录的安装 |
| `arm64-v8a` 目录被删 | `os.removedirs` 连带删除上级目录 | 改 `remove(..., remove_empty_dirs=False)` |
| `WinError 3` 目录已存在 | `os.renames` 在目录已移动时报错 | 改 `os.replace` / `shutil.move` |
| 源文件已不存在 | 安装过程中已被移动 | 容忍缺失源（skip） |
| venv 损坏 | 低版本 pip 升级失败 | 别在 venv 里升级 pip，改用宿主 pip 串联 |

稳定组合：`--no-compile`、关闭字节码预编译、以上 patch 全部生效后再跑 release。

### 3. 内存类错误

```
* What went wrong: Could not reserve enough space ... malloc failed
```

处理顺序：
1. 结束残留 Java / Kotlin daemon（Task Manager 或 `jps`）
2. `gradle.properties` 降配：

```properties
org.gradle.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=256m -XX:ReservedCodeCacheSize=128m
org.gradle.workers.max=1
org.gradle.parallel=false
org.gradle.daemon=false
```

3. 关掉 IDE 与浏览器后再构建；仍失败说明物理内存不足，先清内存再试。

### 4. lint 联网失败

`lintVitalAnalyzeRelease` 会去 Maven 拉 `com.android.tools.lint:lint-gradle`，内网 / DNS 不通就卡死。模块级关闭：

```kotlin
android {
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}
tasks.whenTaskAdded {
    if (name.startsWith("lintVital")) enabled = false
}
```

### 5. 签名

```bash
keytool -genkeypair -v -keystore novaforge.jks -alias novaforge \
  -keyalg RSA -keysize 2048 -validity 36500 -dname "CN=NovaForge, OU=Studio, O=NovaForge, L=, ST=, C=CN"

apksigner sign --ks novaforge.jks --ks-key-alias novaforge \
  --out app-release-signed.apk app-release-unsigned.apk

apksigner verify --verbose --print-certs app-release-signed.apk
```

## 校验清单

- [ ] `assembleDebug` 与 `assembleRelease` 都能在干净 daemon 下成功
- [ ] `apksigner verify --verbose` 显示 V1（minSdk<24 时）/ V2 / V3 为 true
- [ ] V4 在 SDK 36 的 apksigner 上常显示 false 但 `.idsig` 已生成——**上架不要求 V4**，不要为此卡住
- [ ] `unzip -l app.apk | grep lib/` 确认 ABI 与预期一致（如仅 `arm64-v8a`）
- [ ] Chaquopy 资产里能看到 Python 包（`assets/chaquopy/app.imy` 或等价物）
- [ ] `minSdk` 与所用 Java / Kotlin / 依赖的实际最低要求一致

## 常见坑

- **不要在 venv 里升级 pip**：极易把 venv 升坏，且构建用的是宿主 pip 串。
- **`idsig` 不是签名**：它只是 V4 增量安装用的附带文件，丢了不影响安装。
- **release 的 `minifyEnabled`**：Chaquopy 与反射较多时先关混淆，跑通后再逐步加 keep 规则。
- **签名文件与密码绝不入库**：`.jks` 与 `keystore.properties` 一律进 `.gitignore`。
- **构建目录别放 C 盘**：Windows 上 Gradle 缓存 + 中间产物很吃空间，放数据盘更稳。

## 参考

- Chaquopy：https://chaquo.com/chaquopy/doc/current
- apksigner：https://developer.android.com/tools/apksigner
