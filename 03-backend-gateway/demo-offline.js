#!/usr/bin/env node
/**
 * demo-offline.js —— 无需 DeepSeek Key、无需连微信，直接在命令行模拟「微信对话记账」
 *
 * 运行：
 *   node demo-offline.js
 *
 * 它启动一个本地内存账本，循环把你的输入当作微信消息交给 ai-core 处理，
 * 模拟真实的「发消息 → 解析 → 入库 → 回复」链路，用来快速体验效果。
 * 想接真正的微信，请看 README.md 的 wechaty 方式。
 */
'use strict';
const readline = require('readline');
const core = require('./ai-core');

const store = core.makeStore(require('path').join(__dirname, 'demo-ledger.json'));

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('=== 微信记账 · 离线演示（无需 Key）===');
console.log('直接输入你说的话，例如：午饭 35 / 打车 18 / 发工资 8000 / 这个月花了多少');
console.log('输入 exit 退出。\n');

function loop() {
  rl.question('你：', async (text) => {
    if (text.trim() === 'exit') { rl.close(); return; }
    try {
      const r = await core.handleMessage(text, { store, autoCommit: true });
      console.log('小助手：' + r.reply + '\n');
    } catch (e) {
      console.log('出错了：' + e.message + '\n');
    }
    loop();
  });
}
loop();
