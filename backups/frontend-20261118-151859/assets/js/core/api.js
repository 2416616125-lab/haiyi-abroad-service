/**
 * 接口访问层：统一处理令牌、JSON 编解码与错误信息。
 * 页面只调用这里导出的函数，不直接写 fetch，避免各页面重复处理 401/422。
 */

const TOKEN_KEY = 'yj_token';
const USER_KEY = 'yj_user';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function getCachedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function setCachedUser(user) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

/** 把 FastAPI 的错误体翻译成可直接展示的中文提示。 */
function toMessage(payload, status) {
  const detail = payload && payload.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((item) => {
      const field = Array.isArray(item.loc) ? item.loc.slice(1).join('.') : '';
      return field ? `${field}：${item.msg}` : item.msg;
    });
    return parts.join('；') || '提交的内容不符合要求';
  }
  if (status === 401) return '登录已失效，请重新登录';
  if (status === 403) return '当前账号没有该操作权限';
  if (status === 404) return '没有找到对应的数据';
  return `请求失败（HTTP ${status}）`;
}

export async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    const error = new Error('无法连接后端服务，请确认服务已启动');
    error.status = 0;
    throw error;
  }

  if (response.status === 204) return null;

  const text = await response.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = text; }
  }

  if (!response.ok) {
    if (response.status === 401 && auth) {
      clearSession();
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    const error = new Error(toMessage(payload, response.status));
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

const get = (path) => api(path);
const post = (path, body) => api(path, { method: 'POST', body });
const patch = (path, body) => api(path, { method: 'PATCH', body });

/* ----------------------------------------------------------------- 身份 */

export const authApi = {
  login: (username, password) => api('/api/auth/login', { method: 'POST', body: { username, password }, auth: false }),
  logout: () => api('/api/auth/logout', { method: 'POST' }),
  me: () => get('/api/auth/me'),
};

/* ----------------------------------------------------------------- 公开站点 */

export const customerApi = {
  projects: (keyword) => get(`/api/customer/projects${keyword ? `?keyword=${encodeURIComponent(keyword)}` : ''}`),
  project: (id) => get(`/api/customer/projects/${id}`),
  events: (type) => get(`/api/customer/events${type ? `?event_type=${encodeURIComponent(type)}` : ''}`),
  event: (id) => get(`/api/customer/events/${id}`),
  register: (eventId, body) => post(`/api/customer/events/${eventId}/registrations`, body),
  recommend: (body) => post('/api/customer/recommendations', body),
};

/* ----------------------------------------------------------------- 学员 */

export const studentApi = {
  leaves: (status) => get(`/api/student/leaves${status ? `?status=${status}` : ''}`),
  submitLeave: (body) => post('/api/student/leaves', body),
  feedback: (status) => get(`/api/student/feedback${status ? `?status=${status}` : ''}`),
  submitFeedback: (body) => post('/api/student/feedback', body),
  scores: (courseName) => get(`/api/student/scores${courseName ? `?course_name=${encodeURIComponent(courseName)}` : ''}`),
  assess: (text) => post('/api/student/wellbeing/assess', { text }),
  psychProfile: () => get('/api/student/wellbeing/profile'),
};

/* ----------------------------------------------------------------- 员工 */

export const employeeApi = {
  students: () => get('/api/employee/students'),
  leaves: (params = {}) => get(`/api/employee/student-leaves${qs(params)}`),
  decideLeave: (id, approved, note) => post(`/api/employee/student-leaves/${id}/decision`, { approved, approval_note: note || null }),
  tickets: (params = {}) => get(`/api/employee/feedback-tickets${qs(params)}`),
  resolveTicket: (id, solution) => post(`/api/employee/feedback-tickets/${id}/resolve`, { solution }),
  markNotified: (id) => post(`/api/employee/feedback-tickets/${id}/mark-notified`),
  scores: (studentId) => get(`/api/employee/scores?student_id=${studentId}`),
  createScore: (body) => post('/api/employee/scores', body),
  alerts: (status) => get(`/api/employee/psych-alerts${status ? `?status=${status}` : ''}`),
  updateAlert: (id, status, note) => patch(`/api/employee/psych-alerts/${id}/status`, { status, resolution_note: note || null }),
  dailyReports: (params = {}) => get(`/api/employee/daily-reports${qs(params)}`),
  saveReport: (body) => post('/api/employee/daily-reports', body),
  leads: (params = {}) => get(`/api/employee/crm/leads${qs(params)}`),
  createLead: (body) => post('/api/employee/crm/leads', body),
  lead: (id) => get(`/api/employee/crm/leads/${id}`),
  updateLead: (id, body) => patch(`/api/employee/crm/leads/${id}`, body),
  updateLeadStatus: (id, status, reason) => patch(`/api/employee/crm/leads/${id}/status`, { status, reason }),
  addFollowUp: (id, body) => post(`/api/employee/crm/leads/${id}/follow-ups`, body),
  command: (text) => post('/api/employee/commands', { text }),
};

/* ----------------------------------------------------------------- 领导 */

export const leaderApi = {
  overview: () => get('/api/leader/overview'),
  team: () => get('/api/leader/team'),
};

/* ------------------------------------------------------------- 智能助手 */

export const assistantApi = {
  // 后端按登录身份决定用哪个 Dify 应用（访客→客户 / 学员→学生 / 员工→员工）
  status: () => get('/api/assistant/status'),
  chat: (body) => post('/api/assistant/chat', body),
};

/* ----------------------------------------------------------------- 管理员 */

export const adminApi = {
  overview: () => get('/api/admin/overview'),
  users: (params = {}) => get(`/api/admin/users${qs(params)}`),
  createUser: (body) => post('/api/admin/users', body),
  setUserStatus: (id, status, reason) => patch(`/api/admin/users/${id}/status`, { status, reason }),
  departments: () => get('/api/admin/departments'),
  createDepartment: (body) => post('/api/admin/departments', body),
  updateDepartment: (id, body) => patch(`/api/admin/departments/${id}`, body),
  setRoles: (id, roleCodes) => patch(`/api/admin/users/${id}/roles`, { role_codes: roleCodes }),
  setDepartment: (id, departmentId) => patch(`/api/admin/users/${id}/department`, { department_id: departmentId }),
  assignments: (params = {}) => get(`/api/admin/student-assignments${qs(params)}`),
  createAssignment: (body) => post('/api/admin/student-assignments', body),
  updateAssignment: (id, isActive) => patch(`/api/admin/student-assignments/${id}`, { is_active: isActive }),
  leads: (params = {}) => get(`/api/admin/data/leads${qs(params)}`),
  scores: (params = {}) => get(`/api/admin/data/scores${qs(params)}`),
  tickets: (params = {}) => get(`/api/admin/data/feedback-tickets${qs(params)}`),
  registrations: (params = {}) => get(`/api/admin/data/event-registrations${qs(params)}`),
  psychSummary: () => get('/api/admin/data/psych-alerts/summary'),
  events: () => get('/api/admin/events'),
  createEvent: (body) => post('/api/admin/events', body),
  updateEvent: (id, body) => patch(`/api/admin/events/${id}`, body),
  courses: () => get('/api/admin/course-projects'),
  createCourse: (body) => post('/api/admin/course-projects', body),
  updateCourse: (id, body) => patch(`/api/admin/course-projects/${id}`, body),
  students: () => get('/api/admin/directory/students'),
  employees: () => get('/api/admin/directory/employees'),
};

/** 把对象拼成查询串，自动跳过空值。 */
function qs(params) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, value);
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}
