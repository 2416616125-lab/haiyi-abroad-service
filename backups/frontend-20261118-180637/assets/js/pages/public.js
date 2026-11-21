/**
 * 官网公开站点：四个满屏面板（首页 / 课程项目 / 活动讲座 / 关于我们）+ 课程详情 + 登录。
 * 四个面板同处一个滚动容器，靠 scroll-snap 上下切换，导航与地址栏随滚动同步。
 */

import { customerApi, authApi, setSession } from '../core/api.js';
import {
  bindSubmit, esc, fmtDateTime, icon, openModal, toast, weekdayLabel,
} from '../core/ui.js';
import { go } from '../core/router.js';

/* ------------------------------------------------------------------ 影像素材 */

/** 首屏企业文化动图：五张城市 / 校园照片自动交叉淡入，并缓慢推近。 */
const CINE = [
  { img: 'hero-singapore.jpg', alt: '城市天际线与滨海步道' },
  { img: 'city-river.jpg', alt: '河畔城市建筑' },
  { img: 'gallery-germany.jpg', alt: '欧洲老城街道' },
  { img: 'campus-red.jpg', alt: '红砖校舍与草坪' },
  { img: 'grad-view.jpg', alt: '年轻人一起眺望城市' },
];

const CATEGORY_IMAGES = {
  新加坡升学: ['gallery-singapore.jpg', 'hero-singapore.jpg'],
  德国双元制: ['gallery-germany.jpg', 'city-europe.jpg', 'campus-red.jpg'],
  学历提升: ['gallery-graduate.jpg', 'grad-view.jpg', 'library-shelf.jpg'],
};
const FALLBACK_IMAGES = ['gallery-library.jpg', 'campus-red.jpg', 'lecture-hall.jpg', 'class-collab.jpg'];

function projectImage(project, index = 0) {
  const pool = CATEGORY_IMAGES[project?.category] || FALLBACK_IMAGES;
  return pool[Math.abs(index) % pool.length];
}

/** 项目名拆成主语和变体：「新加坡国际本硕升学计划 · 高中起点」→ 新加坡国际本硕 / 高中起点。 */
function projectTitleParts(project) {
  const raw = String(project.project_name || '');
  const [base, ...rest] = raw.split(' · ');
  const title = base.replace(/升学计划$/, '').replace(/计划$/, '');
  return { title, variant: rest.join(' · ') };
}

/** 缩略图上的短标签：取项目名里最能区分的那一段，避免长名称挤成一团。 */
function thumbLabel(project) {
  const name = String(project.project_name || '');
  if (/高中起点/.test(name)) return '高中起点';
  if (/本硕连读/.test(name)) return '本硕连读';
  if (/专升本/.test(name)) return '专升本';
  if (/本升硕/.test(name)) return '本升硕';
  if (/智能装备/.test(name)) return '智能装备';
  if (/双元制|德国/.test(name)) return '双元制';
  if (/研学|游学/.test(name)) return '研学';
  return name.replace(/计划|项目|国际|升学/g, '').slice(0, 5) || '项目';
}

/* ------------------------------------------------------------------ 四屏索引 */

const PANEL_PATHS = ['/', '/projects', '/events', '/about'];
const PANEL_LABELS = ['首页', '课程项目', '活动讲座', '关于我们'];

function panelIndex(path) {
  if (path === '/assessment') return 1;
  const index = PANEL_PATHS.indexOf(path);
  return index < 0 ? 0 : index;
}

function emptyBox(title, desc) {
  return `<div class="sx-empty">${icon('layers', 26)}<div>${esc(title)}</div>
    ${desc ? `<div class="tiny mt-8" style="color:rgba(255,255,255,.26)">${esc(desc)}</div>` : ''}</div>`;
}

/* ------------------------------------------------------------------ 第一屏：首页 */

function homePanel() {
  return `<section class="panel panel--home cine" data-panel="home">
    <div class="cine-media" aria-hidden="true">
      <div class="cine-base">
        <img src="assets/img/${CINE[0].img}" alt="" loading="eager" decoding="async">
      </div>
      ${CINE.map((slide, index) => `
        <div class="cine-layer" style="animation-delay:${index * 6}s">
          <img src="assets/img/${slide.img}" alt="" loading="${index === 0 ? 'eager' : 'lazy'}" decoding="async">
        </div>`).join('')}
      <div class="cine-scrim"></div>
      <div class="cine-grain"></div>
      <div class="cine-sheen"></div>
    </div>

    <div class="cine-inner">
      <span class="cine-badge">1981 — 2026 · GUANGDONG EDUCATION SERVICE</span>
      <h1 class="cine-title">小俊服务，<br><em>用心服务</em></h1>
      <p class="cine-sub">
        <span class="line">新加坡国际本硕、德国双元制、国内学历提升三条主线。</span>
        <span class="line"><span class="nowrap">从第一次评估到落地入学，</span>同一位顾问跟到底。</span>
      </p>
      <div class="cine-actions">
        <button class="sx-btn" type="button" data-panel-to="1">课程项目 ${icon('arrow', 16)}</button>
        <button class="sx-btn sx-btn--ghost" type="button" data-play-film>${icon('play', 15)} 播放企业影片</button>
      </div>
    </div>

    <div class="cine-foot">
      <div class="cine-foot-inner">
        <div class="cine-stats">
          <div><b>1981<small> 年</small></b><span>创办年份</span></div>
          <div><b>3<small> 条</small></b><span>升学主线</span></div>
          <div><b>98<small>%+</small></b><span>签证通过率</span></div>
          <div><b>数百<small> 所</small></b><span>合作院校</span></div>
        </div>
        <span class="cine-scroll">下滑继续 <i></i></span>
      </div>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 第二屏：课程项目 + 评估 */

function projectsPanel(projects) {
  const list = projects || [];
  const first = list[0];
  const firstParts = projectTitleParts(first || {});

  return `<section class="panel panel--projects" data-panel="projects">
    <div class="panel-bg"><img src="assets/img/library-shelf.jpg" alt="" loading="lazy"></div>
    <div class="panel-inner">
      <div class="panel-head">
        <span class="page-kicker">02 — PROGRAMMES</span>
        <h2>六大项目课程</h2>
        <p>${list.length || 6} 个在招项目，3 个方向。点下面的缩略图切换，右侧直接看学制、费用与评估。</p>
      </div>

      <div class="panel-grid">
        <div class="pick-left">
          <figure class="pick-visual" data-pick-visual>
            <img data-pick-image src="assets/img/${first ? projectImage(first, 0) : 'gallery-library.jpg'}"
              alt="${esc(first?.project_name || '课程项目')}" loading="eager" decoding="async">
            <figcaption>
              <span class="pick-cat" data-pick-cat>${esc(first?.category || '升学项目')}</span>
              <b data-pick-name>${esc(firstParts.title || '课程项目')}</b>
            </figcaption>
          </figure>

          <div class="thumbs" data-thumbs>
            ${list.length ? list.map((project, index) => `
              <button class="thumb ${index === 0 ? 'is-active' : ''}" type="button"
                data-project="${esc(JSON.stringify(project))}" aria-label="${esc(project.project_name)}">
                <img src="assets/img/${projectImage(project, index)}" alt="" loading="lazy" decoding="async">
                <span>${esc(thumbLabel(project))}</span>
              </button>`).join('') : ''}
          </div>
        </div>

        <aside class="pick-right">
          <div class="pick-info">
            <span class="rec-score" data-pick-kicker>${esc(first?.category || 'PROGRAMME')}</span>
            <h3 data-pick-title>${esc(firstParts.title || '暂无在招项目')}</h3>
            <div class="pick-variant" data-pick-variant>${esc(firstParts.variant || '')}</div>
            <p data-pick-desc>${esc(first?.description || '管理员发布项目后会显示在这里。')}</p>
            <div class="pick-facts">
              <div>学制<b data-pick-duration>${esc(first?.duration_text || '以院校安排为准')}</b></div>
              <div>费用<b data-pick-tuition>${esc(first?.tuition_text || '以院校标准为准')}</b></div>
            </div>
            <a class="sx-link" data-pick-link href="#/projects/${first?.id || ''}">看项目详情 ${icon('arrow', 14)}</a>
          </div>

          <div class="mini-assess">
            <div class="t"><b>免费评估</b><span>30 秒，先看方向</span></div>
            <form data-assess-form>
              <div class="mini-form">
                <div class="sx-field">
                  <label for="p-age">年龄 *</label>
                  <input class="sx-input" id="p-age" name="age" type="number" min="10" max="100" required placeholder="18">
                </div>
                <div class="sx-field">
                  <label for="p-education">最高学历 *</label>
                  <select class="sx-select" id="p-education" name="education" required>
                    <option value="">请选择</option>
                    <option>初中</option>
                    <option>高中</option>
                    <option>中专 / 职高</option>
                    <option>大专</option>
                    <option>本科</option>
                    <option>硕士</option>
                  </select>
                </div>
                <div class="sx-field">
                  <label for="p-intent">意向方向</label>
                  <select class="sx-select" id="p-intent" name="intent">
                    <option value="">不限</option>
                    <option>新加坡升学</option>
                    <option>德国双元制</option>
                    <option>学历提升</option>
                    <option>国际研学</option>
                  </select>
                </div>
                <div class="sx-field">
                  <label for="p-language">语言水平</label>
                  <input class="sx-input" id="p-language" name="language_level" maxlength="200" placeholder="雅思 5.5 / 零基础">
                </div>
              </div>
              <ul class="mini-points">
                <li>给出可优先考虑的方向与理由</li>
                <li>列出还需要你确认的条件</li>
              </ul>
              <p class="d-note">结果只作参考，最终以顾问核实为准。</p>
              <div class="sx-actions">
                <button class="sx-btn sx-btn--sm" type="submit">看看适合的方向 ${icon('arrow', 14)}</button>
              </div>
            </form>
          </div>
        </aside>
      </div>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 第三屏：活动讲座 */

function eventsPanel(events) {
  const now = new Date();
  const parse = (value) => new Date(String(value).replace(' ', 'T'));
  const upcoming = (events || [])
    .filter((event) => parse(event.start_time) >= now)
    .sort((a, b) => parse(a.start_time) - parse(b.start_time));
  const perPage = 3;
  const pageCount = Math.max(1, Math.ceil(upcoming.length / perPage));

  return `<section class="panel panel--events" data-panel="events">
    <div class="panel-bg"><img src="assets/img/meetup.jpg" alt="" loading="lazy"></div>
    <div class="panel-inner">
      <div class="panel-head">
        <span class="page-kicker">03 — EVENTS &amp; LECTURES</span>
        <h2>来参加我们的讲座和活动吧！</h2>
        <p>招生官见面会、政策解析会与文书工作坊。每场限额，报名后顾问会提前一天确认到场方式。</p>
      </div>

      <div class="panel-grid">
        <div class="d-ev-list">
          ${upcoming.length ? upcoming.map((event, index) => {
            const date = String(event.start_time).slice(0, 10);
            const page = Math.floor(index / perPage) + 1;
            return `<article class="d-ev" data-ev-page="${page}"${page > 1 ? ' hidden' : ''}>
              <div class="day">
                <b>${esc(date.slice(8, 10))}</b>
                <span>${esc(date.slice(5, 7))} 月 · ${esc(weekdayLabel(date))}</span>
              </div>
              <div>
                <h4>${esc(event.event_name)}</h4>
                <div class="meta">
                  ${esc(fmtDateTime(event.start_time))}${event.location ? ` · ${esc(event.location)}` : ''}
                </div>
              </div>
              <button class="sx-btn sx-btn--line" type="button" data-choose-event="${event.id}">报名</button>
            </article>`;
          }).join('') : emptyBox('近期还没有排期', '登记后顾问会在新场次确定时联系你')}

          <div class="d-pager" data-pager>
            <button type="button" data-page-prev aria-label="上一页" ${pageCount === 1 ? 'disabled' : ''}>${icon('arrowLeft', 13)}</button>
            <div class="nums">
              ${Array.from({ length: pageCount }, (_, i) => `
                <button type="button" data-page="${i + 1}" class="${i === 0 ? 'is-active' : ''}">${i + 1}</button>`).join('')}
            </div>
            <button type="button" data-page-next aria-label="下一页" ${pageCount === 1 ? 'disabled' : ''}>${icon('arrow', 13)}</button>
            <span class="count">共 ${upcoming.length} 场 · 每页 3 条</span>
          </div>

          <ul class="d-tips">
            <li>现场可携带成绩单，招生官会做一对一评估</li>
            <li>线上场次在开始前一天发送直播链接</li>
            <li>每场限额，名额满后自动关闭报名</li>
          </ul>
          <figure class="d-ev-photo">
            <img src="assets/img/lecture-hall.jpg" alt="往期讲座现场" loading="lazy">
            <figcaption>往期讲座现场 · 招生官面对面</figcaption>
          </figure>
        </div>

        <aside class="d-side">
        <div class="d-reg">
          <div class="t"><b>活动报名</b><span>${upcoming.length} 场可选</span></div>
          <form data-event-form>
            <div class="sx-field">
              <label for="e-event">参加哪一场 *</label>
              <select class="sx-select" id="e-event" name="event_id" required ${upcoming.length ? '' : 'disabled'}>
                ${upcoming.length
                  ? upcoming.map((event) => `<option value="${event.id}">${esc(event.event_name)} · ${esc(fmtDateTime(event.start_time))}</option>`).join('')
                  : '<option value="">暂无场次</option>'}
              </select>
            </div>
            <div class="sx-field">
              <label for="e-name">姓名 *</label>
              <input class="sx-input" id="e-name" name="customer_name" required maxlength="150" placeholder="请输入你的姓名">
            </div>
            <div class="sx-field">
              <label for="e-phone">手机号 *</label>
              <input class="sx-input" id="e-phone" name="contact_phone" required maxlength="25" placeholder="用于接收活动提醒">
            </div>
            <div class="sx-actions">
              <button class="sx-btn" type="submit" ${upcoming.length ? '' : 'disabled'}>
                提交报名 ${icon('arrow', 15)}
              </button>
            </div>
          </form>
          <p class="d-note">报名信息仅用于活动通知与顾问联系。现场可携带成绩单，招生官会做一对一评估。</p>
        </div>

        <div class="d-cta">
          <b>没有合适的时间？</b>
          <p>可以单独约一次线上沟通，或直接致电 020-37628058（工作日 9:00–18:00）。</p>
          <button class="sx-btn sx-btn--sm" type="button" data-panel-to="2">看看近期活动 ${icon('arrow', 14)}</button>
        </div>
        </aside>
      </div>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 第四屏：关于我们 */

const JOBS = [
  ['升学顾问（新加坡方向）', '2 年以上留学咨询经验，能独立跟进院校沟通与材料', '广州 · 越秀'],
  ['德语项目主管（双元制）', '德语 B2 及以上，熟悉德国双元制申请与企业对接', '广州 / 德国'],
  ['学生事务专员（班主任）', '负责成绩、请假与心理关怀跟进，有学生工作经验优先', '广州 · 越秀'],
];

const YEARS = [
  ['1981', '公司成立，从教育装备与教学服务起步'],
  ['2005', '拓展国际教育，承接研学与留学咨询'],
  ['2016', '引入德国双元制，共建中德培养通道'],
  ['2024', '划转至广东教育国际交流服务中心'],
];

function aboutPanel() {
  return `<section class="panel panel--about" data-panel="about">
    <div class="panel-bg"><img src="assets/img/campus-red.jpg" alt="" loading="lazy"></div>
    <div class="panel-inner">
      <div class="panel-head">
        <span class="page-kicker">04 — ABOUT US</span>
        <h2>四十五年，只做教育这一件事</h2>
        <p>广东省教育服务有限公司创办于 1981 年，省属国有教育服务品牌；2024 年 3 月划转至粤教国际。</p>
      </div>

      <div class="panel-grid">
        <div class="about-left">
          <blockquote class="d-quote">以教育为桥，让每一次出发<br><em>都有清楚的路径</em>。</blockquote>

          <div class="d-creed">
            <article>
              <span class="k">MISSION · 使命</span>
              <h3>致力让生活更美好</h3>
              <p>激发员工活力，加速企业转型，为美好生活赋能。</p>
            </article>
            <article>
              <span class="k">VALUES · 价值观</span>
              <h3>向上向善，实干笃行</h3>
              <p>学而能用是真学，知而能行是真知。</p>
            </article>
          </div>

          <div class="d-strip">
            <figure><img src="assets/img/students-group.jpg" alt="学生合影" loading="lazy"></figure>
            <figure><img src="assets/img/class-collab.jpg" alt="课堂讨论" loading="lazy"></figure>
            <figure><img src="assets/img/library-shelf.jpg" alt="图书馆书架" loading="lazy"></figure>
          </div>

          <div class="d-years">
            ${YEARS.map(([year, text]) => `<div><b>${year}</b><span>${esc(text)}</span></div>`).join('')}
          </div>
        </div>

        <aside class="about-right">
          <div class="d-hire">
            <div class="t"><b>招聘信息</b><span>长期开放</span></div>
            <div class="d-jobs">
              ${JOBS.map(([title, req, place]) => `
                <a class="d-job" href="mailto:postmaster@ges1981.com?subject=${encodeURIComponent(`应聘：${title}`)}">
                  <div>
                    <h4>${esc(title)}</h4>
                    <div class="meta">${esc(req)}</div>
                  </div>
                  <span class="go">${icon('arrow', 15)}</span>
                </a>`).join('')}
            </div>
            <div class="d-contact">
              投递 <a href="mailto:postmaster@ges1981.com">postmaster@ges1981.com</a>，标题写明「应聘 + 岗位」
            </div>
          </div>

          <div class="d-addr">
            <div>广州市越秀区东风东路 723 号高教大厦二楼</div>
            <div>020-37628058 · 工作日 9:00–18:00</div>
          </div>

          <div class="d-cta">
            <b>加入我们</b>
            <p>3 个岗位长期开放，也欢迎应届生投递实习。简历请发至 postmaster@ges1981.com，标题写明「应聘 + 岗位」。</p>
            <a class="sx-btn sx-btn--sm" href="mailto:postmaster@ges1981.com?subject=${encodeURIComponent('应聘：简历投递')}">投递简历 ${icon('arrow', 14)}</a>
          </div>
        </aside>
      </div>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 站点信息（滚动到最后） */

function siteInfo() {
  return `<footer class="site-info" data-site-info>
    <div class="wrap-site">
      <div class="info-top">
        <div class="info-brand">
          <div class="row" style="gap:11px">
            <span class="brand-mark">粤</span>
            <div class="names">
              <strong>小俊服务</strong>
              <span>GUANGDONG EDUCATION SERVICE</span>
            </div>
          </div>
          <p>用心服务，让每一次出发都有清楚的路径。</p>
        </div>
        <nav class="info-links">
          <button type="button" data-legal="privacy">隐私政策</button>
          <button type="button" data-legal="conduct">自律公约</button>
          <a href="mailto:postmaster@ges1981.com?subject=${encodeURIComponent('举报与建议')}">举报入口</a>
          <a href="mailto:postmaster@ges1981.com">联系我们</a>
          <button type="button" data-panel-to="3">加入我们</button>
        </nav>
      </div>

      <div class="info-legal">
        <div>广东省教育服务有限公司 · 广州市越秀区东风东路 723 号高教大厦二楼</div>
        <div>电话 020-37628058 · 邮箱 postmaster@ges1981.com · 公众号 gdjfgs333</div>
        <div>互联网违法不良信息举报：postmaster@ges1981.com / 020-37628058（工作日 9:00–18:00）</div>
        <div>未成年人成长关爱热线：020-37628058 · 心理支持请转学生事务部</div>
        <div>备案信息：粤ICP备 00000000 号（演示占位） · 粤公网安备 00000000000000 号（演示占位）</div>
      </div>

      <div class="info-bottom">
        <span>© 2026 广东省教育服务有限公司 · 小俊服务</span>
        <span>本页面为演示环境，数据仅用于功能展示</span>
      </div>
    </div>
  </footer>`;
}

const LEGAL = {
  privacy: {
    title: '隐私政策',
    body: `<p>本演示站点在本地运行。你在评估表与活动报名中填写的姓名、年龄、学历与手机号，仅用于给出方向建议、活动通知与顾问联系，不会对外共享或用于广告投放。</p>
      <p>页面不接入第三方统计与追踪脚本；演示结束后可清空本地数据库，相关记录随之删除。</p>`,
  },
  conduct: {
    title: '自律公约',
    body: `<p>本站内容用于功能演示：项目学制、费用与录取条件以院校当年招生简章及双方签署的书面协议为准，招聘岗位以正式发布的职位说明为准。</p>
      <p>我们不做“保录取”“保签证”一类承诺。如发现表述不当或信息有误，欢迎通过 postmaster@ges1981.com 反馈。</p>`,
  },
};

function openLegal(kind) {
  const doc = LEGAL[kind] || LEGAL.privacy;
  openModal({
    title: doc.title,
    subtitle: '演示环境说明',
    body: `<div class="legal-body">${doc.body}</div>`,
    footer: '<button class="sx-btn sx-btn--line" type="button" data-close>关闭</button>',
    onMount(root, close) {
      root.querySelector('[data-close]').addEventListener('click', close);
    },
  });
}

/* ------------------------------------------------------------------ 组装四屏 */

async function renderSite(ctx) {
  const [projects, events] = await Promise.all([
    customerApi.projects().catch(() => []),
    customerApi.events().catch(() => []),
  ]);

  return `<div class="deck" data-deck>
    ${homePanel()}
    ${projectsPanel(projects)}
    ${eventsPanel(events)}
    ${aboutPanel()}
    ${siteInfo()}
  </div>`;
}

/* ------------------------------------------------------------------ 交互 */

function openFilmModal() {
  openModal({
    title: '企业影片',
    subtitle: '小俊服务 · 四十五年',
    body: `<div class="film-frame">
      <span class="play">${icon('play', 26)}</span>
      <span class="t">影片位置已预留</span>
      <span class="s">企业宣传片将在制作完成后嵌入此处</span>
    </div>
    <p class="rec-note mt-16">想先了解我们，可以直接看课程项目，或让右下角的顾问助手回答你的问题。</p>`,
    footer: `<button class="sx-btn sx-btn--line" type="button" data-close>关闭</button>
             <button class="sx-btn sx-btn--sm" type="button" data-goto-projects>去看课程项目</button>`,
    onMount(root, close) {
      root.querySelector('[data-close]').addEventListener('click', close);
      root.querySelector('[data-goto-projects]').addEventListener('click', () => {
        close();
        document.querySelector('[data-deck]')?.scrollTo({ top: window.innerHeight, behavior: 'smooth' });
      });
    },
  });
}

function renderRecommendation(result) {
  const { profile = {}, matches = [], best_match: best, summary, missing_fields: missing = [] } = result;
  const profileTags = Object.entries(profile)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .slice(0, 8)
    .map(([key, value]) => `<span class="rec-tag">${esc(key)}：${esc(value)}</span>`)
    .join('');

  return `
    ${best ? `<div class="rec-card rec-card--best">
      <div class="rec-head">
        <span class="rec-badge">最贴近的方向</span>
        <span class="rec-score">契合程度 ${best.score}%</span>
      </div>
      <h4>${esc(best.project.project_name)}</h4>
      <p>${esc(best.reason)}</p>
      <div class="rec-bar"><i style="width:${Math.max(4, Math.min(100, best.score))}%"></i></div>
      ${best.conditions_to_confirm?.length ? `<div class="rec-tags">
        ${best.conditions_to_confirm.map((item) => `<span class="rec-tag">${esc(item)}</span>`).join('')}
      </div>` : ''}
    </div>` : ''}

    <div class="rec-card">
      <div class="rec-head">
        <span class="rec-badge">可以考虑的方向</span>
        <span class="rec-score">${matches.length} 个 · 按契合程度排序</span>
      </div>
      ${matches.length ? matches.map((item) => `
        <div class="rec-row">
          <div class="rec-row-top">
            <b>${esc(item.project.project_name)}</b>
            <span>${item.score}%</span>
          </div>
          <div class="rec-bar"><i style="width:${Math.max(3, Math.min(100, item.score))}%"></i></div>
          <p class="clip-2">${esc(item.reason)}</p>
        </div>`).join('') : '<p>暂时没有特别贴近的方向，可以补充信息后再试一次。</p>'}
      ${summary ? `<div class="rec-note">${esc(summary)}</div>` : ''}
      ${missing.length ? `<div class="rec-tags" style="margin-top:14px">
        <span class="rec-score" style="margin-right:4px">补充这些会更准确</span>
        ${missing.map((item) => `<span class="rec-tag">${esc(item)}</span>`).join('')}
      </div>` : ''}
    </div>

    ${profileTags ? `<div class="rec-card">
      <div class="rec-score" style="margin-bottom:10px">我们已经了解的信息</div>
      <div class="rec-tags" style="margin-top:0">${profileTags}</div>
    </div>` : ''}

    <div class="rec-card rec-card--best" style="display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap">
      <div>
        <h4>下一步</h4>
        <p style="margin-top:6px">把结果发给顾问，或到现场当面确认录取条件与费用。</p>
      </div>
      <a class="sx-btn sx-btn--sm" href="#/events">预约一场说明会</a>
    </div>`;
}

function mountSite(root, ctx) {
  const site = root.closest('.site') || root;
  const deck = root.querySelector('[data-deck]');
  if (!deck) return;

  const panels = Array.from(deck.querySelectorAll('[data-panel]'));
  const navLinks = Array.from(site.querySelectorAll('.site-nav > a'));
  const base = deck.offsetTop;
  let current = panelIndex(ctx?.path || '/');

  const panelTop = (index) => panels[index].offsetTop - base;
  const here = site.querySelector('[data-here]');
  const syncNav = (index) => {
    current = index;
    navLinks.forEach((link, i) => link.classList.toggle('is-active', i === index));
    if (here) here.textContent = PANEL_LABELS[index] || '首页';
  };
  const scrollToPanel = (index, smooth = true) => {
    if (!panels[index]) return;
    deck.scrollTo({ top: panelTop(index), behavior: smooth ? 'smooth' : 'auto' });
  };

  // 首屏定位：直接落在地址对应的那一屏，不做动画。
  requestAnimationFrame(() => {
    if (current > 0) deck.scrollTop = panelTop(current);
    syncNav(current);
  });

  // 滚动：同步导航与地址栏（地址只做替换，不触发重新渲染）
  let frame = 0;
  let hashTimer = 0;
  deck.addEventListener('scroll', () => {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        let index = 0;
        panels.forEach((panel, i) => {
          if (deck.scrollTop >= panel.offsetTop - base - deck.clientHeight / 2) index = i;
        });
        if (index !== current) syncNav(index);
        // 面板在自己滚动，窗口 scrollY 永远是 0，顶栏需要在容器滚动时自己变实底。
        site.querySelector('[data-site-header]')?.classList.toggle('is-solid', deck.scrollTop > 12);
      });
    }
    clearTimeout(hashTimer);
    hashTimer = setTimeout(() => {
      const path = PANEL_PATHS[current] || '/';
      if (window.location.hash !== `#${path}`) history.replaceState(null, '', `#${path}`);
    }, 200);
  }, { passive: true });

  // 跳转：面板内按钮、导航、logo 都在这里统一处理
  site.addEventListener('click', (event) => {
    const jump = event.target.closest('[data-panel-to]');
    if (jump) {
      event.preventDefault();
      scrollToPanel(Number(jump.dataset.panelTo));
      return;
    }

    const legal = event.target.closest('[data-legal]');
    if (legal) {
      event.preventDefault();
      openLegal(legal.dataset.legal);
      return;
    }

    const brand = event.target.closest('[data-brand]');
    if (brand) {
      event.preventDefault();
      if (current === 0 && deck.scrollTop < 8) window.location.reload();
      else scrollToPanel(0);
      return;
    }

    const link = event.target.closest('a[href^="#/"]');
    if (!link) return;
    const path = link.getAttribute('href').replace(/^#/, '').split('?')[0];
    const index = PANEL_PATHS.indexOf(path);
    if (index >= 0) {
      event.preventDefault();
      scrollToPanel(index);
    }
  });

  site.querySelector('[data-play-film]')?.addEventListener('click', openFilmModal);

  // 项目缩略图切换
  const thumbs = Array.from(site.querySelectorAll('.thumb'));
  const pick = {
    image: site.querySelector('[data-pick-image]'),
    cat: site.querySelector('[data-pick-cat]'),
    name: site.querySelector('[data-pick-name]'),
    kicker: site.querySelector('[data-pick-kicker]'),
    title: site.querySelector('[data-pick-title]'),
    variant: site.querySelector('[data-pick-variant]'),
    desc: site.querySelector('[data-pick-desc]'),
    duration: site.querySelector('[data-pick-duration]'),
    tuition: site.querySelector('[data-pick-tuition]'),
    link: site.querySelector('[data-pick-link]'),
  };

  thumbs.forEach((thumb, index) => {
    thumb.addEventListener('click', () => {
      let project;
      try {
        project = JSON.parse(thumb.dataset.project);
      } catch {
        return;
      }
      thumbs.forEach((item, i) => item.classList.toggle('is-active', i === index));
      if (!pick.image) return;
      pick.image.src = `assets/img/${projectImage(project, index)}`;
      pick.image.alt = project.project_name || '';
      pick.cat.textContent = project.category || '升学项目';
      pick.name.textContent = project.project_name || '';
      pick.kicker.textContent = project.category || 'PROGRAMME';
      const parts = projectTitleParts(project);
      pick.title.textContent = parts.title;
      if (pick.variant) pick.variant.textContent = parts.variant || '';
      pick.name.textContent = parts.title;
      pick.desc.textContent = project.description || '项目详情请咨询顾问。';
      pick.duration.textContent = project.duration_text || '以院校安排为准';
      pick.tuition.textContent = project.tuition_text || '以院校标准为准';
      pick.link.href = `#/projects/${project.id}`;
    });
  });

  // 免费评估：结果放弹层，避免撑破一屏
  const assessForm = site.querySelector('[data-assess-form]');
  if (assessForm) {
    bindSubmit(assessForm, async (values) => {
      const result = await customerApi.recommend({
        age: values.age ? Number(values.age) : null,
        education: values.education || null,
        intent: values.intent || null,
        language_level: values.language_level || null,
      });
      openModal({
        title: '可以先考虑的方向',
        subtitle: '初步判断，最终以顾问核实为准',
        wide: true,
        body: `<div class="rec-wrap" style="margin-top:0">${renderRecommendation(result)}</div>`,
      });
      toast('已经为你整理好方向');
    });
  }

  // 活动报名
  const eventForm = site.querySelector('[data-event-form]');
  if (eventForm) {
    bindSubmit(eventForm, async (values) => {
      if (!values.event_id) throw new Error('近期还没有可报名的场次');
      const receipt = await customerApi.register(values.event_id, {
        customer_name: values.customer_name,
        contact_phone: values.contact_phone,
      });
      eventForm.reset();
      toast(`报名成功，报名编号 ${receipt.registration_id}`);
    });
  }

  // 活动分页：每页三条
  const pager = site.querySelector('[data-pager]');
  if (pager) {
    const rows = Array.from(site.querySelectorAll('[data-ev-page]'));
    const nums = Array.from(pager.querySelectorAll('[data-page]'));
    const total = nums.length || 1;
    let page = 1;
    const showPage = (next) => {
      page = Math.max(1, Math.min(total, next));
      rows.forEach((row) => { row.hidden = Number(row.dataset.evPage) !== page; });
      nums.forEach((btn) => btn.classList.toggle('is-active', Number(btn.dataset.page) === page));
      pager.querySelector('[data-page-prev]').disabled = page === 1;
      pager.querySelector('[data-page-next]').disabled = page === total;
    };
    pager.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-page]');
      if (btn) { showPage(Number(btn.dataset.page)); return; }
      if (event.target.closest('[data-page-prev]')) showPage(page - 1);
      if (event.target.closest('[data-page-next]')) showPage(page + 1);
    });
  }

  // 点「报名」把场次带进右侧表单
  site.querySelectorAll('[data-choose-event]').forEach((button) => {
    button.addEventListener('click', () => {
      const select = site.querySelector('#e-event');
      if (select) select.value = button.dataset.chooseEvent;
      site.querySelector('#e-name')?.focus();
    });
  });
}

/* ------------------------------------------------------------------ 项目详情 */

const DETAIL_STEPS = [
  ['初步评估', '学历、语言、预算与意向国家四项信息，先判断可行区间。'],
  ['路径方案', '给出 2–3 条备选路径，标清学制、费用与录取门槛差异。'],
  ['材料与申请', '文书、成绩单、公证与院校投递，由顾问逐项跟进节点。'],
  ['签证与行前', '签证策略、住宿与落地支持，入学后仍有班主任跟进。'],
];

function pageTop({ no, kicker, title, lead, meta = [], image, crumbs = '' }) {
  return `<section class="page-top">
    <div class="page-top-media"><img src="assets/img/${image}" alt="" loading="eager" decoding="async"></div>
    <div class="wrap-site">
      ${crumbs}
      <span class="page-kicker">${esc(no)} — ${esc(kicker)}</span>
      <h1 class="page-title">${title}</h1>
      <p class="page-lead">${lead}</p>
      ${meta.length ? `<div class="page-meta">${meta.map((item) => `<span>${esc(item)}</span>`).join('')}</div>` : ''}
    </div>
  </section>`;
}

async function renderProjectDetail(ctx) {
  const id = ctx.params?.id;
  let project = null;
  try {
    project = await customerApi.project(id);
  } catch {
    project = null;
  }

  if (!project) {
    return `${pageTop({
      no: '02',
      kicker: 'PROGRAMMES',
      title: '这个项目暂时看不到了',
      lead: '它可能已经下架，或链接不完整。回到课程项目可以继续浏览其他方向。',
      image: 'city-modern.jpg',
      crumbs: '<div class="page-crumbs"><a href="#/">首页</a><span>/</span><a href="#/projects">课程项目</a></div>',
    })}
    <section class="sx-section"><div class="wrap-site">
      <a class="sx-btn sx-btn--ghost" href="#/projects">返回课程项目 ${icon('arrow', 15)}</a>
    </div></section>`;
  }

  const others = (await customerApi.projects().catch(() => []))
    .filter((item) => String(item.id) !== String(project.id))
    .slice(0, 3);

  return `${pageTop({
    no: '02',
    kicker: project.category || 'PROGRAMMES',
    title: esc(project.project_name),
    lead: esc(project.description || '项目条款以院校当年招生简章为准，建议先做一次评估再确定方向。'),
    meta: [
      project.duration_text ? `学制 ${project.duration_text}` : '学制以院校安排为准',
      project.tuition_text ? `费用 ${project.tuition_text}` : '费用以院校标准为准',
    ],
    image: projectImage(project, Number(project.id) || 0),
    crumbs: `<div class="page-crumbs">
      <a href="#/">首页</a><span>/</span><a href="#/projects">课程项目</a><span>/</span><span>${esc(project.project_name)}</span>
    </div>`,
  })}

  <section class="sx-section">
    <div class="wrap-site detail-grid">
      <div>
        <figure class="detail-cover">
          <img src="assets/img/${projectImage(project, Number(project.id) || 0)}" alt="${esc(project.category || '升学项目')}方向配图" loading="eager" decoding="async">
          <figcaption>${esc(project.category || '升学项目')} · ${esc(project.duration_text || '学制以院校安排为准')}</figcaption>
        </figure>

        <div class="detail-block">
          <h3>项目说明</h3>
          <p>${esc(project.description || '暂无更详细的介绍，顾问可以在沟通时提供项目手册。')}</p>
          <div class="detail-def">
            <dt>适合人群</dt><dd>${esc(project.target_audience || '以顾问评估结果为准')}</dd>
            <dt>学制安排</dt><dd>${esc(project.duration_text || '以院校当年安排为准')}</dd>
            <dt>费用说明</dt><dd>${esc(project.tuition_text || '以院校公布标准为准')}</dd>
          </div>
        </div>

        <div class="detail-block">
          <h3>接下来会经历的四步</h3>
          <div class="flow" style="margin-top:22px">
            ${DETAIL_STEPS.map(([title, text], index) => `
              <div><b>STEP 0${index + 1}</b><h4>${title}</h4><p>${text}</p></div>`).join('')}
          </div>
        </div>

        <div class="detail-block" style="border-bottom:0">
          <p class="rec-note" style="margin-top:0">
            项目条款以院校当年招生简章为准。费用与录取条件会按年度调整，签约前请以书面材料为准。
          </p>
        </div>
      </div>

      <aside class="detail-aside">
        <div class="detail-side-card">
          <h4>先确认适不适合</h4>
          <p>把学历、语言与预算填一次，我们会给出可能的方向和还需要确认的条件。</p>
          <a class="sx-btn sx-btn--block" href="#/projects">做一次免费评估</a>
          <a class="sx-btn sx-btn--ghost sx-btn--block" href="#/events">预约一场说明会</a>
          <p class="mt-16" style="font-size:11px">或直接致电 020-37628058，工作日 9:00–18:00</p>
        </div>

        <div class="detail-side-card">
          <div class="rec-score">项目信息</div>
          <div class="detail-facts">
            <div><span>方向</span><b>${esc(project.category || '升学项目')}</b></div>
            <div><span>学制</span><b>${esc(project.duration_text || '以院校安排为准')}</b></div>
            <div><span>费用</span><b>${esc(project.tuition_text || '以院校标准为准')}</b></div>
          </div>
        </div>

        ${others.length ? `<div class="detail-side-card">
          <div class="rec-score">其他方向</div>
          <div class="detail-others">
            ${others.map((item) => `<a href="#/projects/${item.id}">${esc(item.project_name)} ${icon('arrow', 13)}</a>`).join('')}
          </div>
        </div>` : ''}
      </aside>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 登录 */

function renderLogin(ctx) {
  return `
  <div class="auth">
    <div class="auth-visual">
      <img src="assets/img/hero-singapore.jpg" alt="" loading="eager" decoding="async">
      <div class="row" style="gap:12px">
        <span class="brand-mark">粤</span>
        <span class="brand-text"><strong>小俊服务</strong><span style="display:block">Guangdong Education Service</span></span>
      </div>
      <div class="auth-quote">
        <h2>把学员的每一步，<br>都记录在<em>同一个地方</em>。</h2>
        <p>成绩、请假、反馈与心理关怀在学员端一目了然；线索、日报、审批与预警在员工端闭环处理。</p>
      </div>
      <div class="auth-meta">
        <span>1981 年创办</span>
        <span>省属国有教育服务品牌</span>
        <span>广州市越秀区</span>
      </div>
    </div>

    <div class="auth-panel">
      <div class="auth-card">
        <a class="back" href="#/">${icon('arrowLeft', 14)} 返回首页</a>
        <h1>登录服务平台</h1>
        <p class="lead">学员与员工使用同一入口，登录后按身份进入对应工作台。</p>

        <div class="auth-tabs" data-role-tabs>
          <button type="button" data-role="STUDENT">我是学员</button>
          <button type="button" data-role="EMPLOYEE" class="is-active">我是员工</button>
        </div>

        <form class="auth-form" data-login-form>
          <div class="sx-field">
            <label for="login-username">账号</label>
            <input class="sx-input" id="login-username" name="username" required autocomplete="username" placeholder="请输入登录账号">
          </div>
          <div class="sx-field">
            <label for="login-password">密码</label>
            <input class="sx-input" id="login-password" name="password" type="password" required autocomplete="current-password" placeholder="请输入密码">
          </div>
          <div class="sx-error" data-login-error></div>
          <button class="sx-btn sx-btn--block" type="submit">登录 ${icon('arrow', 15)}</button>
        </form>

        <div class="auth-demo">
          <div class="title">演示账号 · 本地环境</div>
          <div class="item"><span>领导 · 市场部总监</span><code>leader01</code></div>
          <div class="item"><span>领导 · 教学部主任</span><code>leader02</code></div>
          <div class="item"><span>班主任 · 教学部</span><code>teacher02</code></div>
          <div class="item"><span>顾问 · 市场部</span><code>advisor02</code></div>
          <div class="item"><span>学员</span><code>student02</code></div>
          <div class="item"><span>管理员（后台）</span><code>admin01</code></div>
          <div class="item"><span>统一密码</span><code>Yuejiao@2026</code></div>
          <div class="tip">管理员登录后可在侧边栏进入「数据管理」查看全量数据。</div>
        </div>
      </div>
    </div>
  </div>`;
}

function mountLogin(root, ctx) {
  const form = root.querySelector('[data-login-form]');
  const errorBox = root.querySelector('[data-login-error]');
  const next = ctx.query.next || '';

  root.querySelectorAll('[data-role]').forEach((button) => {
    button.addEventListener('click', () => {
      root.querySelectorAll('[data-role]').forEach((item) => item.classList.toggle('is-active', item === button));
      const role = button.dataset.role;
      root.querySelector('#login-username').value = role === 'STUDENT' ? 'student02' : '';
      root.querySelector('#login-username').focus();
    });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    errorBox.textContent = '';
    button.disabled = true;
    button.innerHTML = '登录中…';
    try {
      const values = new FormData(form);
      const result = await authApi.login(String(values.get('username')).trim(), String(values.get('password')));
      setSession(result.access_token, result.user);
      window.dispatchEvent(new CustomEvent('auth:changed', { detail: result.user }));
      const user = result.user;
      if (next) {
        go(next, { replace: true });
      } else if (user.user_type === 'STUDENT') {
        go('/student', { replace: true });
      } else if ((user.roles || []).includes('ADMIN')) {
        go('/admin', { replace: true });
      } else {
        go('/employee', { replace: true });
      }
      toast(`欢迎回来，${user.real_name}`);
    } catch (error) {
      errorBox.textContent = error.message;
      toast(error.message, 'err');
    } finally {
      button.disabled = false;
      button.innerHTML = `登录 ${icon('arrow', 15)}`;
    }
  });
}

/* ------------------------------------------------------------------ 导出路由 */

const deckRoute = (path, title, navActive) => ({
  path,
  title,
  layout: 'public',
  navActive,
  render: renderSite,
  mounted: mountSite,
});

export const publicRoutes = [
  deckRoute('/', '国际教育综合服务平台', '/'),
  deckRoute('/projects', '课程项目', '/projects'),
  deckRoute('/events', '活动讲座', '/events'),
  deckRoute('/about', '关于我们', '/about'),
  deckRoute('/assessment', '免费评估', '/projects'),
  { path: '/projects/:id', title: '课程详情', layout: 'public', navActive: '/projects', footer: true, render: renderProjectDetail },
  { path: '/login', title: '登录', layout: 'bare', render: renderLogin, mounted: mountLogin },
];
