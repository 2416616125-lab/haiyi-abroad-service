/**
 * 应用入口：注册路由、恢复登录状态、挂载客户咨询助手。
 */

import { authApi, clearSession, getToken } from './core/api.js';
import { go, parseHash, register, setSessionUser, startRouter } from './core/router.js';
import { openModal, toast } from './core/ui.js';
import { mountAssistant } from './assistant.js';
import { bindExportMenus } from './core/export.js';
import { publicRoutes } from './pages/public.js';
import { studentRoutes } from './pages/student.js';
import { employeeRoutes } from './pages/employee.js';
import { adminRoutes } from './pages/admin.js';

[...publicRoutes, ...studentRoutes, ...employeeRoutes, ...adminRoutes]
  .forEach((route) => register(route.path, route));

// 导出菜单的开关与下载是全局委托，注册一次即可覆盖三个端的表格页。
bindExportMenus();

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

/**
 * 学员自助注销：二次确认并校验密码，成功后清本地会话回到官网。
 * 账号在后端被置为停用（DISABLED），成绩、请假、反馈等记录仍然保留。
 */
function openDeactivateDialog() {
  openModal({
    title: '注销账号',
    subtitle: '注销后无法再登录，历史记录会保留',
    body: `<form class="stack" data-deactivate-form>
      <p class="small muted">
        账号将变为「停用」，成绩、请假与反馈记录仍会保留，但无法再次登录。
        如需恢复，请联系班主任或管理员。
      </p>
      <div class="field">
        <label for="deactivate-password">输入当前密码确认</label>
        <input class="input" id="deactivate-password" name="password" type="password"
          required autocomplete="current-password" placeholder="请输入当前登录密码">
      </div>
      <div class="field-error" data-error></div>
    </form>`,
    footer: `<button class="btn btn-ghost btn-sm" type="button" data-cancel>取消</button>
             <button class="btn btn-sm" type="button" data-confirm>确认注销</button>`,
    onMount(root, close) {
      const form = root.querySelector('[data-deactivate-form]');
      const input = root.querySelector('#deactivate-password');
      const errorBox = root.querySelector('[data-error]');
      const confirm = root.querySelector('[data-confirm]');
      root.querySelector('[data-cancel]').addEventListener('click', close);

      const submit = async () => {
        const password = input.value.trim();
        if (!password) {
          errorBox.textContent = '请输入当前密码';
          input.focus();
          return;
        }
        errorBox.textContent = '';
        confirm.disabled = true;
        try {
          await authApi.deactivate(password);
          close();
          clearSession();
          setSessionUser(null);
          go('/');
          syncAssistant();
          toast('账号已注销');
        } catch (error) {
          errorBox.textContent = error.message;
          confirm.disabled = false;
        }
      };

      confirm.addEventListener('click', submit);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        submit();
      });
      input.focus();
    },
  });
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

  startRouter({ onLogout: logout, onDeactivate: openDeactivateDialog });
  syncAssistant();
}

boot();
