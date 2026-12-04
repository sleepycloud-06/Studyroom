// English / 中文 text for the whole interface.
//
// Static text in index.html uses data-i18n="key" (text), data-i18n-placeholder
// and data-i18n-title (title + aria-label). Code calls t('key', { vars }).

import { loadProfile, saveProfile } from './store.js';

const en = {
  'lang.switchTo': '中文',
  'common.yourName': 'Your name',
  'common.namePlaceholder': 'e.g. Alex',
  'common.back': 'Back',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.guest': 'Guest',
  'common.close': 'Close',

  'home.title': 'Study together, quietly.',
  'home.subtitle': 'Open a room, turn on your camera, and focus with friends. A shared Pomodoro timer keeps everyone in rhythm, and every focused minute earns points.',
  'home.create': 'Create a new room',
  'home.or': 'or join a room',
  'home.codePlaceholder': 'Room code or invite link',
  'home.codeLabel': 'Room code',
  'home.join': 'Join',
  'home.needCode': 'Enter a room code or paste an invite link.',
  'home.badCode': "That doesn't look like a room code. Codes look like quiet-fox-42.",
  'home.f1.title': 'Study face to face',
  'home.f1.body': 'Turn on your camera and mic. Everyone joins muted, so the room stays quiet.',
  'home.f2.title': 'Shared Pomodoro timer',
  'home.f2.body': 'Focus and take breaks together. Mics mute automatically when focus starts.',
  'home.f3.title': 'Focus tools',
  'home.f3.body': 'Goals, a task list, background sounds, break ideas and a distraction-free view.',
  'home.f4.title': 'Earn points',
  'home.f4.body': 'Every focused minute earns ⭐. A game to spend them in is coming later.',

  'lobby.title': 'Get ready to join',
  'lobby.cameraOff': 'Camera is off',
  'lobby.camera': 'Camera',
  'lobby.microphone': 'Microphone',
  'lobby.noCamera': 'No camera found',
  'lobby.noMicrophone': 'No microphone found',
  'lobby.device': 'Device {n}',
  'lobby.mic.muted': 'Your mic starts muted (study room manners). Say something to test it: the green bar on the video moves when your mic picks you up.',
  'lobby.mic.heard': "✓ Your mic works. You'll join muted; click the mic button in the room when you want to talk.",
  'lobby.mic.on': 'Your mic is on. Others will hear you as soon as you join.',
  'lobby.micLevel': 'Microphone level',
  'lobby.testSpeaker': 'Play a test sound',
  'lobby.join': 'Join room',
  'lobby.joining': 'Joining…',
  'lobby.roomFull': 'This room is full ({max} people max). Try another room.',
  'lobby.joinFailed': "Couldn't join the room. Check your connection and try again.",

  'media.denied': "Camera or microphone access is blocked. You can still join and use the timer and chat. To turn them on, allow access in your browser's site settings.",
  'media.notfound': 'No camera or microphone was found. You can still join and use the timer and chat.',
  'media.inuse': 'Your camera or microphone is being used by another app. Close it and try again.',
  'media.insecure': 'Camera and microphone only work on a secure (https://) address or on localhost.',
  'media.unknown': "Couldn't start your camera or microphone.",
  'media.camFailed': "Couldn't turn on the camera.",
  'media.micFailed': "Couldn't turn on the microphone.",

  'controls.micOn': 'Mute microphone',
  'controls.micOff': 'Unmute microphone',
  'controls.camOn': 'Turn off camera',
  'controls.camOff': 'Turn on camera',
  'focusView.toggle': 'Distraction-free view',

  'room.copyLink': 'Copy invite link',
  'room.linkCopied': 'Invite link copied. Send it to your friends!',
  'room.copyFailed': 'Copy this link: {url}',
  'room.people.one': '1 person here',
  'room.people.other': '{n} people here',
  'room.you': '{name} (you)',
  'room.leave': 'Leave',
  'room.reconnecting': 'Connection lost. Reconnecting…',
  'room.connecting': 'Connecting…',
  'room.connectHelp': "Can't connect · Why?",
  'room.connectToast': "Video with {name} can't connect. This usually means a relay server (TURN) is needed.",
  'room.check': 'Check',
  'room.netCheck': 'Connection check',
  'room.soundBlocked': 'Your browser blocked sound from the room.',
  'room.turnOnSound': 'Turn on sound',
  'room.mutedHint': "You're muted. Others can't hear you.",
  'room.unmute': 'Unmute',
  'room.joined': '{name} joined',
  'room.left': '{name} left',
  'room.brb': 'Be right back',
  'net.title': 'Connection check',
  'net.intro': 'Video and sound go straight from one browser to another. Some networks block that, and then a relay server (TURN) has to pass them along.',
  'net.yourNetwork': 'Your network',
  'net.server.ok': 'Connected to the room server',
  'net.server.bad': 'Not connected to the room server',
  'net.testing': 'Testing…',
  'net.stun.ok': 'Found your public address (STUN)',
  'net.stun.bad': "Couldn't reach a STUN server, so direct connections from this network are unlikely",
  'net.turn.ok': 'Relay server works (TURN)',
  'net.turn.none': 'No relay server (TURN) is set up for this site',
  'net.turn.bad': "The relay server (TURN) can't be reached from this network",
  'net.people': 'People in the room',
  'net.nobody': 'Nobody else is here yet.',
  'net.peer.direct': 'Connected directly',
  'net.peer.relay': 'Connected through the relay',
  'net.peer.connecting': 'Connecting…',
  'net.peer.failed': "Can't connect",
  'net.advice.noTurn': 'People on different networks (another country, a school or office network, mobile data) often can\'t connect without a relay. Whoever runs this site can set one up for free: see "TURN" in the README.',
  'net.advice.turnBlocked': 'Your network may be blocking the relay. Try another network, such as a phone hotspot.',
  'net.advice.peerFailed': "If someone still can't connect, ask them to open this check too. Their network may be the one blocking it.",
  'net.advice.allGood': 'Everything looks fine.',
  'net.again': 'Test again',
  'net.copy': 'Copy results',
  'net.copied': 'Results copied.',

  'status.focusing': 'Focusing',
  'status.break': 'On break',
  'status.brb': 'Be right back',

  'phase.idle': 'Ready',
  'phase.focus': 'Focus',
  'phase.shortBreak': 'Short break',
  'phase.longBreak': 'Long break',
  'timer.paused': 'Paused',
  'timer.start': 'Start focus',
  'timer.pause': 'Pause',
  'timer.resume': 'Resume',
  'timer.skip': 'Skip to next',
  'timer.reset': 'Reset timer',
  'timer.settings': 'Timer settings',
  'timer.settingsTitle': 'Timer settings (for everyone)',
  'timer.focusMin': 'Focus (min)',
  'timer.shortBreakMin': 'Short break (min)',
  'timer.longBreakMin': 'Long break (min)',
  'timer.longEvery': 'Long break every',
  'timer.autoMute': "Mute everyone's mic when focus starts",
  'timer.autoStart': 'Start the next block automatically',
  'timer.confirmSkip': "Skip the rest of this focus block for everyone? Nobody gets the whole-block bonus for it.",
  'timer.confirmReset': 'Reset the timer for everyone?',
  'timer.metaIdle': '{focus} min focus · {short} min break',
  'timer.meta': '🍅 {done} done · long break every {every}',
  'timer.by.start': '{name} started the timer',
  'timer.by.pause': '{name} paused the timer',
  'timer.by.skip': '{name} skipped ahead',
  'timer.by.reset': '{name} reset the timer',
  'timer.by.settings': '{name} changed the timer settings',
  'timer.focusMuted': 'Focus time. Your mic was muted; unmute any time you need to talk.',
  'timer.focusStarted': 'Focus time! 🎯',
  'timer.breakStarted': 'Break time! ☕',

  'notify.focusTitle': 'Focus time 🎯',
  'notify.focusBody': '{min} minutes. You can do it.',
  'notify.breakTitle': 'Break time ☕',
  'notify.breakBody': 'Rest for {min} minutes.',
  'notify.awayTitle': 'Still focusing?',
  'notify.awayBody': '{left} left in this focus block.',
  'notify.rewardTitle': 'Focus block done 🍅',
  'notify.rewardBody': 'Come back to claim {points} ⭐.',

  'focus.welcomeBack': 'Welcome back! You were away for {time}.',
  'focus.dontRemind': "Don't remind me",
  'focusView.working': 'Working on: {goal}',
  'focusView.noGoal': 'Tip: set a goal in the Focus tab.',
  'focusView.nextTask': 'Next task: {task}',
  'focusView.note.one': "Others can still see you. You're the only one here.",
  'focusView.note.other': 'Others can still see you. {n} people here.',

  'breakTips.another': 'Another idea',
  'breakTips.label': 'Break idea:',

  'tabs.focus': 'Focus',
  'tabs.chat': 'Chat',
  'tabs.progress': 'Progress',

  'goal.title': 'What are you working on?',
  'goal.placeholder': 'e.g. Chapter 4 problem set',
  'goal.hint': "Shown under your video so others know what you're up to.",

  'tasks.title': 'Tasks',
  'tasks.placeholder': 'Add a task',
  'tasks.add': 'Add task',
  'tasks.delete': 'Delete task',
  'tasks.empty': 'No tasks yet. Break your work into small steps.',
  'tasks.clearDone': 'Clear finished tasks',
  'tasks.doneToast': 'Nice, task done! ✅',
  'tasks.celebrate': '🎉 {name} finished a task!',

  'sound.title': 'Background sound',
  'sound.volume': 'Volume',
  'sound.hint': 'Only you can hear this.',
  'sound.off': 'Off',
  'sound.white': 'White noise',
  'sound.pink': 'Pink noise',
  'sound.brown': 'Brown noise',
  'sound.rain': 'Rain',
  'sound.waves': 'Waves',

  'chat.placeholder': 'Message the room',
  'chat.send': 'Send',
  'chat.empty': 'No messages yet. Say hi 👋',
  'chat.tooFast': "You're sending messages too fast. Wait a moment.",

  'points.unit': 'points',
  'points.title': 'Your points',
  'points.gameTeaser': 'Points will be used in a raising game. Coming later.',
  'points.howTitle': 'How to earn ⭐',
  'points.historyTitle': 'Recent points',
  'points.historyEmpty': 'Nothing yet. Finish a focus block to earn your first points.',
  'rules.perMinute': '+{n} ⭐ for every minute you focus during a focus block.',
  'rules.fullBlock': '+{n} ⭐ when you finish a whole block (at least {pct}% of it).',
  'rules.dailyGoal': '+{n} ⭐ when you reach your daily goal (once a day).',
  'rules.claim': "After each block, click Claim. New focus time doesn't count until you do, so the timer can't earn points for you while you're away.",
  'rules.status': 'Time spent on "Be right back" or "On break" doesn\'t count.',

  'session.earning': 'This block: {min} min · +{points} ⭐',
  'session.notEarningBrb': 'Not counting while you are away',
  'session.notEarningBreak': 'Not counting during your break',
  'session.claim': '⭐ Claim your points to keep earning',
  'session.otherTab': 'Focus time is being counted in another tab',
  'session.paused': 'Timer paused',
  'session.idle': 'Start a focus block to earn points.',

  'reward.title': 'Your points are ready!',
  'reward.hint': 'Claim to keep earning. New focus time counts after you claim.',
  'reward.claim': 'Claim +{points} ⭐',
  'reward.focus': 'Focused {min} min',
  'reward.fullBlock': 'Finished the whole block',
  'reward.dailyGoal': 'Reached your daily goal ({min} min)',
  'reward.claimed': '+{points} ⭐ added!',

  'ledger.focus': 'Focus {min} min',
  'ledger.fullBlock': 'whole block',
  'ledger.dailyGoal': 'daily goal',

  'stats.today': 'Today',
  'stats.focusMinutes': 'focus minutes',
  'stats.blocks': 'full focus blocks',
  'stats.streakUnit': 'day streak',
  'stats.tabAways': 'tab switches',
  'stats.dailyGoal': 'Daily goal',
  'stats.goalText': '{done} of {goal} min today',
  'stats.goalDone': 'Goal reached today 🎉',
  'stats.minutes': '{n} min',

  'prefs.title': 'Settings',
  'prefs.tabNudge': 'Remind me when I switch tabs during focus',
  'prefs.shareTasks': 'Tell the room when I finish a task',
  'prefs.notifications': 'Turn on browser notifications',
  'prefs.notificationsOn': 'Browser notifications are on',
  'prefs.notificationsBlocked': 'Notifications are blocked in your browser settings',
  'prefs.notificationsUnsupported': "This browser doesn't support notifications",
  'prefs.localOnly': 'Points, stats and tasks are saved in this browser only.',

  'time.minSec': '{m} min {s} s',
  'time.sec': '{s} s',

  'breakTips.items': [
    '👀 20-20-20: look at something about 20 feet (6 m) away for 20 seconds.',
    '🧘 Roll your shoulders and stretch your neck.',
    '💧 Drink a glass of water.',
    '🚶 Stand up and walk around for a minute.',
    '🌬️ Take five slow, deep breaths.',
    '🪟 Look out of a window and rest your eyes.',
    '🙆 Stretch your arms above your head.',
    '🍎 Grab a healthy snack.',
    "✍️ Jot down what you'll do in the next block.",
    '😌 Close your eyes for 30 seconds.',
  ],
};

const zh = {
  'lang.switchTo': 'English',
  'common.yourName': '你的名字',
  'common.namePlaceholder': '例如：小林',
  'common.back': '返回',
  'common.cancel': '取消',
  'common.save': '保存',
  'common.guest': '访客',
  'common.close': '关闭',

  'home.title': '一起安静地自习',
  'home.subtitle': '开一个房间，打开摄像头，和朋友一起专注。共享番茄钟让大家保持同一节奏，每专注一分钟都能获得积分。',
  'home.create': '创建新房间',
  'home.or': '或加入已有房间',
  'home.codePlaceholder': '房间号或邀请链接',
  'home.codeLabel': '房间号',
  'home.join': '加入',
  'home.needCode': '请输入房间号，或粘贴邀请链接。',
  'home.badCode': '这不像是房间号。房间号的格式类似 quiet-fox-42。',
  'home.f1.title': '面对面自习',
  'home.f1.body': '打开摄像头和麦克风。进房间时默认静音，保持安静。',
  'home.f2.title': '共享番茄钟',
  'home.f2.body': '一起专注、一起休息。专注开始时自动静音。',
  'home.f3.title': '专注工具',
  'home.f3.body': '学习目标、任务清单、背景白噪音、休息建议和免打扰模式。',
  'home.f4.title': '赚取积分',
  'home.f4.body': '每专注一分钟得 ⭐，以后可以在养成游戏里使用。',

  'lobby.title': '准备进入',
  'lobby.cameraOff': '摄像头已关闭',
  'lobby.camera': '摄像头',
  'lobby.microphone': '麦克风',
  'lobby.noCamera': '未找到摄像头',
  'lobby.noMicrophone': '未找到麦克风',
  'lobby.device': '设备 {n}',
  'lobby.mic.muted': '进入房间时麦克风默认静音（自习室礼仪）。说句话试试：麦克风收到声音时，视频左下角的绿色音量条会动。',
  'lobby.mic.heard': '✓ 麦克风正常。进入后默认静音，想说话时点房间里的麦克风按钮。',
  'lobby.mic.on': '麦克风已打开，进入后其他人就能听到你。',
  'lobby.micLevel': '麦克风音量',
  'lobby.testSpeaker': '播放测试声音',
  'lobby.join': '进入房间',
  'lobby.joining': '正在进入…',
  'lobby.roomFull': '房间已满（最多 {max} 人），换个房间试试吧。',
  'lobby.joinFailed': '无法进入房间，请检查网络后重试。',

  'media.denied': '摄像头或麦克风权限被拒绝。你仍然可以进入房间，使用计时器和聊天。如需开启，请在浏览器的网站设置里允许访问。',
  'media.notfound': '没有找到摄像头或麦克风。你仍然可以进入房间，使用计时器和聊天。',
  'media.inuse': '摄像头或麦克风正被其他应用占用，请关闭后重试。',
  'media.insecure': '摄像头和麦克风只能在安全地址（https://）或 localhost 上使用。',
  'media.unknown': '无法启动摄像头或麦克风。',
  'media.camFailed': '无法打开摄像头。',
  'media.micFailed': '无法打开麦克风。',

  'controls.micOn': '关闭麦克风',
  'controls.micOff': '打开麦克风',
  'controls.camOn': '关闭摄像头',
  'controls.camOff': '打开摄像头',
  'focusView.toggle': '免打扰模式',

  'room.copyLink': '复制邀请链接',
  'room.linkCopied': '邀请链接已复制，发给朋友吧！',
  'room.copyFailed': '请复制这个链接：{url}',
  'room.people.other': '{n} 人在自习',
  'room.you': '{name}（你）',
  'room.leave': '离开',
  'room.reconnecting': '连接已断开，正在重新连接…',
  'room.connecting': '连接中…',
  'room.connectHelp': '连不上 · 为什么？',
  'room.connectToast': '和 {name} 的视频连不上，通常是需要一个中继服务器（TURN）。',
  'room.check': '检查',
  'room.netCheck': '连接检查',
  'room.soundBlocked': '浏览器拦截了房间里的声音。',
  'room.turnOnSound': '打开声音',
  'room.mutedHint': '你现在是静音状态，别人听不到你。',
  'room.unmute': '取消静音',
  'room.joined': '{name} 加入了房间',
  'room.left': '{name} 离开了房间',
  'room.brb': '马上回来',
  'net.title': '连接检查',
  'net.intro': '视频和声音是在浏览器之间直接传输的。有些网络会挡住这种直连，这时需要中继服务器（TURN）来转发。',
  'net.yourNetwork': '你的网络',
  'net.server.ok': '已连接房间服务器',
  'net.server.bad': '没有连上房间服务器',
  'net.testing': '测试中…',
  'net.stun.ok': '找到了你的公网地址（STUN）',
  'net.stun.bad': '连不上 STUN 服务器，这个网络很难直接连接别人',
  'net.turn.ok': '中继服务器可用（TURN）',
  'net.turn.none': '这个网站还没有配置中继服务器（TURN）',
  'net.turn.bad': '从这个网络连不上中继服务器（TURN）',
  'net.people': '房间里的人',
  'net.nobody': '房间里还没有其他人。',
  'net.peer.direct': '直接连接',
  'net.peer.relay': '通过中继连接',
  'net.peer.connecting': '连接中…',
  'net.peer.failed': '连不上',
  'net.advice.noTurn': '不在同一个网络的人（比如在别的国家、用校园网或公司网、用手机流量）经常需要中继才能连上。网站管理员可以免费配置一个，见 README 里的"TURN"部分。',
  'net.advice.turnBlocked': '你的网络可能挡住了中继服务器，可以换个网络试试，比如手机热点。',
  'net.advice.peerFailed': '如果还是连不上某个人，请对方也打开这个检查，可能是对方的网络有限制。',
  'net.advice.allGood': '一切正常。',
  'net.again': '重新测试',
  'net.copy': '复制结果',
  'net.copied': '结果已复制。',

  'status.focusing': '专注中',
  'status.break': '休息中',
  'status.brb': '马上回来',

  'phase.idle': '准备开始',
  'phase.focus': '专注',
  'phase.shortBreak': '短休息',
  'phase.longBreak': '长休息',
  'timer.paused': '已暂停',
  'timer.start': '开始专注',
  'timer.pause': '暂停',
  'timer.resume': '继续',
  'timer.skip': '跳到下一段',
  'timer.reset': '重置计时器',
  'timer.settings': '计时器设置',
  'timer.settingsTitle': '计时器设置（对所有人生效）',
  'timer.focusMin': '专注（分钟）',
  'timer.shortBreakMin': '短休息（分钟）',
  'timer.longBreakMin': '长休息（分钟）',
  'timer.longEvery': '每几轮长休息一次',
  'timer.autoMute': '专注开始时把所有人静音',
  'timer.autoStart': '自动开始下一段',
  'timer.confirmSkip': '要为所有人跳过这段专注吗？这样大家都拿不到完整时段奖励。',
  'timer.confirmReset': '要为所有人重置计时器吗？',
  'timer.metaIdle': '专注 {focus} 分钟 · 休息 {short} 分钟',
  'timer.meta': '🍅 已完成 {done} 个 · 每 {every} 个长休息一次',
  'timer.by.start': '{name} 开始了计时',
  'timer.by.pause': '{name} 暂停了计时',
  'timer.by.skip': '{name} 跳到了下一段',
  'timer.by.reset': '{name} 重置了计时器',
  'timer.by.settings': '{name} 修改了计时器设置',
  'timer.focusMuted': '专注时间到，已为你静音。需要说话时可以随时打开麦克风。',
  'timer.focusStarted': '专注时间到！🎯',
  'timer.breakStarted': '休息时间到！☕',

  'notify.focusTitle': '专注时间 🎯',
  'notify.focusBody': '{min} 分钟，加油！',
  'notify.breakTitle': '休息时间 ☕',
  'notify.breakBody': '休息 {min} 分钟吧。',
  'notify.awayTitle': '还在专注吗？',
  'notify.awayBody': '这段专注还剩 {left}。',
  'notify.rewardTitle': '一个番茄钟完成 🍅',
  'notify.rewardBody': '回来领取 {points} ⭐ 吧。',

  'focus.welcomeBack': '欢迎回来！你离开了 {time}。',
  'focus.dontRemind': '不再提醒',
  'focusView.working': '正在做：{goal}',
  'focusView.noGoal': '小提示：在「专注」页设置一个学习目标。',
  'focusView.nextTask': '下一个任务：{task}',
  'focusView.note.other': '其他人仍然能看到你。房间里有 {n} 人。',

  'breakTips.another': '换一个',
  'breakTips.label': '休息建议：',

  'tabs.focus': '专注',
  'tabs.chat': '聊天',
  'tabs.progress': '进度',

  'goal.title': '你在做什么？',
  'goal.placeholder': '例如：第四章习题',
  'goal.hint': '会显示在你的视频下方，让大家知道你在忙什么。',

  'tasks.title': '任务清单',
  'tasks.placeholder': '添加任务',
  'tasks.add': '添加任务',
  'tasks.delete': '删除任务',
  'tasks.empty': '还没有任务。把要做的事拆成小步骤吧。',
  'tasks.clearDone': '清除已完成的任务',
  'tasks.doneToast': '太棒了，又完成一个任务！✅',
  'tasks.celebrate': '🎉 {name} 完成了一个任务！',

  'sound.title': '背景声音',
  'sound.volume': '音量',
  'sound.hint': '只有你自己能听到。',
  'sound.off': '关闭',
  'sound.white': '白噪音',
  'sound.pink': '粉红噪音',
  'sound.brown': '棕色噪音',
  'sound.rain': '雨声',
  'sound.waves': '海浪',

  'chat.placeholder': '给大家发消息',
  'chat.send': '发送',
  'chat.empty': '还没有消息，打个招呼吧 👋',
  'chat.tooFast': '消息发得太快了，请稍等一下。',

  'points.unit': '积分',
  'points.title': '我的积分',
  'points.gameTeaser': '积分以后可以在养成游戏里使用，敬请期待。',
  'points.howTitle': '如何获得 ⭐',
  'points.historyTitle': '最近的积分',
  'points.historyEmpty': '还没有积分。完成一个专注时段就能拿到第一笔积分。',
  'rules.perMinute': '专注时段内，每专注 1 分钟得 {n} ⭐。',
  'rules.fullBlock': '完整完成一个专注时段（至少 {pct}%）额外得 {n} ⭐。',
  'rules.dailyGoal': '达成每日目标额外得 {n} ⭐（每天一次）。',
  'rules.claim': '每个时段结束后点「领取」。领取之前新的专注时间不计入，这样你离开时计时器不会替你刷积分。',
  'rules.status': '状态为「马上回来」或「休息中」的时间不计入。',

  'session.earning': '本时段：{min} 分钟 · +{points} ⭐',
  'session.notEarningBrb': '离开期间不计时',
  'session.notEarningBreak': '休息期间不计时',
  'session.claim': '⭐ 领取积分后继续累计',
  'session.otherTab': '专注时间正在另一个标签页中计算',
  'session.paused': '计时已暂停',
  'session.idle': '开始一个专注时段来赚积分吧。',

  'reward.title': '积分可以领取啦！',
  'reward.hint': '领取后才会继续累计新的专注时间。',
  'reward.claim': '领取 +{points} ⭐',
  'reward.focus': '专注了 {min} 分钟',
  'reward.fullBlock': '完整完成一个时段',
  'reward.dailyGoal': '达成每日目标（{min} 分钟）',
  'reward.claimed': '+{points} ⭐ 已到账！',

  'ledger.focus': '专注 {min} 分钟',
  'ledger.fullBlock': '完整时段',
  'ledger.dailyGoal': '每日目标',

  'stats.today': '今天',
  'stats.focusMinutes': '专注分钟',
  'stats.blocks': '完整专注时段',
  'stats.streakUnit': '天连续打卡',
  'stats.tabAways': '切换标签页次数',
  'stats.dailyGoal': '每日目标',
  'stats.goalText': '今天已专注 {done} / {goal} 分钟',
  'stats.goalDone': '今天的目标已达成 🎉',
  'stats.minutes': '{n} 分钟',

  'prefs.title': '设置',
  'prefs.tabNudge': '专注时切换标签页要提醒我',
  'prefs.shareTasks': '完成任务时告诉房间里的人',
  'prefs.notifications': '开启浏览器通知',
  'prefs.notificationsOn': '浏览器通知已开启',
  'prefs.notificationsBlocked': '通知已在浏览器设置中被屏蔽',
  'prefs.notificationsUnsupported': '这个浏览器不支持通知',
  'prefs.localOnly': '积分、统计和任务只保存在这个浏览器里。',

  'time.minSec': '{m} 分 {s} 秒',
  'time.sec': '{s} 秒',

  'breakTips.items': [
    '👀 20-20-20：看向 6 米外的地方 20 秒。',
    '🧘 转转肩膀，拉伸一下脖子。',
    '💧 喝一杯水。',
    '🚶 站起来走动一分钟。',
    '🌬️ 慢慢地深呼吸五次。',
    '🪟 看看窗外，让眼睛休息一下。',
    '🙆 双手举过头顶，伸个懒腰。',
    '🍎 吃点健康的小零食。',
    '✍️ 写下下一个番茄钟要做什么。',
    '😌 闭上眼睛休息 30 秒。',
  ],
};

const STRINGS = { en, zh };
const listeners = new Set();

function detectLanguage() {
  const saved = loadProfile().lang;
  if (saved === 'en' || saved === 'zh') return saved;
  return (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

let lang = detectLanguage();

export function getLang() {
  return lang;
}

export function locale() {
  return lang === 'zh' ? 'zh-CN' : 'en-US';
}

function lookup(key) {
  return STRINGS[lang][key] ?? en[key];
}

/** Translate `key`, filling {placeholders} from `vars`. */
export function t(key, vars = {}) {
  const template = lookup(key);
  if (typeof template !== 'string') return key;
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
}

/** Plural-aware translate: uses `key.one` when n === 1 (if it exists), else `key.other`. */
export function tn(key, n, vars = {}) {
  // Only use a ".one" form the current language defines (Chinese has none).
  const form = n === 1 && STRINGS[lang][`${key}.one`] ? `${key}.one` : `${key}.other`;
  return t(form, { n, ...vars });
}

export function tList(key) {
  const list = lookup(key);
  return Array.isArray(list) ? list : [];
}

/** 133000 -> "2 min 13 s" */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? t('time.minSec', { m, s }) : t('time.sec', { s });
}

export function applyI18n(root = document) {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  for (const node of root.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  for (const node of root.querySelectorAll('[data-i18n-placeholder]')) node.placeholder = t(node.dataset.i18nPlaceholder);
  for (const node of root.querySelectorAll('[data-i18n-title]')) {
    const text = t(node.dataset.i18nTitle);
    node.title = text;
    node.setAttribute('aria-label', text);
  }
  for (const node of root.querySelectorAll('[data-lang-toggle]')) node.textContent = t('lang.switchTo');
}

export function setLang(next) {
  if (next !== 'en' && next !== 'zh') return;
  lang = next;
  saveProfile({ lang });
  applyI18n();
  for (const callback of listeners) callback(lang);
}

export function toggleLang() {
  setLang(lang === 'en' ? 'zh' : 'en');
}

/** Run `callback` whenever the language changes (to redraw dynamic text). */
export function onLangChange(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
