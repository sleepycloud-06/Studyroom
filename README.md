# Studyroom · 线上自习室

和朋友一起开着摄像头安静自习。共享番茄钟让大家同步专注和休息，专注的时间还能换成积分（以后用于养成游戏）。界面支持中文和 English。

*An online study room: study together on camera with a shared Pomodoro timer, focus tools and points for focused time. English summary [below](#english).*

## 功能

**自习室**
- 创建房间，或通过房间号 / 邀请链接加入（例如 `quiet-fox-42`）
- 进入前预览摄像头和麦克风，可以选择设备
- 视频网格，随时开关摄像头和麦克风；进房间时麦克风默认静音
- 说话时视频边框会亮起
- 文字聊天（未读消息提示）
- 每个房间最多 8 人

**专注工具**
1. **共享番茄钟**：所有人看到同一个倒计时，时长可调（默认专注 25 分钟、休息 5 分钟、每 4 轮长休息 15 分钟），切换时有提示音
2. **安静专注模式**：专注开始时自动把大家静音（不会自动取消静音）
3. **"你在做什么"**：目标显示在自己的视频下方
4. **任务清单**：完成任务时房间里会出现 🎉（可以关闭）
5. **状态**：专注中 / 休息中 / 马上回来（"马上回来"会关闭摄像头并显示占位图）
6. **背景声音**：白噪音、粉红噪音、棕色噪音、雨声、海浪，在浏览器里实时生成，只有自己能听到
7. **切换标签页提醒**：专注时离开页面会被记录（只有自己能看到），回来时温和提醒，可以关闭
8. **专注统计**：今天的专注分钟、完整时段数、连续打卡天数、每日目标进度
9. **休息建议**：休息时给出 20-20-20 护眼、拉伸、喝水等建议
10. **免打扰模式**：隐藏其他人的视频，只显示大号计时器和当前任务（别人仍然能看到你）

**积分系统**
- 专注时段内，每专注 1 分钟得 1 ⭐
- 完整完成一个专注时段（计入时间至少 80%）额外 +5 ⭐
- 达成每日目标额外 +20 ⭐（每天一次，目标可设 30 到 300 分钟）
- 每个时段结束后弹出积分卡片，点"领取"才入账。**领取之前新的专注时间不计入**，这样人走开了计时器也不会一直替他刷积分
- 状态是"马上回来"或"休息中"的时间不计入
- 积分记录按条保存（时间、数量、原因），以后接入养成游戏时可以直接扣减

> 目前积分、统计和任务只保存在各自的浏览器里（localStorage），换浏览器或清除数据会丢失，技术上也容易被改。做养成游戏时建议加上账号，把积分存到服务器上。

## 本地运行

需要 [Node.js](https://nodejs.org) 22 或更高版本（选 LTS 版即可）。

```bash
npm install
npm start
```

打开 http://localhost:3000 。想自己测试两个人的效果，可以在两个浏览器窗口里打开同一个房间链接。

浏览器只允许在 `https://` 或 `localhost` 上使用摄像头，所以如果要和别人一起用，需要部署到有 HTTPS 的地址。

## 部署上线

最简单的方式是 [Render](https://render.com) 的免费套餐（自带 HTTPS，支持 WebSocket）：

1. 在 Render 选择 **New → Blueprint**，连接这个 GitHub 仓库
2. Render 会读取 `render.yaml`，自动执行 `npm ci` 和 `npm start`
3. 部署完成后，用 Render 给的 `https://….onrender.com` 地址访问

免费套餐闲置一段时间后会休眠，第一次打开需要等大约一分钟。服务器重启会清空房间里的计时器和聊天记录（大家会自动重新连上）。

其他支持 Node.js 和 WebSocket 的平台（Railway、Fly.io、自己的服务器等）也可以，运行 `npm start` 即可，端口读取 `PORT` 环境变量。

### 视频连不上？（TURN 服务器）

视频和声音是浏览器之间直接传输的，不经过服务器。有些网络（比如部分校园网、公司网络）会挡住这种直连，这时需要一个 TURN 中继服务器。可以用 [Metered](https://www.metered.ca/stun-turn)、[Twilio](https://www.twilio.com/docs/stun-turn) 等服务，然后设置环境变量：

| 变量 | 说明 |
| --- | --- |
| `TURN_URLS` | TURN 地址，多个用逗号分隔，例如 `turn:turn.example.com:3478,turns:turn.example.com:443` |
| `TURN_USERNAME` | TURN 用户名 |
| `TURN_CREDENTIAL` | TURN 密码 |
| `STUN_URLS` | STUN 地址（默认 `stun:stun.l.google.com:19302`） |
| `ICE_SERVERS_JSON` | 直接提供完整的 `iceServers` JSON（会覆盖上面几项） |

注意：这些 TURN 凭据会发给每个访问者的浏览器，请使用服务商提供的、可以公开给客户端的凭据。

### 其他环境变量

| 变量 | 说明 |
| --- | --- |
| `PORT` | 监听端口，默认 3000 |
| `TIME_SCALE` | 测试用：把计时器加速，例如 `60` 表示 1 分钟按 1 秒计算 |

## 测试

```bash
npm test          # 计时器、积分规则、房间号和服务器的单元测试
npm run test:e2e  # 两个带虚拟摄像头的浏览器进入同一房间的端到端测试
```

端到端测试需要 Playwright：`npm i -D playwright && npx playwright install chromium`。

## 项目结构

```
server/
  index.js      Express + Socket.IO：网页、信令中转、房间同步
  rooms.js      房间状态、输入校验、频率限制
  timer.js      共享番茄钟（纯逻辑，便于测试）
public/
  index.html    页面结构（首页、准备页、自习室）
  css/styles.css
  js/
    main.js     页面路由
    home.js     首页
    lobby.js    进入前的摄像头/麦克风预览
    room.js     自习室：视频、计时器、聊天、控制栏
    rtc.js      浏览器之间的视频连接（WebRTC）
    media.js    自己的摄像头和麦克风
    focus.js    专注计时、标签页提醒、进度面板
    points.js   积分规则（纯函数）
    rewards.js  领取积分卡片
    panels.js   任务清单、背景声音
    sounds.js   白噪音、雨声等和提示音（Web Audio 生成）
    i18n.js     中英文文案
test/
  unit/         单元测试（node:test）
  e2e.js        端到端测试（Playwright）
```

## 已知限制

- 视频是每两个人之间直接连接（mesh），所以房间上限 8 人。更大的房间需要媒体服务器（例如 LiveKit）
- 没有账号；积分保存在浏览器里（见上文）
- 房间数据只在服务器内存里，重启后计时器和聊天记录会清空

---

## English

Studyroom is a small web app for studying together on camera.

- **Rooms**: create one or join by code or invite link; camera/mic preview and device picker; everyone joins muted; speaking indicator; chat; up to 8 people.
- **Focus tools**: shared Pomodoro timer with configurable lengths, automatic muting when focus starts, a "working on" line under your video, a task list (the room sees 🎉 when you finish one), statuses (Focusing / On break / Be right back), background sounds generated in the browser (white, pink, brown noise, rain, waves), a private tab-switch reminder, daily stats and streaks, break ideas, and a distraction-free view.
- **Points**: 1 ⭐ per focused minute, +5 ⭐ for finishing a whole block (at least 80% counted), +20 ⭐ for reaching your daily goal. After each block you claim your points; new focus time only counts once you have claimed, so an empty seat can't keep earning. Points are stored in the browser for now and are meant to be spent in a raising game later.

Run it with `npm install && npm start`, then open http://localhost:3000. Camera access needs HTTPS (or localhost), so deploy it, for example on Render with the included `render.yaml`, to use it with friends. If video can't connect on some networks, set the `TURN_*` variables described above.

Icons are adapted from [Lucide](https://lucide.dev) (ISC license).
