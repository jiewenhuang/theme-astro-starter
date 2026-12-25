# Theme Astro Starter

面向 [Halo](https://www.halo.run/) 的主题脚手架：以 **Astro 7** 作为预渲染框架，将组件与页面编译为 HTML，交由 **Thymeleaf** 在运行时完成数据渲染。仓库同时包含 workspace PoC 包 `@halo-sigs/astro-halo`，用于桥接 Halo 方言元素和开发期模板物化。

官方主题开发指南：<https://docs.halo.run/developer-guide/theme/prepare>

## 为什么选择 Astro？

Halo 主题采用 Thymeleaf 纯后端渲染方案，传统上只能在 HTML 文件里直接写 Thymeleaf 语法。这对简单主题足够用，但若需要 Vue / React 组件或复杂的前端交互，就会很局限。

Astro 的特点恰好弥补了这一短板：

- **输出干净的 HTML**：Astro 不同于 SPA 框架，其默认产物是纯 HTML 文件，而不是 JS 包。Thymeleaf 的属性（`th:text`、`th:if`、`th:replace` 等）会作为普通 HTML 属性原样保留，两者互不干扰。
- **Island 架构**：仅在真正需要交互的地方注入客户端 JS（Vue / React 组件），其余部分零 JS 开销。
- **组件化开发体验**：通过 Astro 组件的 `slot` 与 `props` 在 **编译阶段** 组织布局与复用，最终产物是 Thymeleaf 可直接使用的 HTML 模板。

## 何时选择此 Starter？

| 场景                                                    | 推荐                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 主题有较多前端交互，希望用 Vue / React 编写 Island 组件 | **本 Starter**                                                                |
| 主题以静态展示为主，前端交互需求较少                    | [halo-dev/theme-vite-starter](https://github.com/halo-dev/theme-vite-starter) |

## 技术栈

| 类别    | 说明                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 运行时  | Halo 使用 **Thymeleaf** 渲染主题；模板变量与 Finder API 随 Halo 版本演进，请以[官方文档](https://docs.halo.run/developer-guide/theme/prepare)为准 |
| 预渲染  | **Astro 7.5.3**，将 `src/` 下的页面与组件编译为 `templates/` 下的 HTML                                                                            |
| UI 框架 | **Vue 3**（通过 `@astrojs/vue` 集成，用于编写 Island 组件）                                                                                       |
| 语言    | TypeScript（Astro 组件 frontmatter 支持）                                                                                                         |
| 包管理  | **pnpm workspace**                                                                                                                                |

## 核心概念：Astro 编译期 vs Thymeleaf 运行期

理解这两个阶段的边界是使用本 Starter 的关键：

```
开发时                           构建后                    Halo 运行时
─────────────────────────────    ──────────────────────    ──────────────────────────
src/pages/index.astro        →   templates/index.html  →   Thymeleaf 注入数据渲染
  Astro 组件 / slot / props         干净的 HTML +              th:text / th:if 生效
  Vue Island 组件                   Thymeleaf 属性原样          客户端 JS 激活 Island
```

**重要限制**：

- `slot`、`props` 是 Astro **编译期**的概念，Thymeleaf 运行时感知不到它们，也无法向 Astro 组件传递动态数据。
- 在 Astro 组件中可以直接写 `th:text`、`th:if`、`th:replace` 等 Thymeleaf 属性——Astro 会将其视为普通 HTML 属性原样输出，Thymeleaf 在运行时才会处理它们。
- Vue / React Island 组件（`client:*`）的数据来源是客户端（例如调用 Halo API），无法直接使用 Thymeleaf 的服务端变量。

## 目录结构

```
.
├── packages/
│   └── astro-halo/     # workspace PoC：Integration、方言组件和物化器
├── src/
│   ├── pages/           # Astro 页面（编译为 templates/ 下的 HTML）
│   │   ├── index.astro
│   │   ├── post.astro
│   │   ├── category.astro
│   │   └── ...
│   ├── layouts/
│   │   └── Layout.astro # 全局布局组件
│   ├── components/
│   │   ├── Header.astro
│   │   ├── Footer.astro
│   │   ├── ThemeSwitcher.vue  # Vue Island 示例
│   │   └── ...
│   └── styles/          # 全局样式
├── public/              # 原样复制到 templates/；静态资源应放在 public/assets/
│   ├── assets/          # 对应 Halo 规范要求的 templates/assets/
│   └── fragments/       # 纯 Thymeleaf 片段示例（不经 Astro 编译，直接输出）
├── templates/           # Astro 构建产物（Halo 实际读取的模板目录）
├── theme.yaml           # 主题元数据（必填）
├── settings.yaml        # 控制台主题设置表单（可选）
├── pnpm-workspace.yaml
├── docker-compose.yaml  # 本地 Halo 开发环境
├── workplace/           # Docker Compose 的 Halo 数据目录（已 gitignore）
├── astro.config.mjs
└── package.json
```

> **`templates/` 是生成目录**，不要直接修改。`pnpm dev` 写入带开发标记和 Vite URL 的模板；发布前必须执行 `pnpm build` 覆盖为正式产物。

## Halo 方言元素

普通 `th:*` 属性仍然直接写在 HTML/Astro 元素上；带冒号的元素通过 Integration 组件生成，规避 Astro 对 `<th:block>`、`<halo:comment>` 等源码语法的解析问题：

```astro
---
import {
  HaloBlock,
  HaloComment,
  HaloFooter,
} from "@halo-sigs/astro-halo/components";
---

<HaloBlock th:if="${posts.total > 0}">
  <article th:each="post : ${posts.items}">
    <h2 th:text="${post.spec.title}"></h2>
  </article>
</HaloBlock>

<HaloBlock th:if="${haloCommentEnabled}">
  <HaloComment
    group="content.halo.run"
    kind="Post"
    th:attr="name=${post.metadata.name}"
  />
</HaloBlock>

<HaloFooter />
```

可用组件包括：

- `HaloBlock` / `halo.block` → `th:block`
- `HaloComment` / `halo.comment` → `halo:comment`，要求 `group`、`kind` 以及静态或动态 `name`
- `HaloFooter` / `halo.footer` → `halo:footer`
- `HaloTag` / `halo.tag` → 任意经过校验的 `prefix:element-name` 插件标签

两套名称指向同一批组件。Starter 默认使用 PascalCase 命名，便于 Astro 与编辑器识别；小写 namespace API 保留用于兼容和偏好选择。

Integration 只负责构建期方言桥接和开发期物化；路由、Finder API、认证、UC 和插件运行时仍全部由 Halo 负责。

## 开发

```bash
git clone https://github.com/jiewenhuang/theme-astro-starter.git ~/halo2-dev/themes/astro-starter
cd ~/halo2-dev/themes/astro-starter
pnpm install
pnpm dev
```

根目录是 pnpm workspace，主题依赖本地 `packages/astro-halo`。当前要求 Node.js `>=22.23.4`，安装后可直接运行 `pnpm dev`，不再依赖 nodemon 或反复执行完整生产构建。

开发配置位于 `astro.config.mjs`：

```js
haloIntegration({
  dev: {
    materialize: true,
    output: "./templates",
    haloOrigins: ["http://localhost:8090"],
    publicOrigin: "http://localhost:4321",
    timeoutMs: 5_000,
  },
});
```

- `haloOrigins` 是浏览器访问 Halo 的 origin 列表，也是 Vite 精确允许的 CORS 来源。`8090` 只是当前 Halo 开发实例的示例端口，不是固定要求。
- `publicOrigin` 是浏览器能够访问 Astro dev server 的地址。它只配置资源 URL 和 HMR WebSocket，不会改变 Astro 实际监听端口；监听地址继续使用 Astro 原生的 `server.host` / `server.port`。
- `timeoutMs` 限制单个模板渲染请求的最长时间；任意路由失败时保留上一版完整模板，并且不会刷新页面。
- `pnpm dev` 启动后会并发渲染固定 Astro 路由，并通过文件级临时文件 + rename 更新 `templates/`。目录本身不会被替换，动态路由（例如 `[slug].astro`）不会映射为 Halo 固定模板。
- Astro 页面、布局、服务端 TypeScript/JSON 和 SSR Vue 依赖通过 Vite SSR Module Graph 判断是否需要物化；CSS 与纯客户端模块继续走 Vite HMR。
- `public/` 的 add/change/unlink 只同步对应文件，不重新渲染所有页面，也不复制其他图片或字体。

Astro 提供 `astro dev --ignore-lock`，仅在确实需要并行启动第二个开发服务器时使用；常规开发保持一个实例即可。

### 使用已有的 Halo 环境

将整个主题目录放在 Halo 当前实例的 `themes/astro-starter/`，或 bind mount 到该位置，并在控制台安装、启用此主题。开发物化器不会替换 `templates/` 目录本身，因此挂载整个主题根目录或只挂载 `templates/` 都能持续看到更新。

建议关闭 Thymeleaf 缓存，以便 Halo 每次读取新模板。

```yaml
# application.yaml
spring:
  thymeleaf:
    cache: false
```

或通过环境变量：`SPRING_THYMELEAF_CACHE=false`。

### 使用 Docker Compose 启动 Halo

仓库内置 `docker-compose.yaml`，可快速拉起一个用于主题开发的 Halo 实例。该实例使用 H2 数据库，数据保存在 `workplace/`（已加入 `.gitignore`）。

Compose 会将当前项目挂载到 Halo 的 `themes/astro-starter/`。先在项目根目录运行 `pnpm dev`，等 Astro 生成 `templates/` 后，再用另一个终端启动 Halo。如果开发服务器已在运行，直接执行终端 B 的命令即可。

```bash
pnpm install

# 终端 A：启动 Astro 并持续更新模板
pnpm dev

# 终端 B：启动 Halo
docker compose up -d
```

如果不需要持续构建，也可以先执行 `pnpm build`，再启动容器。

首次启动后：

1. 打开 <http://localhost:8090>，完成管理员初始化。
2. 进入 Console → 主题 → 切换主题 → 「未安装」，安装 `astro-starter` 并启用。
3. 在 Halo 站点预览主题。修改 Astro 页面后，`pnpm dev` 会更新 `templates/`，CSS 和纯客户端模块由 Vite 热更新。Compose 已通过环境变量 `SPRING_THYMELEAF_CACHE=false` 关闭 Thymeleaf 缓存。

常用命令：

```bash
docker compose logs -f halo   # 查看 Halo 日志
docker compose down           # 停止并删除容器，保留 workplace/ 数据
```

彻底重置开发环境（会丢失站点内容，需要重新初始化）：

```bash
docker compose down
rm -rf workplace
```

注意事项：

- `templates/` 是构建产物且未纳入版本控制，未构建时直接启动会因缺少模板导致页面为空。
- 如果修改 Halo 的访问端口，请同步调整 Compose 中的 `ports`、`--halo.external-url` 和 `astro.config.mjs` 中的 `dev.haloOrigins`。同时运行多个主题的 Compose 实例时，请使用不同端口。
- 主题在容器内的目录名固定为 `astro-starter`，需与 `theme.yaml` 的 `metadata.name`（以及 `astro.config.mjs` 的 `base`）保持一致；重命名主题时也要同步修改 compose 的挂载目标。
- 该配置使用 H2 数据库，仅适合本地开发；生产环境请使用 PostgreSQL 等外部数据库。

## 构建

```bash
pnpm build
```

执行 Astro 静态构建，将 `src/` 编译输出到 `templates/`。正式构建会校验并清除开发标记、`@vite/client` 和 localhost 开发引用；Integration 不向浏览器产物增加运行时代码。构建完成后可将主题目录（含 `templates/`、`theme.yaml`、`settings.yaml` 等）打包为 ZIP 上传到 Halo 控制台，或使用 [`@halo-dev/theme-package-cli`](https://github.com/halo-dev/theme-package-cli) 完成打包。

## 其他脚本

| 命令             | 作用                                               |
| ---------------- | -------------------------------------------------- |
| `pnpm dev`       | 启动 Astro dev 和 Halo 模板物化                    |
| `pnpm build`     | 生成可发布的生产模板                               |
| `pnpm check`     | 执行 Astro/TypeScript 诊断                         |
| `pnpm test`      | 运行 `@halo-sigs/astro-halo` 单元测试              |
| `pnpm lint`      | 使用 Oxlint 检查代码，发现警告或错误时返回非零状态 |
| `pnpm lint:fix`  | 自动修复 Oxlint 可安全修复的问题                   |
| `pnpm fmt`       | 使用 Oxfmt 格式化代码，也可沿用 `pnpm format`      |
| `pnpm fmt:check` | 检查格式，不修改文件                               |

[Oxfmt 原生支持 Astro 和 Vue](https://oxc.rs/docs/guide/usage/formatter/language-support)。Oxlint 检查 Astro 的 frontmatter 和 `<script>`，也检查 Vue 的脚本。[Oxlint 暂不检查模板标记](https://oxc.rs/compatibility)，请同时运行 `pnpm check` 获取 Astro 和 TypeScript 诊断。Oxlint 和 Oxfmt 都跳过生成目录 `.astro/`、`templates/` 和 Halo 数据目录 `workplace/`。

VS Code 用户可安装工作区推荐的 Astro 和 Oxc 扩展。项目已将 Oxc 设为默认格式化工具。

## 注意事项

- Astro 配置中 `base` 需与 `theme.yaml` 的 `metadata.name` 保持一致（当前为 `astro-starter`），这决定了静态资源的引用路径。
- Halo 静态资源必须位于 `templates/assets/`，所以源码图片、字体等 passthrough 资源应放在 `public/assets/`。`public/` 也可以存放**纯 Thymeleaf 模板**（例如 `public/fragments/post-list.html`），它们会原样复制到 `templates/` 对应路径，不经过 Astro 编译。
- 开发期会在 `templates/` 中写入 `.astro-halo-manifest.json`，用于精确管理生成文件和崩溃恢复。生产构建会清理该文件，且产物校验不允许开发状态或 Vite URL 进入正式主题。
- Vue Island 组件可通过 Halo 提供的 [API Client](https://www.npmjs.com/package/@halo-dev/api-client) 在客户端获取数据。
- `packages/astro-halo` 当前直接导出 TypeScript/Astro 源码且标记为 `private`，用于 workspace 验证；发布 npm 包前仍需补充构建、声明文件、fixture 和真实 Halo E2E。
