/**
 * 应用入口：注册路由、恢复登录状态、挂载客户咨询助手。
 */

import { authApi, clearSession, getToken } from './core/api.js';
import { go, parseHash, register, setSessionUser, startRouter } from './core/router.js';
import { mountAssistant } from './assistant.js';
import { publicRoutes } from './pages/public.js';
import { studentRoutes } from './pages/student.js';
import { employeeRoutes } from './pages/employee.js';
import { adminRoutes } from './pages/admin.js';

[...publicRoutes, ...studentRoutes, ...employeeRoutes, ...adminRoutes]
  .forEach((route) => register(route.path, route));

/**
 * 助手出现在对外的页面上，按身份自动切换应用：
 * 访客→客户咨询助手，学员→学生助手，员工→员工助手。
 * 以下页面不显示漂浮窗：
 * - /login 与 /admin*：避免遮挡操作；
 * - /student/assistant 与 /employee/assistant：页面内已经有完整的对话控制台。
 */
function syncAssistant() {
  const { path } = parseHash();
  const hidden = path === '/login'
    || path.startsWith('/admin')
    || path === '/student/assistant'
    || path === '/employee/assistant';
  mountAssistant({ visible: !hidden });
}

async function logout() {
  try {
    await authApi.logout();
  } catch {
    /* 令牌可能已失效，继续清理本地状态即可 */
  }
  clearSession();
  setSessionUser(null);
  go('/');
  syncAssistant();
}

async function boot() {
  const token = getToken();
  let user = null;

  if (token) {
    try {
      user = await authApi.me();
    } catch {
      clearSession();
      user = null;
    }
  }
  // 后端不可用时仍允许浏览公开页面，只是不显示“进入工作台”入口。
  // 只有 /api/auth/me 校验通过的身份才会进入受保护页面，不使用本地缓存冒充登录态。
  setSessionUser(user);

  window.addEventListener('auth:changed', (event) => {
    setSessionUser(event.detail);
  });
  window.addEventListener('hashchange', syncAssistant);

  startRouter({ onLogout: logout });
  syncAssistant();
}

boot();
