# Canvas Lite 自托管版

用自己的 Canvas 个人访问令牌查看今天要交的作业，以及各门课的作业、公告、课件和成绩。不用反复过学校的 SSO 验证，手机和电脑都有专门的布局，可以添加到手机主屏幕当 App 用。

可以在本机运行，也可以部署到你自己的 Cloudflare Pages（免费额度够用）。适用于任何开放了个人访问令牌的 Canvas 学校。

Canvas Lite **只读**：提交作业、测验、讨论回复等操作仍在学校 Canvas 完成。

- 只想用（已经有人帮你部署好）：看 [使用说明.md](使用说明.md)
- 要修改代码或长期维护：看 [维护说明.md](维护说明.md)

<img src="docs/screenshots/desktop.png" width="720" alt="桌面版：侧栏、作业列表和右侧详情面板">

<p>
  <img src="docs/screenshots/home.png" width="180" alt="今天">
  <img src="docs/screenshots/feed.png" width="180" alt="公告汇总">
  <img src="docs/screenshots/course.png" width="180" alt="课程概览">
  <img src="docs/screenshots/course-grades.png" width="180" alt="成绩构成">
  <img src="docs/screenshots/assignment.png" width="180" alt="作业详情">
  <img src="docs/screenshots/courses.png" width="180" alt="课程列表">
  <img src="docs/screenshots/grades.png" width="180" alt="成绩">
  <img src="docs/screenshots/search.png" width="180" alt="搜索">
  <img src="docs/screenshots/home-dark.png" width="180" alt="深色模式">
</p>

<sub>截图使用测试用的模拟数据。</sub>

## 功能

- **今天**：逾期 / 今天截止 / 7 天内 / 未读公告四个数字，未来 7 天日期条，按天分组的作业和日程时间线（网课有「加入会议」按钮），可隐藏已完成
- **课程**：每门课的当前成绩和下一项作业；课程详情有概览、作业、公告、模块、成绩五个栏目；课程用 Ed Discussion 的话，「模块」旁边多一个 Ed 入口
- **模块**：文件站内直接下载；每一项写着什么时候截止、交没交、老师的完成要求做到没有；老师贴的指向模块的链接直接打开那一项
- **作业详情**：要求、附件、自己交过的文件，评分后还有评分细则每项得分和老师评语
- **成绩构成**：按作业分组权重算出每项占总评多少、已经拿到多少、当前得分，以及总评要达到 50 / 65 / 75 / 85 分剩下的作业平均要拿多少
- **成绩**：所有课程的 Canvas 官方成绩和构成估算，官方成绩缺失时用估算补位
- **公告**：所有课程最近 45 天的公告汇总，按课程筛选，未读标记
- **搜索**：<kbd>/</kbd> 或 <kbd>Ctrl/⌘ K</kbd>，搜课程、作业、公告和模块里的资料
- **日历订阅**：设置页给出 Canvas 个人日历订阅地址，手机上点一下就能把作业截止时间加进系统日历，Canvas 改了自动更新
- **布局**：手机底部四个标签，详情全屏；电脑左侧栏，宽屏时详情停靠在右侧
- **离线可用**：应用和数据都存一份在本机，打开不用等网络；断网时显示上次的数据，并写明是什么时候的
- **令牌到期提醒**：Canvas 现在规定学生的令牌最长 30 天。设置里写明哪天到期，最后 3 天「今天」会提醒；换新令牌不用退出登录，数据都还在
- 浅色 / 深色模式；可以装到手机桌面；发布新版后，用户那边自己更新

## 为什么需要代理

Canvas API 不返回跨域响应头，浏览器不能直接请求它。所以本项目自带一个同源代理，把网页发出的 `/api/v1/...` 请求带上你的令牌转发给学校 Canvas：

| 运行方式 | 代理 |
| --- | --- |
| 本机 | `server/server.mjs`（零依赖 Node，同时托管网页） |
| Cloudflare Pages | `public/_worker.js`（随网页一起上传） |

两种方式都不需要另外搭服务器，也不需要数据库。

## 在本机运行

需要 Git 和 Node.js 22.12 或更新版本。本地服务不需要安装 npm 依赖。

```sh
git clone https://github.com/houxingyu782-glitch/canvas-lite-selfhost.git
cd canvas-lite-selfhost
npm start
```

打开 <http://127.0.0.1:8787>，填入学校的 Canvas 地址和你的个人访问令牌，「代理地址」留空。

常用环境变量：

| 变量 | 作用 |
| --- | --- |
| `CANVAS_HOST=https://canvas.example.edu` | 只转发到这个学校，登录页自动填好地址 |
| `PORT=8788` | 换端口（默认 8787） |
| `HOST=0.0.0.0` | 让同一 Wi-Fi 下的设备访问（默认只监听本机；同网段的人也能访问，用完关掉） |

## 部署到自己的 Cloudflare Pages

1. 克隆本仓库，在仓库目录运行 `npm ci`，再运行 `npx wrangler login`（或者按下文用 API Token）。
2. 创建 Direct Upload 项目，把 `my-canvas-lite` 换成自己的项目名：

   ```sh
   npx wrangler pages project create my-canvas-lite --production-branch main
   ```

3. 在 Cloudflare 打开 **Workers & Pages → 项目 → Settings → Variables and Secrets**，在 **Production** 环境添加文本变量 `CANVAS_ORIGIN`。值为学校 Canvas 的**最终** HTTPS 地址，只写到域名，例如 `https://canvas.example.edu`（不带路径和结尾的 `/`）。
4. 上传：

   ```sh
   npx wrangler pages deploy public --project-name my-canvas-lite --branch main
   ```

5. 打开 Wrangler 显示的 `*.pages.dev` 地址。登录页已经填好学校地址，只需粘贴自己的令牌，「代理地址」留空。

- 改了 `CANVAS_ORIGIN` 后要重新部署才生效；一个 Pages 项目对应一个 Canvas 域名
- 部署会同时上传网页、代理 `public/_worker.js`、安全响应头 `public/_headers` 和分流规则 `public/_routes.json`。登录后发往 Canvas 的请求会经过这个代理，包含你的 Canvas 令牌，所以**只使用自己管理或信任的部署**
- 网页文件由 Cloudflare 直接返回，只有读 Canvas 数据的请求（`/api/*`）才算进 Workers 的免费额度
- 仓库根目录不要放 `wrangler.toml`，否则 `pages deploy` 会把它当成 Worker 项目

参考：[Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) · [Pages 环境变量](https://developers.cloudflare.com/pages/functions/bindings/#environment-variables)

### 让 GitHub 自动部署

仓库里带着一份 GitHub 自动任务（`.github/workflows/deploy.yml`）：每次推送到 `main`，GitHub 先跑一遍测试，全过了才部署，最后去你的网站上核对是不是真的换成了新版。不存下面的钥匙，就只跑测试、不部署。

先按上面第 1～3 步建好项目、设好 `CANVAS_ORIGIN`，再给自己的仓库存上钥匙：

1. 在 Cloudflare 打开 [**My Profile → API Tokens**](https://dash.cloudflare.com/profile/api-tokens)，**Create Token → Create Custom Token**，权限选 **Account → Cloudflare Pages → Edit**。创建后把 API Token 复制下来，它只显示这一次。
2. 在 GitHub 仓库打开 **Settings → Secrets and variables → Actions**，用 **New repository secret** 存两样：

   | Name | Secret |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | 刚才复制的 API Token |
   | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 账户 ID，32 位字母和数字。在 Cloudflare 控制台按 <kbd>Ctrl/⌘ K</kbd> 搜 `Copy account ID` |

   账户里不止一个 Pages 项目时，再存一个 `CLOUDFLARE_PAGES_PROJECT`，写明部署到哪一个。

3. 打开 **Actions → 测试和部署 → Run workflow**，部署第一次。以后推送到 `main` 就行，结果也在这里看。

- 刚 fork 的仓库，要先在 **Actions** 页面点一下启用
- 公开仓库的运行记录谁都看得到，所以里面不会写你的网址、项目名和账户 ID

参考：[在 CI 里直传](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/)

### 用 API Token 代替 `wrangler login`

没有浏览器的环境里，运行 Wrangler 前设置环境变量 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`（内容和上面一样），就不用 `npx wrangler login`。

Cloudflare 的 API Token 只用来发布网站，放在本机或 GitHub 的密钥配置里；Canvas 令牌只在应用的登录页填写。两者不要混用，也都不要提交到仓库。

### 更新到新版本

用 GitHub 自动部署的，把更新推送到自己仓库的 `main` 就行（fork 来的点 **Sync fork**）。自己运行命令部署的：

```sh
git pull
npm ci
npx wrangler pages deploy public --project-name my-canvas-lite --branch main
```

不用通知用户：应用下次打开时会在后台下载新版，自己换上；已添加到主屏幕的也不需要重装。等不及的话，在「设置 → 强制更新到最新版」里马上更新。

## 获取 Canvas 个人访问令牌

1. 登录页填好学校地址后，点「去 Canvas 生成令牌」（或者自己登录学校 Canvas，打开 **Account → Settings**）
2. **Approved Integrations → + New Access Token**
3. 用途随便填；**Expiration date（过期日期）**选能选的最晚一天。Canvas 从 2026 年 7 月起规定，学生自己生成的令牌最长 30 天，有的学校更短
4. **Generate Token**，复制生成的字符串，粘贴到登录页

到期之前在「设置 → 换新令牌」里粘贴一个新的就行，不用退出登录。

能否创建令牌取决于学校政策。令牌等于账号钥匙，不要发给别人，也不要提交到仓库；不用时在同一页面 **Delete** 撤销。令牌只保存在你自己的浏览器里，每台设备各填一次。

## 代理做了哪些限制

`server/server.mjs` 和 `public/_worker.js` 都只为读取 Canvas 数据服务：

- 只允许 `GET` / `HEAD`，只转发 `/api/v1/` 下的接口
- Pages 代理只转发到 `CANVAS_ORIGIN` 这一个域名，登录页填的地址必须与它一致；本地服务不转发到内网地址
- 请求头只转发令牌和内容格式，带一个 User-Agent（Canvas 前面的 CloudFront 会拒绝没有 User-Agent 的请求）；不转发 Cookie，不跟随重定向
- 回传的响应头只保留内容类型、分页和限流相关的几个，一律不缓存

网页本身也有一层保护：`public/_headers` 里的内容安全策略（CSP）只允许运行自己站里的脚本，老师写的内容会先清理再显示，就算混进了脚本也跑不起来。令牌先验证，能用才存到浏览器里。

## 常见问题

| 提示 | 原因和处理 |
| --- | --- |
| 请在 Cloudflare Pages 设置中配置 CANVAS_ORIGIN | 没设变量，或格式不对（必须 `https://` 开头、只到域名）。设好后重新部署 |
| 登录页的 Canvas 地址必须与站点配置的 CANVAS_ORIGIN 一致 | 登录页填的地址和 `CANVAS_ORIGIN` 不同，用自动填好的那个。已经登录的先「设置 → 退出登录」再重新登录 |
| Canvas 返回了重定向 | `CANVAS_ORIGIN` 不是最终地址（学校地址会跳转），换成跳转后的地址再部署 |
| 代理无法连接 Canvas | Cloudflare 暂时连不上学校 Canvas，稍后刷新 |
| 在这个地址没有找到 Canvas | 学校地址填错了，或者网页是用别的方式托管的，没有带上代理 |
| 收到的不是 Canvas 数据 | 当前网络要先登录认证（校园网、酒店 Wi-Fi），或者学校地址填错了 |
| Canvas 令牌无效或已过期 | 令牌没复制完整、到期了（学生的最长 30 天）或已被撤销，回 Canvas 重新生成 |
| 没有权限看这一项 | 老师没有开放这个栏目，或者课程已经结束。不影响别的内容 |
| 请求太频繁 | Canvas 对每个账号每 10 分钟约 700 次请求，等几分钟再刷新 |
| 成绩占比和课程大纲对不上 | 占比来自 Canvas 里的作业分组权重；老师没设权重时只能按分值折算。以大纲和 Canvas 为准 |
| 「今天」的时间线是空的 | 学校可能关了 Planner，这时只显示 Canvas 待办；两者都没有就是真的没有待办 |
| 页面还是旧版 | 「设置 → 强制更新到最新版」 |

## 开发与测试

```sh
npm ci
npx playwright install chromium
npm test
```

`npm test` 先跑单元测试，再用真浏览器、模拟 Canvas 和测试令牌跑端到端测试，一共二十来秒，不需要真实令牌。端口都是随机挑的，不会和正在运行的 `npm start` 冲突。

```
public/
  index.html, manifest.webmanifest, sw.js, icons/, css/style.css
  _worker.js       Cloudflare Pages 同源代理
  _headers         网页的安全响应头（本地服务也用这一份）
  _routes.json     只有 /api/* 交给代理，网页文件直接返回
  js/app.js        路由、页面、详情面板、搜索
  js/api.js        Canvas REST 封装（分页、错误分类、超时、限流）
  js/store.js      数据缓存：先用上次的，后台更新
  js/logic.js      时间、提交状态、「今天」时间线（纯函数）
  js/grades.js     成绩构成计算（纯函数）
  js/richtext.js   清理老师写的 HTML，站内链接转成站内跳转
  js/dom.js        原位更新页面，不丢滚动位置和焦点
  js/boot.js       画面出来之前先定好浅色还是深色
server/server.mjs  本地静态托管 + 代理
scripts/           盖章（版本号和内容摘要）、GitHub 上的部署、更新文档截图
.github/workflows/ GitHub 自动任务：测试，全过了再部署
test/              单元测试、端到端测试、模拟 Canvas、真实账号巡检
docs/screenshots/  说明文档截图
```

改了 `public/` 下的文件，记得运行 `npm run stamp`（发新版本用 `npm run stamp -- 2.6.0`）：它会把版本号和内容摘要写到该写的地方。忘了的话，用户的浏览器会一直用旧版，所以 `npm test` 会检查。工作约定、代码地图、部署后验收和踩过的坑都在 [维护说明.md](维护说明.md)。

## 使用许可

本仓库的代码可用于自行部署和运行 Canvas Lite。非官方项目，与 Instructure 无关。
