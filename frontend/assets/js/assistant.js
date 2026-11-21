/**
 * 智能助手（右下角漂浮窗）
 *
 * 三个身份对应三个 Dify chatflow，由后端按登录身份自动选择：
 * - 未登录访客 → 客户咨询助手（项目、政策、活动报名、留资）
 * - 学员       → 学生助手（成绩、请假、反馈、心理关怀）
 * - 员工       → 员工助手（线索、请假审批、日报、心理预警）
 *
 * 浏览器只访问本服务的 /api/assistant/*：
 * Dify 应用密钥留在服务端，登录账号（学号/工号）由服务端注入，
 * 用户不需要在对话里再报一次身份。Dify 不可用时自动降级为本地知识问答。
 */

import { assistantApi, customerApi } from './core/api.js';
import { esc, icon } from './core/ui.js';
import {
  APP_GREETING, APP_LABEL, APP_SUGGESTIONS,
  clearConversation, readConversation, renderRich, saveConversation,
} from './core/chat.js';

const state = {
  open: false,
  visible: true,
  busy: false,
  app: 'customer',
  label: APP_LABEL.customer,
  identity: null,
  online: false,
  messages: [],
  conversationId: '',
  localData: null,
  bubbleTimer: null,
  bubbleShown: false,
};

const root = () => document.getElementById('assistant-root');

/** 客服人像：漂浮按钮、面板头部与助手消息共用同一张。 */
const AGENT_AVATAR = 'assets/img/service-portrait.jpg';

/* ---------------------------------------------------------------------- 渲染 */

function messagesHtml() {
  const suggestionChips = state.messages.length <= 1
    ? `<div class="assistant-suggest">${(APP_SUGGESTIONS[state.app] || [])
        .map((text) => `<button type="button" data-suggest="${esc(text)}">${esc(text)}</button>`)
        .join('')}</div>`
    : '';

  const bubbles = state.messages
    .map((msg) => {
      if (msg.role === 'me') return `<div class="msg msg--me">${esc(msg.text)}</div>`;
      const body = msg.pending
        ? '<span class="assistant-typing"><i></i><i></i><i></i></span>'
        : renderRich(msg.text);
      return `<div class="msg-row">
        <span class="msg-avatar"><img src="${AGENT_AVATAR}" alt="" loading="lazy"></span>
        <div class="msg msg--bot">${body}</div>
      </div>`;
    })
    .join('');

  return `${bubbles}${suggestionChips}`;
}

function panelHtml() {
  const status = state.online ? '咨询顾问在线' : '在线';
  return `
    <div class="assistant-head">
      <span class="who-avatar"><img src="${AGENT_AVATAR}" alt="咨询顾问"></span>
      <div class="who">
        <b>${esc(state.label)}</b>
        <span>${esc(status)}${state.identity ? `，${esc(state.identity)}` : ''}</span>
      </div>
      <div class="tools">
        <button type="button" data-reset title="新建对话" aria-label="新建对话">${icon('refresh', 15)}</button>
        <button type="button" data-close title="收起" aria-label="收起">×</button>
      </div>
    </div>
    <div class="assistant-body">
      <div class="assistant-fallback">
        <div class="assistant-msgs" data-msgs>${messagesHtml()}</div>
        <form class="assistant-input" data-chat-form>
          <input name="message" placeholder="输入问题，回车发送"
            autocomplete="off" ${state.busy ? 'disabled' : ''}>
          <button type="submit" aria-label="发送" ${state.busy ? 'disabled' : ''}>${icon('send', 16)}</button>
        </form>
      </div>
    </div>`;
}

function scrollToBottom() {
  const box = root()?.querySelector('[data-msgs]');
  if (box) box.scrollTop = box.scrollHeight;
}

function repaint() {
  const host = root();
  if (!host) return;
  const panel = host.querySelector('[data-panel]');
  if (!panel) return;
  panel.innerHTML = panelHtml();
  bindPanel(panel);
  scrollToBottom();
}

/* ---------------------------------------------------------------------- 交互 */

async function syncStatus() {
  try {
    const info = await assistantApi.status();
    state.online = Boolean(info.enabled);
    state.app = info.app || 'customer';
    state.label = info.app_label || APP_LABEL[state.app] || '智能助手';
    state.identity = info.identity || null;
  } catch {
    state.online = false;
    state.app = 'customer';
    state.label = APP_LABEL.customer;
    state.identity = null;
  }
  state.conversationId = readConversation(state.app, state.identity);
}

/** Dify 不可用时的兜底：用后端公开接口回答项目与活动问题。 */
async function localAnswer(question) {
  if (!state.localData) {
    const [projects, events] = await Promise.all([
      customerApi.projects().catch(() => []),
      customerApi.events().catch(() => []),
    ]);
    state.localData = { projects, events };
  }
  const { projects, events } = state.localData;
  const text = question || '';
  if (/活动|讲座|报名/.test(text)) {
    const top = (events || []).slice(0, 3);
    if (!top.length) return '近期暂时没有排期的活动，可以留下联系方式，有活动我们通知您。';
    // 公开接口字段是 event_name / start_time / location，不能再用 title。
    return `近期安排：\n${top
      .map((item) => `- ${item.event_name}｜${String(item.start_time || '').replace('T', ' ')}｜${item.location || '地点待定'}`)
      .join('\n')}\n报名可在「活动讲座」页面直接提交。`;
  }
  if (/项目|升学|留学|专业/.test(text)) {
    const top = (projects || []).slice(0, 4);
    if (!top.length) return '暂时没有在招项目，建议留下联系方式由顾问跟进。';
    return `目前在招项目：\n${top
      .map((item) => `- ${item.project_name}${item.category ? `（${item.category}）` : ''}`)
      .join('\n')}\n想了解哪一条，或告诉我您的学历和意向国家，我帮您细化。`;
  }
  return '智能助手暂时未连接，我可以先回答项目和活动相关的问题；完整的政策与办理咨询请联系 020-37628058。';
}

async function send(text) {
  const content = String(text || '').trim();
  if (!content || state.busy) return;
  state.messages.push({ role: 'me', text: content });
  state.messages.push({ role: 'bot', pending: true });
  state.busy = true;
  repaint();

  try {
    if (!state.online) {
      const answer = await localAnswer(content);
      state.messages[state.messages.length - 1] = { role: 'bot', text: answer };
    } else {
      const result = await assistantApi.chat({
        message: content,
        conversation_id: state.conversationId || undefined,
        app: state.app,
      });
      if (result.conversation_id && result.conversation_id !== state.conversationId) {
        state.conversationId = result.conversation_id;
        saveConversation(state.app, state.identity, result.conversation_id);
      }
      state.messages[state.messages.length - 1] = { role: 'bot', text: result.answer };
      if (result.risk_level === 'HIGH') {
        window.dispatchEvent(new CustomEvent('yj:student-crisis'));
      }
    }
  } catch (error) {
    state.messages[state.messages.length - 1] = {
      role: 'bot',
      text: `抱歉，这次没有连通：${error.message || '请稍后再试'}。也可以直接拨打 020-37628058 联系我们。`,
    };
  } finally {
    state.busy = false;
    repaint();
  }
}

function bindPanel(panel) {
  panel.querySelector('[data-close]')?.addEventListener('click', () => close());
  panel.querySelector('[data-reset]')?.addEventListener('click', () => {
    state.messages = [{ role: 'bot', text: APP_GREETING[state.app] }];
    state.conversationId = '';
    clearConversation(state.app, state.identity);
    repaint();
  });
  panel.querySelectorAll('[data-suggest]').forEach((button) => {
    button.addEventListener('click', () => send(button.dataset.suggest));
  });
  panel.querySelector('[data-chat-form]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector('input[name="message"]');
    const value = input?.value || '';
    if (input) input.value = '';
    send(value);
  });
  const input = panel.querySelector('input[name="message"]');
  if (input && !state.busy && state.open) input.focus();
}

function close() {
  state.open = false;
  const host = root();
  if (host) host.innerHTML = '';
  mount({ visible: state.visible });
}

/** 气泡卡片：每次打开首页（含刷新）出现一次，关闭后本次停留内不再打扰。 */
const BUBBLE_DELAY = 4000;

function removeBubble() {
  window.clearTimeout(state.bubbleTimer);
  state.bubbleTimer = null;
  root()?.querySelector('[data-bubble]')?.remove();
}

function renderBubble() {
  const host = root();
  if (!host || state.open || host.querySelector('[data-bubble]')) return;
  state.bubbleShown = true;
  host.insertAdjacentHTML('beforeend', `
    <div class="assistant-bubble" data-bubble>
      <button class="assistant-bubble__close" type="button" data-bubble-close aria-label="稍后再看">×</button>
      <div class="assistant-bubble__head">
        <span class="ico ico--photo"><img src="${AGENT_AVATAR}" alt=""></span>
        <div>
          <b>想了解哪条升学路线？</b>
          <p>帮你对比三条主线，也可以直接登记咨询。</p>
        </div>
      </div>
      <div class="assistant-bubble__chips">
        <button type="button" data-bubble-prompt="新加坡本科怎么申请？">新加坡本科</button>
        <button type="button" data-bubble-prompt="德国双元制项目怎么报名？">德国双元制</button>
      </div>
    </div>`);
  host.querySelector('[data-bubble-close]')?.addEventListener('click', () => {
    removeBubble();
  });
  host.querySelectorAll('[data-bubble-prompt]').forEach((button) => {
    button.addEventListener('click', () => {
      removeBubble();
      openWith(button.dataset.bubblePrompt);
    });
  });
}

/**
 * 首页停留几秒后弹出一次。
 *
 * 只在本次页面加载里出现一次：关闭或进入对话后不再重复，但刷新页面会重新计时，
 * 这样每次打开官网都能看到入口。条件放在定时器触发时判断——mount 时身份还没同步、
 * body 的 is-home 也要等路由渲染后才加上。
 */
function scheduleBubble() {
  if (state.bubbleTimer || state.bubbleShown || state.open) return;
  state.bubbleTimer = window.setTimeout(() => {
    state.bubbleTimer = null;
    if (state.bubbleShown || state.open) return;
    if (state.app !== 'customer') return;
    if (!document.body.classList.contains('is-home')) return;
    if (window.innerWidth <= 900) return;
    renderBubble();
  }, BUBBLE_DELAY);
}

async function openWith(text) {
  await open();
  if (text) send(text);
}

async function open() {
  state.open = true;
  removeBubble();
  const host = root();
  if (!host) return;
  host.innerHTML = '<div class="assistant-panel" data-panel></div>';
  await syncStatus();
  if (!state.messages.length) state.messages = [{ role: 'bot', text: APP_GREETING[state.app] }];
  repaint();
}

/* ---------------------------------------------------------------------- 挂载 */

function mount({ visible = true } = {}) {
  state.visible = visible;
  const host = root();
  if (!host) return;
  if (!visible) {
    removeBubble();
    host.innerHTML = '';
    state.open = false;
    return;
  }
  // 已经展开时不要重置面板，避免路由切换把对话清空
  if (state.open && host.querySelector('[data-panel]')) return;
  state.open = false;
  host.innerHTML = `
    <button class="assistant-launcher" type="button" data-launcher aria-label="打开智能助手">
      <span class="ico ico--photo"><img src="${AGENT_AVATAR}" alt="咨询顾问"></span>
      <span class="txt">咨询助手</span>
      <span class="dot"></span>
    </button>`;
  host.querySelector('[data-launcher]')?.addEventListener('click', () => {
    removeBubble();
    open();
  });
  scheduleBubble();
}

export function mountAssistant(options = {}) {
  mount(options);
}

export function closeAssistant() {
  close();
}

export function openAssistant() {
  return open();
}
