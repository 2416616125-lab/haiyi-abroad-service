/**
 * 通用 UI 工具：图标、格式化、状态映射、弹层、提示与表单辅助。
 * 所有页面共用这一层，保证同一状态在各页面显示同样的措辞与颜色。
 */

/* ------------------------------------------------------------------ 基础 */

export function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function nl2br(text) {
  return esc(text).replace(/\n/g, '<br>');
}

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/* ------------------------------------------------------------------ 图标 */

const ICONS = {
  home: 'M3 10.5 12 3l9 7.5M5 9.5V21h5v-6h4v6h5V9.5',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  calendar: 'M8 3v4M16 3v4M3 9h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  chat: 'M21 12a8 8 0 0 1-8 8H8l-4 3v-5.5A8 8 0 1 1 21 12Z',
  shield: 'M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z',
  users: 'M16 20v-1.5A4.5 4.5 0 0 0 11.5 14h-4A4.5 4.5 0 0 0 3 18.5V20M9.5 10.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM21 20v-1.5a4.5 4.5 0 0 0-3.3-4.3M16.5 3.6a3.5 3.5 0 0 1 0 6.8',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5ZM14 3v5h5M9 13h6M9 17h4',
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1v.3a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-2.8-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3 15.4h-.3a2 2 0 1 1 0-4h.2A1.6 1.6 0 0 0 4 8.6l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.5 4.7V4.4a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7h.3a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1Z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  menu: 'M3 6h18M3 12h18M3 18h18',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6.5 6.5l2.5 2.5M15 15l2.5 2.5M17.5 6.5 15 9M9 15l-2.5 2.5',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  arrowLeft: 'M19 12H5M11 18l-6-6 6-6',
  book: 'M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2V5ZM9 3v18M13 8h4M13 12h4',
  cap: 'M22 9 12 4 2 9l10 5 10-5ZM6 11.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5',
  building: 'M4 21V6l8-3v18M12 21h8V10l-8-3M7.5 9h1M7.5 13h1M7.5 17h1M15.5 12h1M15.5 16h1',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 2.4 17.3A2 2 0 0 0 4.1 20h15.8a2 2 0 0 0 1.7-2.7L13.7 3.9a2 2 0 0 0-3.4 0Z',
  check: 'M20 6 9 17l-5-5',
  x: 'M18 6 6 18M6 6l12 12',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M21 12a9 9 0 1 1-3-6.7M21 3v6h-6',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3.5 2',
  pin: 'M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11ZM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  phone: 'M6.5 3h3l2 4-2.5 1.5a12 12 0 0 0 6.5 6.5L17 12.5l4 2v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.2 2 2 0 0 1 6.5 3Z',
  mail: 'M3 6h18v12H3zM3 6l9 7 9-7',
  link: 'M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
  layers: 'M12 3 3 7.5 12 12l9-4.5L12 3ZM3 12.5 12 17l9-4.5M3 17 12 21l9-4',
  wallet: 'M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8ZM3 10h18M16.5 14.5h2',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z',
  play: 'M9 6.2v11.6l9.5-5.8L9 6.2Z',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
};

const FILLED_ICONS = new Set(['play']);

export function icon(name, size = 18, extraClass = '') {
  const path = ICONS[name] || ICONS.dots;
  return `<svg class="${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${FILLED_ICONS.has(name) ? 'currentColor' : 'none'}"
    stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true"><path d="${path}"/></svg>`;
}

/* ------------------------------------------------------------------ 格式化 */

export function fmtDate(value) {
  if (!value) return '—';
  const text = String(value).slice(0, 10);
  return text.replace(/-/g, '.');
}

export function fmtDateShort(value) {
  if (!value) return '—';
  const text = String(value).slice(0, 10);
  const [, month, day] = text.split('-');
  return `${Number(month)}/${Number(day)}`;
}

export function fmtDateTime(value) {
  if (!value) return '—';
  const text = String(value).replace('T', ' ');
  return text.slice(0, 16);
}

export function fmtTime(value) {
  if (!value) return '';
  return String(value).replace('T', ' ').slice(11, 16);
}

export function fromNow(value) {
  if (!value) return '—';
  // 后端已经把系统时间换算成北京时间再返回，这里直接按本地时间解析；
  // 再补 Z 会被当成 UTC，反而差 8 小时。
  const time = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(time.getTime())) return fmtDate(value);
  const diff = (Date.now() - time.getTime()) / 1000;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`;
  return fmtDate(value);
}

export function weekdayLabel(value) {
  const date = new Date(String(value).slice(0, 10));
  if (Number.isNaN(date.getTime())) return '';
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()];
}

export function num(value, digits = 1) {
  const number = Number(value);
  if (Number.isNaN(number)) return '—';
  return number.toFixed(digits).replace(/\.0+$/, '');
}

export function todayISO() {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60000).toISOString().slice(0, 10);
}

export function toDateTimeLocal(date = new Date()) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 16);
}

export function initials(name) {
  if (!name) return '·';
  return String(name).trim().slice(0, 1);
}

/* ------------------------------------------------------------------ 状态映射 */

const META = {
  leave: {
    PENDING: ['待审批', 'badge-warn'],
    APPROVED: ['已通过', 'badge-ok'],
    REJECTED: ['已驳回', 'badge-danger'],
    CANCELLED: ['已撤回', 'badge-plain'],
  },
  ticket: {
    PENDING: ['待处理', 'badge-warn'],
    PROCESSING: ['处理中', 'badge-info'],
    RESOLVED: ['已解决', 'badge-ok'],
  },
  alert: {
    OPEN: ['待介入', 'badge-danger'],
    FOLLOWING_UP: ['跟进中', 'badge-warn'],
    RESOLVED: ['已解除', 'badge-ok'],
  },
  risk: {
    HIGH: ['高风险', 'badge-danger'],
    MEDIUM: ['中风险', 'badge-warn'],
    LOW: ['低风险', 'badge-ok'],
  },
  lead: {
    NEW: ['新线索', 'badge-info'],
    FOLLOWING_UP: ['跟进中', 'badge-warn'],
    SIGNED: ['已签约', 'badge-ok'],
    LOST: ['已流失', 'badge-plain'],
  },
  event: {
    DRAFT: ['草稿', 'badge-plain'],
    PUBLISHED: ['已发布', 'badge-ok'],
    CANCELLED: ['已取消', 'badge-danger'],
    FINISHED: ['已结束', 'badge-plain'],
  },
  account: {
    ACTIVE: ['正常', 'badge-ok'],
    DISABLED: ['已停用', 'badge-danger'],
  },
  enrollment: {
    ACTIVE: ['在读', 'badge-ok'],
    GRADUATED: ['已毕业', 'badge-plain'],
    WITHDRAWN: ['已退学', 'badge-danger'],
  },
  registration: {
    REGISTERED: ['已报名', 'badge-info'],
    ATTENDED: ['已参加', 'badge-ok'],
    CANCELLED: ['已取消', 'badge-plain'],
  },
  assignment: {
    CLASS_TEACHER: ['班主任', 'badge-info'],
    SUPPORT: ['协助', 'badge-plain'],
  },
};

export const ROLE_LABEL = {
  STUDENT: '学员',
  ADVISOR: '顾问',
  CLASS_TEACHER: '班主任',
  LEADER: '领导',
  ADMIN: '管理员',
};

export function badge(kind, code, fallback) {
  const meta = META[kind] && META[kind][code];
  const [label, cls] = meta || [fallback || code || '—', 'badge-plain'];
  return `<span class="badge ${cls} badge-dot">${esc(label)}</span>`;
}

export function statusLabel(kind, code) {
  const meta = META[kind] && META[kind][code];
  return meta ? meta[0] : code || '—';
}

export function roleLabels(roles = []) {
  return roles.map((code) => ROLE_LABEL[code] || code);
}

/* ------------------------------------------------------------------ 提示 */

function toastRoot() {
  return document.getElementById('toast-root');
}

export function toast(message, type = 'ok') {
  const root = toastRoot();
  if (!root) return;
  const node = document.createElement('div');
  node.className = `toast toast--${type}`;
  node.innerHTML = `${icon(type === 'err' ? 'alert' : 'check', 16)}<span>${esc(message)}</span>`;
  root.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .2s, transform .2s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(-6px)';
    setTimeout(() => node.remove(), 220);
  }, type === 'err' ? 4200 : 2600);
}

/* ------------------------------------------------------------------ 弹层 */

let openLayers = 0;
const openClosers = new Set();

/**
 * 关闭所有还没关掉的弹层。
 *
 * 弹层挂在 `#overlay-root`（不在 `#app` 内），路由切换不会自动清掉；
 * 残留的 `.modal-mask` 会一直盖在页面上，表现为整页发灰、模糊、重影。
 * 因此每次渲染新页面前都强制收一遍，并同步解绑键盘监听。
 */
export function closeAllModals() {
  [...openClosers].forEach((closer) => {
    try { closer(); } catch { /* 单个弹层关闭失败不影响其他弹层 */ }
  });
  openClosers.clear();
  const host = document.getElementById('overlay-root');
  if (host) host.innerHTML = '';
  openLayers = 0;
  document.body.style.overflow = '';
}

export function openModal({ title, subtitle = '', body = '', footer = '', wide = false, onMount }) {
  const layer = document.createElement('div');
  layer.className = 'modal-mask';
  layer.innerHTML = `
    <div class="modal ${wide ? 'modal--wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <div class="grow">
          <h3>${esc(title)}</h3>
          ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
        </div>
        <button class="btn-icon close" type="button" aria-label="关闭">${icon('x', 18)}</button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>`;

  const close = () => {
    layer.remove();
    openClosers.delete(close);
    openLayers = Math.max(0, openLayers - 1);
    if (openLayers === 0) document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };

  layer.addEventListener('click', (event) => {
    if (event.target === layer) close();
  });
  layer.querySelector('.close').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.getElementById('overlay-root').appendChild(layer);
  openClosers.add(close);
  openLayers += 1;
  document.body.style.overflow = 'hidden';

  if (onMount) onMount(layer.querySelector('.modal'), close);
  return { root: layer.querySelector('.modal'), close };
}

export function confirmDialog({ title = '确认操作', message, confirmText = '确认', danger = false }) {
  return new Promise((resolve) => {
    const modal = openModal({
      title,
      body: `<p class="muted" style="font-size:14px;line-height:1.7">${esc(message)}</p>`,
      footer: `
        <button class="btn btn-ghost btn-sm" data-act="cancel" type="button">取消</button>
        <button class="btn ${danger ? 'btn-gold' : ''} btn-sm" data-act="ok" type="button">${esc(confirmText)}</button>`,
      onMount(root, close) {
        root.querySelector('[data-act="cancel"]').addEventListener('click', () => { close(); resolve(false); });
        root.querySelector('[data-act="ok"]').addEventListener('click', () => { close(); resolve(true); });
      },
    });
    modal.root.closest('.modal-mask').addEventListener('click', (event) => {
      if (event.target.classList.contains('modal-mask')) resolve(false);
    });
  });
}

/* ------------------------------------------------------------------ 表单 */

export function formValues(form) {
  const values = {};
  Array.from(form.elements).forEach((field) => {
    if (!field.name || field.disabled) return;
    if (field.type === 'checkbox') {
      values[field.name] = field.checked;
    } else if (field.type === 'radio') {
      if (field.checked) values[field.name] = field.value;
    } else {
      values[field.name] = field.value.trim();
    }
  });
  return values;
}

/** 绑定提交：自动禁用按钮、显示错误、成功后回调。 */
export function bindSubmit(form, handler, { submitButton } = {}) {
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = submitButton || form.querySelector('[type="submit"]');
    const rawLabel = button ? button.innerHTML : '';
    if (button) {
      button.disabled = true;
      button.innerHTML = '处理中…';
    }
    try {
      await handler(formValues(form), form);
    } catch (error) {
      toast(error.message || '操作失败', 'err');
    } finally {
      if (button) {
        button.disabled = false;
        button.innerHTML = rawLabel;
      }
    }
  });
}

/* ------------------------------------------------------------------ 片段 */

export function emptyState(text, hint = '') {
  return `<div class="empty">
    ${icon('file', 30)}
    <div>${esc(text)}</div>
    ${hint ? `<div class="tiny mt-8" style="color:#A9B1B7">${esc(hint)}</div>` : ''}
  </div>`;
}

export function loadingBlock(height = 120) {
  return `<div class="skeleton" style="height:${height}px"></div>`;
}

export function skeletonList(count = 3, height = 64) {
  return `<div class="stack">${Array.from({ length: count }, () => `<div class="skeleton" style="height:${height}px"></div>`).join('')}</div>`;
}

export function pager({ total, offset, limit }, onPageAttr = 'data-page') {
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + limit, total);
  const hasPrev = offset > 0;
  const hasNext = offset + limit < total;
  return `<div class="pager">
    <span>共 ${total} 条，当前 ${from}–${to}</span>
    <div class="btns">
      <button class="btn btn-ghost btn-xs" ${hasPrev ? `${onPageAttr}="${offset - limit}"` : 'disabled'} type="button">上一页</button>
      <button class="btn btn-ghost btn-xs" ${hasNext ? `${onPageAttr}="${offset + limit}"` : 'disabled'} type="button">下一页</button>
    </div>
  </div>`;
}

/** 简易事件委托：容器内匹配选择器的元素触发回调。 */
export function delegate(root, eventName, selector, handler) {
  root.addEventListener(eventName, (event) => {
    const target = event.target.closest(selector);
    if (target && root.contains(target)) handler(target, event);
  });
}

/* ------------------------------------------------------------------ 迷你图表 */

/** 折线图（趋势）：接收 [{label, values:[a,b]}] 结构，纯 SVG 输出。 */
export function lineChart(points, { width = 620, height = 190, series = ['#12395B', '#B58A3F'], area = true } = {}) {
  if (!points.length) return emptyState('暂无趋势数据');
  const padX = 8;
  const padY = 16;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const max = Math.max(1, ...points.flatMap((point) => point.values));
  const stepX = points.length > 1 ? innerW / (points.length - 1) : 0;

  const paths = series.map((color, index) => {
    const coords = points.map((point, i) => {
      const value = point.values[index] || 0;
      const x = padX + stepX * i;
      const y = padY + innerH - (value / max) * innerH;
      return [x, y];
    });
    const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const fill = area && index === 0
      ? `<path d="${line} L${coords[coords.length - 1][0].toFixed(1)},${padY + innerH} L${padX},${padY + innerH} Z" fill="url(#grad-${index})" opacity=".5"/>`
      : '';
    const dots = coords.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="#fff" stroke="${color}" stroke-width="1.6"/>`).join('');
    return `${fill}<path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
  }).join('');

  const grid = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const y = padY + innerH * ratio;
    return `<line x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}" stroke="#EFECE4" stroke-width="1"/>`;
  }).join('');

  const labels = points.map((point, i) => {
    if (points.length > 8 && i % 2 !== 0) return '';
    const x = padX + stepX * i;
    return `<text x="${x}" y="${height - 1}" text-anchor="middle" font-size="9.5" fill="#8A959D">${esc(point.label)}</text>`;
  }).join('');

  return `<div class="chart-box">
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none" role="img">
      <defs>
        <linearGradient id="grad-0" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${series[0]}" stop-opacity=".22"/>
          <stop offset="100%" stop-color="${series[0]}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${grid}${paths}${labels}
    </svg>
  </div>`;
}

/** 环形图：接收 [{label, value, color}]。 */
export function donutChart(items, { size = 132, thickness = 14 } = {}) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = items.map((item) => {
    const ratio = total ? item.value / total : 0;
    const dash = ratio * circumference;
    const circle = `<circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none"
      stroke="${item.color}" stroke-width="${thickness}"
      stroke-dasharray="${dash.toFixed(2)} ${(circumference - dash).toFixed(2)}"
      stroke-dashoffset="${(-offset).toFixed(2)}" stroke-linecap="butt"
      transform="rotate(-90 ${size / 2} ${size / 2})"/>`;
    offset += dash;
    return circle;
  }).join('');

  return `<div class="row" style="gap:22px;align-items:center">
    <div style="position:relative;flex:none">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
        <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="#F1EFE9" stroke-width="${thickness}"/>
        ${segments}
        <text x="${size / 2}" y="${size / 2 - 2}" text-anchor="middle" font-size="22" font-family="Songti SC,serif" fill="#12395B">${total}</text>
        <text x="${size / 2}" y="${size / 2 + 15}" text-anchor="middle" font-size="10" fill="#8A959D">合计</text>
      </svg>
    </div>
    <div class="stack" style="gap:9px;flex:1">
      ${items.map((item) => `<div class="row" style="gap:8px;justify-content:space-between">
        <span class="row" style="gap:8px"><i style="width:8px;height:8px;border-radius:2px;background:${item.color};display:inline-block"></i>
        <span class="small muted">${esc(item.label)}</span></span>
        <b class="small">${item.value}</b>
      </div>`).join('')}
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ 成绩量表 */

/**
 * 一条成绩的量表信息。
 *
 * 后端 /api/student/scores 已经返回 scale / full_mark / percent，
 * 这里保留一份同样的判断逻辑，用于接口字段缺失时兜底，保证页面不会把
 * 雅思 7 分当成百分制 7 分画进同一张图。
 */
export function scoreMeta(item = {}) {
  const score = Number(item.score ?? 0);
  if (item.scale && item.full_mark) {
    return {
      scale: item.scale,
      label: item.scale_label || '百分制',
      full: Number(item.full_mark),
      percent: Number(item.percent ?? (score / Number(item.full_mark)) * 100),
    };
  }
  const name = String(item.course_name || '');
  if (/雅思|IELTS/i.test(name)) return { scale: 'IELTS', label: '雅思 9 分制', full: 9, percent: (score / 9) * 100 };
  if (/托福|TOEFL/i.test(name)) return { scale: 'TOEFL', label: '托福 120 分制', full: 120, percent: (score / 120) * 100 };
  if (/德福|TestDaF/i.test(name)) return { scale: 'TESTDAF', label: '德福 20 分制', full: 20, percent: (score / 20) * 100 };
  if (score > 0 && score <= 9) return { scale: 'IELTS', label: '雅思 9 分制', full: 9, percent: (score / 9) * 100 };
  return { scale: 'PERCENT', label: '百分制', full: 100, percent: score };
}

/** 按量表分组求均分，返回 { PERCENT: 86.7, IELTS: 6.8 }。 */
export function groupedAverage(list = []) {
  const buckets = {};
  list.forEach((item) => {
    const meta = scoreMeta(item);
    if (!buckets[meta.scale]) buckets[meta.scale] = [];
    buckets[meta.scale].push(Number(item.score ?? 0));
  });
  const result = {};
  Object.entries(buckets).forEach(([scale, values]) => {
    if (values.length) {
      result[scale] = Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
    }
  });
  return result;
}
