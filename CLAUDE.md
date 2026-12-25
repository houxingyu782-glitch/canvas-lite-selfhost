# Canvas Lite

开始工作前先读 `维护说明.md`：工作约定、测试、部署、代码地图、踩过的坑、版本记录都在里面。

最重要的几条：

- 只读：不提交作业、不发消息；代理只放行 GET / HEAD
- 令牌不能写进代码、日志、提交、截图；测试用 `CANVAS_TOKEN` 环境变量
- 改了 `public/` 就运行 `npm run stamp`（发新版本：`npm run stamp -- 2.5.1`），版本号和内容摘要都由它写，不要手改，也不要用 `npm install` 重新生成锁文件
- 改功能要同步改 `test/e2e/`、`test/mock-data.mjs` 和文档（`README.md`、`使用说明.md`、`维护说明.md`）
- `npm test` 全过才能合并、部署。推送到 `main` 后由 GitHub 测试、部署（`.github/workflows/deploy.yml`）；仓库没存 Cloudflare 钥匙的话只跑测试，部署要单独执行
- 仓库里不要写任何人的线上网址、Cloudflare 项目名或个人信息；这些放在使用者自己的私人笔记里
- 用中文沟通，文档也用中文
