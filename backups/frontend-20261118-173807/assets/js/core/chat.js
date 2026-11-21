/**
 * 对话内核：三处入口共用同一套渲染与发送逻辑。
 *
 * - 官网右下角漂浮窗 → 客户咨询助手（customer）
 * - 员工工作台「指令助手」→ 员工助手（employee）
 * - 学员端「智能助手」→ 学生助手（student）
 *
 * 浏览器只请求本服务的 /api/assistant/*：Dify 应用密钥留在服务端，
 * 登录账号（学号/工号）由服务端注入，前端不需要也不应该知道密钥。
 */

import { assistantApi } from './api.js';
import { esc, icon } from './ui.js';

/** 客服人像：页内对话的助手消息统一带这张头像。 */
export const AGENT_AVATAR = 'assets/img/service-portrait.jpg';

export const APP_LABEL = {
  customer: '客户咨询助手',
  student: '学生助手',
  employee: '员工助手',
};

export const APP_GREETING = {
  customer:
    '您好，我是小俊服务的咨询助手。可以帮您了解升学项目、留学政策、近期活动，也可以直接帮您登记咨询。',
  student:
    '你好，我是你的学习助手。成绩、请假、反馈进度都可以问我；如果最近情绪不太好，也可以跟我说说。',
  employee:
    '你好，我是员工助手。客户线索、请假审批、日报、心理预警这些事务可以直接交给我。',
};

export const APP_SUGGESTIONS = {
  customer: ['你们有哪些留学项目？', '最近的讲座怎么报名？', '学费大概多少？', '公司地址在哪？'],
  student: ['帮我查一下我的成绩', '我想请假三天，怎么提交', '我的反馈处理到哪一步了', '最近压力有点大'],
  employee: ['今天有哪些待审批的请假？', '查一下我负责的客户线索', '这周团队日报提交情况', '有哪些需要关注的心理预警？'],
};

/* --------------------------------------------------------------- 轻量 Markdown */

/** 把模型返回的 Markdown 转成安全 HTML：支持表格、列表、加粗、行内代码与代码块。 */
export function renderRich(text) {
  const lines = String(text || '').split('\n');
  const out = [];
  let table = [];
  let list = [];
  let code = [];
  let inCode = false;

  const inline = (raw) =>
    esc(String(raw))
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  const flushTable = () => {
    if (!table.length) return;
    if (table.length < 2) {
      table.forEach((row) => out.push(`<p>${inline(row)}</p>`));
      table = [];
      return;
    }
    const cells = (row) => row.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
    const head = cells(table[0]);
    const body = table.slice(2).map(cells);
    out.push(
      `<div class="msg-table"><table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead>`
        + `<tbody>${body.map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`,
    );
    table = [];
  };

  const flushList = () => {
    if (!list.length) return;
    out.push(`<ul>${list.map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`);
    list = [];
  };

  const flushCode = () => {
    if (!code.length) return;
    out.push(`<pre class="msg-code">${esc(code.join('\n'))}</pre>`);
    code = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        flushList();
        flushTable();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    if (/^\|.*\|$/.test(trimmed)) {
      flushList();
      table.push(trimmed);
      continue;
    }
    if (table.length) flushTable();
    if (/^[-*]\s+/.test(trimmed) || /^\d+[.、)]\s*/.test(trimmed)) {
      list.push(trimmed.replace(/^[-*]\s+/, '').replace(/^\d+[.、)]\s*/, ''));
      continue;
    }
    flushList();
    if (!trimmed) continue;
    if (/^#{1,6}\s+/.test(trimmed)) {
      out.push(`<p class="msg-h">${inline(trimmed.replace(/^#{1,6}\s+/, ''))}</p>`);
      continue;
    }
    out.push(`<p>${inline(trimmed)}</p>`);
  }
  flushList();
  flushTable();
  flushCode();
  return out.join('') || '<p></p>';
}

/* --------------------------------------------------------------- 会话持久化 */

const convKey = (app, who) => `yj_conv_${app}_${who || 'guest'}`;

export function readConversation(app, who) {
  try {
    return localStorage.getItem(convKey(app, who)) || '';
  } catch {
    return '';
  }
}

export function saveConversation(app, who, id) {
  try {
    if (id) localStorage.setItem(convKey(app, who), id);
  } catch {
    /* 隐私模式下写不了 localStorage，会话只在当前页面有效 */
  }
}

export function clearConversation(app, who) {
  try {
    localStorage.removeItem(convKey(app, who));
  } catch {
    /* 忽略 */
  }
}

/* --------------------------------------------------------------- 状态查询 */

/** 查询后端：当前登录身份、该应用是否已配置。 */
export async function fetchAgentStatus(app) {
  try {
    const info = await assistantApi.status();
    const configured = info.configured || {};
    return {
      online: Boolean(app in configured ? configured[app] : info.enabled),
      identity: info.identity || null,
      userType: info.user_type || null,
      label: APP_LABEL[app] || info.app_label || '智能助手',
    };
  } catch {
    return { online: false, identity: null, userType: null, label: APP_LABEL[app] || '智能助手' };
  }
}

/* --------------------------------------------------------------- 页内对话 */

/**
 * 把对话控制台挂到容器里（容器需要 `.chat-console` 的高度约束）。
 *
 * options:
 * - app: 'customer' | 'student' | 'employee'
 * - greeting / suggestions / placeholder: 覆盖默认文案
 * - fallback(text): Dify 不可用或调用失败时的兜底，返回字符串则作为答复
 * - onStatus({online, identity, label}): 状态变化回调，用于页面上的徽标
 */
export function mountChat(host, options = {}) {
  if (!host) return { send: () => {}, reset: () => {}, destroy: () => {}, ask: () => {} };
  // 同一个容器可能因为路由重渲染被挂载第二次：先销毁上一次，
  // 否则两套消息列表、输入框和状态回调会叠在同一块区域里（表现为页面花屏）。
  if (typeof host.__chatDestroy === 'function') {
    try { host.__chatDestroy(); } catch { /* 上一次销毁失败也要继续新建 */ }
  }

  const app = options.app || 'customer';
  let destroyed = false;
  const state = {
    app,
    label: APP_LABEL[app] || '智能助手',
    online: false,
    identity: null,
    busy: false,
    conversationId: '',
    messages: [{ role: 'bot', text: options.greeting || APP_GREETING[app] || '' }],
    suggestions: options.suggestions || APP_SUGGESTIONS[app] || [],
    placeholder: options.placeholder || '输入问题，回车发送',
  };

  host.classList.add('chat-console');
  host.innerHTML = `
    <div class="chat-body" data-msgs></div>
    <div class="chat-suggest" data-suggest hidden></div>
    <form class="assistant-input chat-form" data-form>
      <input name="message" autocomplete="off" maxlength="2000"
        placeholder="${esc(state.placeholder)}" aria-label="对话内容">
      <button type="submit" aria-label="发送">${icon('send', 17)}</button>
    </form>`;

  const msgs = host.querySelector('[data-msgs]');
  const suggestBox = host.querySelector('[data-suggest]');
  const form = host.querySelector('[data-form]');
  const input = form.querySelector('input');
  const submitBtn = form.querySelector('button');

  const bubble = (msg) => {
    if (msg.role === 'me') return `<div class="msg msg--me">${esc(msg.text)}</div>`;
    const body = msg.pending
      ? '<span class="assistant-typing"><i></i><i></i><i></i></span>'
      : renderRich(msg.text);
    return `<div class="msg-row">
      <span class="msg-avatar"><img src="${AGENT_AVATAR}" alt="" loading="lazy"></span>
      <div class="msg msg--bot">${body}</div>
    </div>`;
  };

  function paint() {
    if (destroyed) return;
    msgs.innerHTML = state.messages.map(bubble).join('');
    const showChips = state.messages.length <= 1 && state.suggestions.length;
    suggestBox.hidden = !showChips;
    suggestBox.innerHTML = showChips
      ? state.suggestions.map((text) => `<button type="button" data-suggest="${esc(text)}">${esc(text)}</button>`).join('')
      : '';
    input.disabled = state.busy;
    submitBtn.disabled = state.busy;
    msgs.scrollTop = msgs.scrollHeight;
  }

  async function useFallback(content) {
    if (typeof options.fallback !== 'function') return '';
    try {
      return (await options.fallback(content)) || '';
    } catch {
      return '';
    }
  }

  async function resolve(content) {
    if (!state.online) {
      const alt = await useFallback(content);
      return alt || '智能助手暂时未连接，请稍后再试，或直接联系班主任 / 顾问协助处理。';
    }
    try {
      const result = await assistantApi.chat({
        message: content,
        conversation_id: state.conversationId || undefined,
        app,
      });
      if (result.conversation_id && result.conversation_id !== state.conversationId) {
        state.conversationId = result.conversation_id;
        saveConversation(app, state.identity, result.conversation_id);
      }
      return result.answer || '这次没有生成内容，换个说法再问一次吧。';
    } catch (error) {
      const alt = await useFallback(content);
      if (alt) return alt;
      throw error;
    }
  }

  async function send(text) {
    const content = String(text || '').trim();
    if (!content || state.busy) return;
    await ready;
    state.messages.push({ role: 'me', text: content });
    state.messages.push({ role: 'bot', pending: true });
    state.busy = true;
    paint();
    try {
      const answer = await resolve(content);
      state.messages[state.messages.length - 1] = { role: 'bot', text: answer };
    } catch (error) {
      state.messages[state.messages.length - 1] = {
        role: 'bot',
        text: `抱歉，这次没有连通（${error.message || '网络异常'}）。请稍后再试，紧急情况可直接联系班主任。`,
      };
    } finally {
      state.busy = false;
      paint();
    }
  }

  function reset() {
    state.messages = [{ role: 'bot', text: options.greeting || APP_GREETING[app] || '' }];
    state.conversationId = '';
    clearConversation(app, state.identity);
    paint();
    input.focus();
  }

  async function syncStatus() {
    const info = await fetchAgentStatus(app);
    state.online = info.online;
    state.identity = info.identity;
    state.label = info.label;
    state.conversationId = readConversation(app, state.identity);
    if (typeof options.onStatus === 'function') options.onStatus(info);
    return info;
  }

  const ready = syncStatus();
  ready.then(paint);

  suggestBox.addEventListener('click', (event) => {
    const button = event.target.closest('[data-suggest]');
    if (button) send(button.dataset.suggest);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value;
    input.value = '';
    send(value);
  });

  paint();

  /** 卸载对话：清空容器并标记失效，防止异步回调继续往旧节点写内容。 */
  function destroy() {
    destroyed = true;
    host.innerHTML = '';
    host.classList.remove('chat-console');
    delete host.__chatDestroy;
  }
  host.__chatDestroy = destroy;

  return {
    state,
    send,
    reset,
    destroy,
    syncStatus,
    ready,
    /** 外部按钮把一句话送进对话（如右侧「可以这样问」列表）。 */
    ask: (text) => send(text),
    focus: () => input.focus(),
  };
}
