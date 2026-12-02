/**
 * wechaty-bridge.js — 用 wechaty 把微信消息接到网关的示例（可选）
 *
 * 说明：这是一个「参考示例」，不在本工具运行范围内。你自己部署时使用。
 * wechaty 需单独安装（npm i wechaty）并登录一个微信账号，存在账号风险。
 *
 * 用法：
 *   1) 先启动网关： DEEPSEEK_API_KEY=sk-xxx node server.js
 *   2) 装依赖：     npm i wechaty
 *   3) 运行：       GATEWAY=http://127.0.0.1:8848 node wechaty-bridge.js
 *   4) 扫码登录后，私聊机器人说「午饭 35」即可记账。
 */

'use strict';
const { WechatyBuilder } = require('wechaty');

const GATEWAY = process.env.GATEWAY || 'http://127.0.0.1:8848';

// 只响应私聊文本；群里需 @机器人可在 message 判断里扩展
async function forwardToGateway(text, userId) {
  const resp = await fetch(GATEWAY + '/api/message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, userId })
  });
  const data = await resp.json();
  if (data.error) return '⚠️ ' + data.error;
  let reply = data.reply || '';
  if (data.action === 'add' && !data.committed && data.transactions && data.transactions.length) {
    // 网关未 autoCommit 时，把待确认信息拼进回复（也可在此直接再调一次带 autoCommit:true）
    const lines = data.transactions.map(t => `${t.type === 'income' ? '收入' : '支出'} ¥${t.amount} ${t.note || ''}`);
    reply += '\n' + lines.join('\n') + '\n（回复「确认」自动记账需在网关开 AUTO_COMMIT=1）';
  }
  return reply.trim();
}

const bot = WechatyBuilder.build({ name: 'money-book-bot' });

bot.on('login', user => console.log(`✅ ${user} 已登录微信`));
bot.on('logout', user => console.log(`❌ ${user} 已登出`));
bot.on('scan', (qrcode, status) => {
  console.log(`请扫码登录（${status}）：https://wechaty.js.org/qrcode/${encodeURIComponent(qrcode)}`);
});

bot.on('message', async (msg) => {
  try {
    if (msg.self()) return;
    const talker = msg.talker();
    if (!talker || talker.type() !== bot.Contact.Type.Individual) return; // 仅私聊
    const text = msg.text().trim();
    if (!text) return;
    const reply = await forwardToGateway(text, talker.id);
    if (reply) await msg.say(reply);
  } catch (e) {
    console.error('消息处理失败:', e);
  }
});

bot.start().then(() => console.log('机器人已启动，等待登录…'));
