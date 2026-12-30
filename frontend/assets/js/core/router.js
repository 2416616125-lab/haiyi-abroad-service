/**
 * 极简哈希路由：首屏骨架先出、页面内容后填，避免切换时整屏空白。
 * 路由声明集中在 main.js，这里只负责匹配、守卫与渲染。
 */

import { appShell, bindShell, publicShell, refreshNavBadges } from './layout.js';
import { closeAllModals, icon, esc } from './ui.js';

const routes = [];
let appEl = null;
let session = { user: null };
let handlers = {};

export function register(path, config) {
  routes.push({ path, ...config });
}

export function setSessionUser(user) {
  session.user = user;
}

export function getSessionUser() {
  return session.user;
}

export function setHandlers(next) {
  handlers = next;
}

export function parseHash() {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const [path, queryString] = raw.split('?');
  const query = {};
  new URLSearchParams(queryString || '').forEach((value, key) => { query[key] = value; });
  return { path: path || '/', query };
}

export function go(path, { replace = false } = {}) {
  if (replace) {
    window.location.replace(`#${path}`);
  } else if (window.location.hash !== `#${path}`) {
    window.location.hash = path;
  }
}

function matchRoute(path) {
  const exact = routes.find((route) => route.path === path);
  if (exact) return { route: exact, params: {} };

  for (const route of routes) {
    if (!route.path.includes(':')) continue;
    const keys = Array.from(route.path.matchAll(/:([^/]+)/g)).map((item) => item[1]);
    const pattern = new RegExp(`^${route.path.replace(/:[^/]+/g, '([^/]+)')}$`);
    const matched = path.match(pattern);
    if (matched) {
      return { route, params: Object.fromEntries(keys.map((key, index) => [key, decodeURIComponent(matched[index + 1])])) };
    }
  }
  return null;
}

function layoutFailure(message, detail) {
  return `<div class="wrap" style="padding:80px 0">
    <div class="card center" style="max-width:560px;margin:0 auto;padding:48px 32px">
      ${icon('alert', 34)}
      <h2 class="display" style="font-size:22px;margin:14px 0 8px">${esc(message)}</h2>
      <p class="muted small">${esc(detail || '请稍后重试，或返回首页继续浏览。')}</p>
      <div class="row mt-24" style="justify-content:center">
        <a class="btn btn-ghost btn-sm" href="#/">返回首页</a>
        <button class="btn btn-sm" type="button" onclick="location.reload()">重新加载</button>
      </div>
    </div>
  </div>`;
}

async function resolveGuard(route, ctx) {
  if (route.requiresAuth && !session.user) {
    return `/login?next=${encodeURIComponent(ctx.path)}`;
  }
  if (route.allow && !route.allow(session.user, ctx)) {
    return route.denyTo || '/';
  }
  return null;
}

export async function render() {
  if (!appEl) appEl = document.getElementById('app');
  // 上一页可能还有没关闭的弹层，先收干净，避免遮罩残留在新页面之上。
  closeAllModals();
  const { path, query } = parseHash();
  const matched = matchRoute(path);

  if (!matched) {
    appEl.innerHTML = layoutFailure('页面不存在', `没有找到 ${path} 对应的页面。`);
    return;
  }

  const { route, params } = matched;
  const ctx = { path, query, params, user: session.user };

  const redirect = await resolveGuard(route, ctx);
  if (redirect) {
    go(redirect, { replace: true });
    return;
  }

  const title = typeof route.title === 'function' ? route.title(session.user, ctx) : route.title || '海驿跨境留学智服系统';

  // 官网与登录页是深色底：给 body 打标，避免橡皮筋滚动时露出浅色底。
  document.body.classList.toggle('is-dark', route.layout === 'public' || route.path === '/login');
  document.body.classList.toggle('is-home', path === '/' && route.layout === 'public');

  if (route.layout === 'bare') {
    document.title = title === '海驿跨境留学智服系统' ? title : `${title} · 海驿跨境留学智服系统`;
    try {
      appEl.innerHTML = await route.render(ctx);
    } catch (error) {
      appEl.innerHTML = layoutFailure('页面加载失败', error.message);
    }
    route.mounted?.(appEl, ctx);
    window.scrollTo({ top: 0 });
    return;
  }

  if (route.layout === 'app') {
    const active = path;
    appEl.innerHTML = appShell({
      user: session.user,
      active,
      title,
      subtitle: route.subtitle || '',
      crumbs: route.crumbs ? route.crumbs(session.user, ctx) : [],
      content: `<div class="stack">${'<div class="skeleton" style="height:96px"></div>'.repeat(2)}</div>`,
    });
    bindShell(appEl, { onLogout: handlers.onLogout, onDeactivate: handlers.onDeactivate });
    // 待办徽标独立请求：不阻塞页面内容渲染，失败也不影响主体。
    refreshNavBadges(appEl);
    const slot = appEl.querySelector('[data-slot]');
    try {
      slot.innerHTML = await route.render(ctx);
      route.mounted?.(slot, ctx);
    } catch (error) {
      slot.innerHTML = layoutFailure('数据加载失败', error.message);
    }
    document.title = `${title} · 海驿跨境留学智服系统工作台`;
    window.scrollTo({ top: 0 });
    return;
  }

  appEl.innerHTML = publicShell({
    active: route.navActive || path,
    user: session.user,
    footer: !!route.footer,
  });
  bindShell(appEl, { onLogout: handlers.onLogout, onDeactivate: handlers.onDeactivate });
  const slot = appEl.querySelector('[data-slot]');
  try {
    slot.innerHTML = await route.render(ctx);
    route.mounted?.(slot, ctx);
  } catch (error) {
    slot.innerHTML = layoutFailure('数据加载失败', error.message);
  }
  document.title = title === '海驿跨境留学智服系统' ? title : `${title} · 海驿跨境留学智服系统`;
  window.scrollTo({ top: 0 });
}

export function startRouter(options = {}) {
  appEl = document.getElementById('app');
  handlers = { ...handlers, ...options };
  window.addEventListener('hashchange', () => { render(); });
  window.addEventListener('auth:expired', () => {
    if (!window.location.hash.startsWith('#/login')) {
      go(`/login?next=${encodeURIComponent(parseHash().path)}`, { replace: true });
    }
  });
  render();
}
