/**
 * server.js — 微信网关对接层的参考实现（HTTP 服务）
 *
 * 作用：把微信消息（无论来自 wxbot / wechaty / 企业微信 / 自定义）转发给
 * ai-core，再把回复文本原样发回微信。核心只是一进一出两条消息。
 *
 * 启动：
 *   DEEPSEEK_API_KEY=sk-xxx node server.js
 *   默认监听 http://127.0.0.1:8848
 *
 * 提供两个接口：
 *   POST /api/message   { "text": "午饭35", "userId": "wxid_abc" }
 *     → { "reply": "...", "action": "add|query|chat", "transactions": [...] }
 *   GET  /api/health    → { "ok": true }
 *
 * 接入 wxbot / wechaty 时，只需在收到微信消息的回调里 POST 一段文本到这里，
 * 再把 reply 发回对应用户即可（详见 README.md）。
 */

'use strict';
const http = require('http');
const path = require('path');
const core = require('./ai-core');

const PORT = process.env.PORT || 8848;
const API_KEY = process.env.DEEPSEEK_API_KEY || '';
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
// 网关无人值守：识别到账目直接入库（true），还是返回待确认（false）
const AUTO_COMMIT = process.env.AUTO_COMMIT === '1';
// JSON 账本文件（也可换成数据库）
const store = core.makeStore(path.join(__dirname, 'ledger.json'));

// 每个微信用户的最近对话上下文（内存版，重启即清）
const historyMap = new Map();
function pushHistory(userId, role, content) {
  const arr = historyMap.get(userId) || [];
  arr.push({ role, content });
  historyMap.set(userId, arr.slice(-8));
}

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/health') {
    return sendJSON(res, 200, { ok: true, autoCommit: AUTO_COMMIT });
  }
  if (req.method === 'POST' && req.url === '/api/message') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      let payload;
      try { payload = JSON.parse(body || '{}'); }
      catch (e) { return sendJSON(res, 400, { error: 'JSON 解析失败' }); }
      const text = (payload.text || '').trim();
      const userId = payload.userId || 'anonymous';
      if (!text) return sendJSON(res, 400, { error: '缺少 text' });
      try {
        const result = await core.handleMessage(text, {
          apiKey: payload.apiKey || API_KEY,   // 允许调用方临时带 key
          model: MODEL,
          history: historyMap.get(userId) || [],
          store,
          autoCommit: payload.autoCommit != null ? !!payload.autoCommit : AUTO_COMMIT
        });
        pushHistory(userId, 'user', text);
        pushHistory(userId, 'assistant', result.reply);
        return sendJSON(res, 200, result);
      } catch (err) {
        return sendJSON(res, 500, { error: err.message || '处理失败' });
      }
    });
    return;
  }
  sendJSON(res, 404, { error: 'not found' });
});

server.listen(PORT, () => {
  console.log(`AI 记账网关已启动: http://127.0.0.1:${PORT}`);
  console.log(`  DeepSeek Key: ${API_KEY ? '已配置' : '未配置（请求需自带 apiKey）'}`);
  console.log(`  AUTO_COMMIT: ${AUTO_COMMIT}（true=直接入库，false=返回待确认）`);
});
