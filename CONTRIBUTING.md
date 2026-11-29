# 参与开发（CONTRIBUTING）

> 本文件与 README 一样，**由 AI 编写**。请以仓库实际代码为准。

## 1. 环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| **JDK** | **17** | 必须。21/25 会因 toolchain 不匹配失败 |
| Gradle | 用仓库自带 wrapper | `./gradlew`（Windows: `gradlew.bat`） |
| Minecraft | 1.18.2 | 由 Loom 自动下载与重映射 |

### JDK 17 找不到时

仓库**不提交**本机 JDK 路径（每个人机器不同）。若构建报 `No matching toolchain`：

```properties
# 写入你自己的用户级配置：~/.gradle/gradle.properties （Windows: C:\Users\<你>\.gradle\gradle.properties）
org.gradle.java.installations.paths=<你的 JDK17 绝对路径>
```

## 2. 构建与测试

```bash
./gradlew build          # 产出 build/libs/pathtrace-<version>.jar
./gradlew compileJava    # 只编译，快速验证
node src/test/js/<name>.test.cjs   # 单个测试
```

**所有测试**（38 个文件）：

```powershell
Get-ChildItem src/test/js -Filter *.test.cjs | ForEach-Object { node $_.FullName; if($LASTEXITCODE -ne 0){ "FAIL: $($_.Name)" } }
```

> 测试是**源码级断言 + 算法等价重实现**，不启动游戏。行为改动仍需进游戏实测。

## 3. 代码地图

```
src/main/java/path/tracing/
  PathTracing.java          模组入口（双端）
  ModItems.java             物品注册
  client/                   Web 服务(38471)、HUD、导航、存档同步、分离模式
  topology/                 三维拓扑：扫描/建图/HTTP/权杖/配置/客户端数据
  scan/                     世界扫描（需服务端，远程服下不生效）
src/main/resources/webroot/ 网页前端（HTML/JS/CSS + vendor/three.min.js）
src/test/js/                源级测试
```

## 4. 提交规范

```
<类型>(<范围>): <简述>
```

- 类型：`feat` `fix` `refactor` `perf` `test` `docs` `build` `chore`
- 范围：`editor` `topology` `hud` `web` `build` `docs`

仓库已配置 `.gitmessage` 模板（`commit.template`），`git commit` 会带出提示。

## 5. PR 流程

1. 从 `main` 开分支：`feat/topology-xxx` / `fix/editor-yyy`
2. 本地 `./gradlew build` **必须通过**（CI 会再跑一次）
3. 改动涉及测试断言时，**同一 PR 内同步更新测试**
4. 描述里写清：改了什么、为什么、如何验证（截图/日志片段）
5. 不提交构建产物、IDE 配置与日志（`.gitignore` 已覆盖）

## 6. 交付纪律（部署到实例时）

1. 确认游戏已关闭
2. **删除 mods 内所有同名模组旧包**（同 mod id 多版本共存会导致加载不确定）
3. 拷贝新包 → 比对 SHA256
4. 向 `releases/manifest.txt` 追加一条五字段记录

## 7. 认知索引（AOCI）

仓库含 `aoci.txt` / `.aoci/` 认知索引，`AGENTS.md` 记录了维护契约。
**显著改动代码后**，若使用支持 AOCI 的宿主，应在稳定点运行一次维护，让索引与代码同步。
人类开发者可忽略此节，但**不要手动编辑** `aoci*.txt`。