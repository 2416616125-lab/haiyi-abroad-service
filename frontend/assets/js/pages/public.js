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
      <span class="cine-badge" data-reveal="left" style="--d:60ms">HAIYI ABROAD SERVICE</span>
      <h1 class="cine-title" data-reveal="left" style="--d:160ms">海驿跨境留学<br><em>智服系统</em></h1>
      <p class="cine-sub" data-reveal="left" style="--d:300ms">
        <span class="line">新加坡国际本硕、德国双元制、国内学历提升三条主线。</span>
        <span class="line"><span class="nowrap">从第一次评估到落地入学，</span>同一位顾问跟到底。</span>
      </p>
      <div class="cine-actions" data-reveal="fade" style="--d:440ms">
        <button class="sx-btn" type="button" data-panel-to="1">课程项目 ${icon('arrow', 16)}</button>
        <button class="sx-btn sx-btn--ghost" type="button" data-play-film>${icon('play', 15)} 播放企业影片</button>
      </div>
    </div>

    <div class="cine-foot">
      <div class="cine-foot-inner">
        <div class="cine-stats" data-stagger="up" style="--stagger-base:600ms">
          <div><b>1981<small> 年</small></b><span>创办年份</span></div>
          <div><b>3<small> 条</small></b><span>升学主线</span></div>
          <div><b>98<small>%+</small></b><span>签证通过率</span></div>
          <div><b>数百<small> 所</small></b><span>合作院校</span></div>
        </div>
        <span class="cine-scroll" data-reveal="fade" style="--d:920ms">下滑继续 <i></i></span>
      </div>
    </div>
  </section>`;
}

/* ------------------------------------------------------------------ 第二屏：课程项目 + 评估 */

function projectsPanel(projects) {
  const list = projects || [];
  const first = list[0];
  const firstParts = projectTitleParts(first || {});
  // 项目多于一屏时按 4 个一页翻，避免缩略图挤成一条看不清的小方块。
  const perPage = 4;
  const pageCount = Math.max(1, Math.ceil(list.length / perPage));

  return `<section class="panel panel--projects" data-panel="projects">
    <div class="panel-bg"><img src="assets/img/library-shelf.jpg" alt="" loading="lazy"></div>
    <div class="panel-inner">
      <div class="panel-head">
        <span class="page-kicker" data-reveal="left" style="--d:60ms">02 — PROGRAMMES</span>
        <h2 data-reveal="left" style="--d:140ms">项目课程</h2>
        <p data-reveal="left" style="--d:260ms">${list.length} 个在招项目，3 个方向。翻页挑选，右侧直接看学制、费用与评估。</p>
      </div>

      <div class="panel-grid">
        <div class="pick-left">
          <figure class="pick-visual" data-pick-visual data-reveal="fade" style="--d:320ms">
            <img data-pick-image src="assets/img/${first ? projectImage(first, 0) : 'gallery-library.jpg'}"
              alt="${esc(first?.project_name || '课程项目')}" loading="eager" decoding="async">
            <figcaption>
              <span class="pick-cat" data-pick-cat>${esc(first?.category || '升学项目')}</span>
              <b data-pick-name>${esc(firstParts.title || '课程项目')}</b>
            </figcaption>
          </figure>

          <div class="thumbs" data-thumbs data-stagger="pop" style="--stagger-base:520ms">
            ${list.length ? list.map((project, index) => `
              <button class="thumb ${index === 0 ? 'is-active' : ''}" type="button"
                data-project="${esc(JSON.stringify(project))}" data-thumb-page="${Math.floor(index / perPage) + 1}"
                aria-label="${esc(project.project_name)}"${index >= perPage ? ' hidden' : ''}>
                <img src="assets/img/${projectImage(project, index)}" alt="" loading="lazy" decoding="async">
                <span>${esc(thumbLabel(project))}</span>
              </button>`).join('') : ''}
          </div>

          ${pageCount > 1 ? `
          <div class="thumbs-pager" data-thumbs-pager>
            <button type="button" data-thumb-prev aria-label="上一页" disabled>${icon('arrowLeft', 13)}</button>
            <div class="nums">
              ${Array.from({ length: pageCount }, (_, i) => `
                <button type="button" data-thumb-page-btn="${i + 1}" class="${i === 0 ? 'is-active' : ''}">${i + 1}</button>`).join('')}
            </div>
            <button type="button" data-thumb-next aria-label="下一页">${icon('arrow', 13)}</button>
            <span class="count">共 ${list.length} 个 · 每页 ${perPage} 个</span>
          </div>` : ''}
        </div>

        <aside class="pick-right">
          <div class="pick-info" data-reveal="fade" style="--d:400ms">
            <div class="pick-head">
              <span class="rec-score" data-pick-kicker>${esc(first?.category || 'PROGRAMME')}</span>
              <a class="sx-link" data-pick-link href="#/projects/${first?.id || ''}">项目详情 ${icon('arrow', 13)}</a>
            </div>
            <h3 data-pick-title>${esc(firstParts.title || '暂无在招项目')}</h3>
            <div class="pick-variant" data-pick-variant>${esc(firstParts.variant || '')}</div>
            <p data-pick-desc>${esc(first?.description || '管理员发布项目后会显示在这里。')}</p>
            <div class="pick-facts">
              <div>学制<b data-pick-duration>${esc(first?.duration_text || '以院校安排为准')}</b></div>
              <div>费用<b data-pick-tuition>${esc(first?.tuition_text || '以院校标准为准')}</b></div>
            </div>
          </div>

          <div class="mini-assess" data-reveal="fade" style="--d:520ms">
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
                <div class="sx-field">
                  <label for="p-hands">动手能力</label>
                  <select class="sx-select" id="p-hands" name="hands_on">
                    <option value="">未评估</option>
                    <option value="强">强</option>
                    <option value="一般">一般</option>
                    <option value="弱">弱</option>
                  </select>
                </div>
                <div class="sx-field">
                  <label for="p-logic">逻辑思维</label>
                  <select class="sx-select" id="p-logic" name="logical_thinking">
                    <option value="">未评估</option>
                    <option value="强">强</option>
                    <option value="一般">一般</option>
                    <option value="弱">弱</option>
                  </select>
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
        <span class="page-kicker" data-reveal="left" style="--d:60ms">03 — EVENTS &amp; LECTURES</span>
        <h2 data-reveal="left" style="--d:140ms">来参加我们的讲座和活动吧！</h2>
        <p data-reveal="left" style="--d:260ms">招生官见面会、政策解析会与文书工作坊。每场限额，报名后顾问会提前一天确认到场方式。</p>
      </div>

      <div class="panel-grid">
        <div class="d-ev-list">
          ${upcoming.length ? upcoming.map((event, index) => {
            const date = String(event.start_time).slice(0, 10);
            const page = Math.floor(index / perPage) + 1;
            return `<article class="d-ev" data-ev-page="${page}"${page > 1 ? ' hidden' : ''}
              data-reveal="fade" style="--d:${320 + (index % perPage) * 90}ms">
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

          <div class="d-pager" data-pager data-reveal="up" style="--d:620ms">
            <button type="button" data-page-prev aria-label="上一页" ${pageCount === 1 ? 'disabled' : ''}>${icon('arrowLeft', 13)}</button>
            <div class="nums">
              ${Array.from({ length: pageCount }, (_, i) => `
                <button type="button" data-page="${i + 1}" class="${i === 0 ? 'is-active' : ''}">${i + 1}</button>`).join('')}
            </div>
            <button type="button" data-page-next aria-label="下一页" ${pageCount === 1 ? 'disabled' : ''}>${icon('arrow', 13)}</button>
            <span class="count">共 ${upcoming.length} 场 · 每页 3 条</span>
          </div>

          <ul class="d-tips" data-reveal="left" style="--d:700ms">
            <li>现场可携带成绩单，招生官会做一对一评估</li>
            <li>线上场次在开始前一天发送直播链接</li>
            <li>每场限额，名额满后自动关闭报名</li>
          </ul>
          <figure class="d-ev-photo" data-reveal="up" style="--d:780ms">
            <img src="assets/img/lecture-hall.jpg" alt="往期讲座现场" loading="lazy">
            <figcaption>往期讲座现场 · 招生官面对面</figcaption>
          </figure>
        </div>

        <aside class="d-side">
        <div class="d-reg" data-reveal="fade" style="--d:420ms">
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

        <div class="d-cta d-cta--plain" data-reveal="fade" style="--d:600ms">
          <b>没有合适的时间？</b>
          <p>可以单独约一次线上沟通：<a href="tel:02037628058">020-37628058</a>（工作日 9:00–18:00），
            或写信到 <a href="mailto:postmaster@ges1981.com">postmaster@ges1981.com</a>。</p>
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
  ['2024', '推出海驿跨境留学智服系统，升级数字化留学服务'],
];

function aboutPanel() {
  return `<section class="panel panel--about" data-panel="about">
    <div class="panel-bg"><img src="assets/img/campus-red.jpg" alt="" loading="lazy"></div>
    <div class="panel-inner">
      <div class="panel-head">
        <span class="page-kicker" data-reveal="left" style="--d:60ms">04 — ABOUT US</span>
        <h2 data-reveal="left" style="--d:140ms">四十五年，只做教育这一件事</h2>
        <p data-reveal="left" style="--d:260ms">海驿跨境留学智服系统深耕跨境留学与国际教育领域，提供院校评估、升学规划与全周期智能服务支持。</p>
      </div>

      <div class="panel-grid">
        <div class="about-left">
          <blockquote class="d-quote" data-reveal="left" style="--d:320ms">以教育为桥，让每一次出发<br><em>都有清楚的路径</em>。</blockquote>

          <div class="d-creed" data-stagger="up" style="--stagger-base:420ms">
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

          <div class="d-strip" data-stagger="left" style="--stagger-base:480ms">
            <figure><img src="assets/img/students-group.jpg" alt="学生合影" loading="lazy"></figure>
            <figure><img src="assets/img/class-collab.jpg" alt="课堂讨论" loading="lazy"></figure>
            <figure><img src="assets/img/library-shelf.jpg" alt="图书馆书架" loading="lazy"></figure>
          </div>

          <div class="d-years" data-stagger="up" style="--stagger-base:580ms">
            ${YEARS.map(([year, text]) => `<div><b>${year}</b><span>${esc(text)}</span></div>`).join('')}
          </div>
        </div>

        <aside class="about-right">
          <div class="d-hire" data-reveal="fade" style="--d:400ms">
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

          <div class="d-addr" data-reveal="fade" style="--d:500ms">
            <div>广州市越秀区东风东路 723 号高教大厦二楼</div>
            <div>020-37628058 · 工作日 9:00–18:00</div>
          </div>

          <div class="d-cta" data-reveal="fade" style="--d:580ms">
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
        <div class="info-brand" data-reveal="up" style="--d:40ms">
          <div class="row" style="gap:11px">
            <span class="brand-mark">海</span>
            <div class="names">
              <strong>海驿跨境留学智服系统</strong>
              <span>HAIYI ABROAD SERVICE</span>
            </div>
          </div>
          <p>用心服务，让每一次出发都有清楚的路径。</p>
        </div>
        <nav class="info-links" data-reveal="up" style="--d:160ms">
          <button type="button" data-legal="privacy">隐私政策</button>
          <button type="button" data-legal="conduct">自律公约</button>
          <a href="mailto:postmaster@ges1981.com?subject=${encodeURIComponent('举报与建议')}">举报入口</a>
          <a href="mailto:postmaster@ges1981.com">联系我们</a>
          <button type="button" data-panel-to="3">加入我们</button>
        </nav>
      </div>

      <div class="info-legal" data-reveal="up" style="--d:260ms">
        <div>海驿跨境留学智服系统 · 广州市越秀区东风东路 723 号高教大厦二楼</div>
        <div>电话 020-37628058 · 邮箱 postmaster@ges1981.com · 公众号 gdjfgs333</div>
        <div>互联网违法不良信息举报：postmaster@ges1981.com / 020-37628058（工作日 9:00–18:00）</div>
        <div>未成年人成长关爱热线：020-37628058 · 心理支持请转学生事务部</div>
        <div>备案信息：粤ICP备 00000000 号（演示占位） · 粤公网安备 00000000000000 号（演示占位）</div>
      </div>

      <div class="info-bottom" data-reveal="up" style="--d:360ms">
        <span>© 2026 海驿跨境留学智服系统</span>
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
    subtitle: '海驿跨境留学智服系统',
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
  const { matches = [], best_match: best, summary, missing_fields: missing = [] } = result;
  // 与「最贴近的方向」同一个项目不重复列出，避免弹层冗长
  const others = matches.filter((item) => !best || item.project?.id !== best.project?.id);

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

    ${others.length ? `<div class="rec-card">
      <div class="rec-head">
        <span class="rec-badge">可以考虑的方向</span>
        <span class="rec-score">${others.length} 个 · 按契合程度排序</span>
      </div>
      ${others.map((item) => `
        <div class="rec-row">
          <div class="rec-row-top">
            <b>${esc(item.project.project_name)}</b>
            <span>${item.score}%</span>
          </div>
          <div class="rec-bar"><i style="width:${Math.max(3, Math.min(100, item.score))}%"></i></div>
          <p class="clip-2">${esc(item.reason)}</p>
        </div>`).join('')}
      ${summary ? `<div class="rec-note">${esc(summary)}</div>` : ''}
      ${missing.length ? `<div class="rec-tags" style="margin-top:14px">
        <span class="rec-score" style="margin-right:4px">补充这些会更准确</span>
        ${missing.map((item) => `<span class="rec-tag">${esc(item)}</span>`).join('')}
      </div>` : ''}
    </div>` : `<div class="rec-card">
      <div class="rec-head">
        <span class="rec-badge">评估结论</span>
        <span class="rec-score">按契合程度排序</span>
      </div>
      ${summary ? `<div class="rec-note">${esc(summary)}</div>` : '<p>暂时没有特别贴近的方向，可以补充信息后再试一次。</p>'}
      ${missing.length ? `<div class="rec-tags" style="margin-top:14px">
        <span class="rec-score" style="margin-right:4px">补充这些会更准确</span>
        ${missing.map((item) => `<span class="rec-tag">${esc(item)}</span>`).join('')}
      </div>` : ''}
    </div>`}

    <div class="rec-card" data-lead-card>
      <div class="rec-head">
        <span class="rec-badge">下一步 · 让顾问联系我</span>
        <span class="rec-score">1 个工作日内回电</span>
      </div>
      <p>留下孩子姓名与手机号，负责该方向的顾问会带着课程方案回电，帮你确认录取条件、时间安排与费用。</p>
      <form class="lead-form" data-lead-form>
        <div class="lead-fields">
          <div class="lead-field">
            <label for="lead-name">孩子姓名 *</label>
            <input class="sx-input" id="lead-name" name="customer_name" required maxlength="50" placeholder="如 王小明" autocomplete="off">
          </div>
          <div class="lead-field">
            <label for="lead-phone">手机号 *</label>
            <input class="sx-input" id="lead-phone" name="contact_phone" required maxlength="25" inputmode="tel"
              placeholder="用于顾问回电" autocomplete="tel">
          </div>
        </div>
        <div class="sx-error" data-lead-error></div>
        <button class="sx-btn sx-btn--sm" type="submit">提交，让顾问联系我 ${icon('arrow', 14)}</button>
        <p class="lead-note">仅用于顾问回电与课程咨询，不会用于广告推送。</p>
      </form>
      <div class="lead-hint">
        <span>也可以直接联系我们</span>
        <a href="tel:02037628058">020-37628058</a>
        <span class="sep">·</span>
        <span>工作日 9:00–18:00</span>
      </div>
    </div>

    <div class="rec-card rec-contact">
      <div class="rec-head">
        <span class="rec-badge">联系我们</span>
        <span class="rec-score">广州 · 越秀</span>
      </div>
      <div class="contact-rows">
        <div class="contact-row"><span>咨询电话</span><a href="tel:02037628058">020-37628058</a></div>
        <div class="contact-row"><span>咨询邮箱</span><a href="mailto:postmaster@ges1981.com">postmaster@ges1981.com</a></div>
        <div class="contact-row"><span>办公地址</span><b>广州市越秀区东风东路 723 号高教大厦二楼</b></div>
        <div class="contact-row"><span>接待时间</span><b>工作日 9:00–18:00，节假日可预约线上沟通</b></div>
      </div>
      <div class="rec-actions">
        <a class="sx-btn sx-btn--line sx-btn--sm" href="#/events">预约一场说明会</a>
        <a class="sx-btn sx-btn--sm" href="tel:02037628058">直接致电顾问</a>
      </div>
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
    clearTimeout(resetTimers.get(panels[index]));
    panels[index].classList.add('is-in');
    deck.scrollTo({ top: panelTop(index), behavior: smooth ? 'smooth' : 'auto' });
  };

  // ---------------------------------------------------------------- 入场动效
  // 进入视口就开始浮现，不等滚动停稳，避免切屏时先出现一段空白。
  site.classList.add('reveal-ready');
  const infoBlock = site.querySelector('[data-site-info]');
  // 进入视口立即揭示；完全离开并停稳后才复位，下次切回来会重新播放。
  const resetTimers = new WeakMap();
  const fullyOut = (el) => {
    const rect = el.getBoundingClientRect();
    const box = deck.getBoundingClientRect();
    return rect.bottom <= box.top + 2 || rect.top >= box.bottom - 2;
  };
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const target = entry.target;
      const ratio = entry.intersectionRatio;
      if (entry.isIntersecting && ratio >= 0.2) {
        clearTimeout(resetTimers.get(target));
        target.classList.add('is-in');
      } else if (ratio === 0) {
        // 立刻复位会把“刚提前揭示、还没进入”的下一屏打回隐藏态，等 160ms 再判断。
        clearTimeout(resetTimers.get(target));
        resetTimers.set(target, setTimeout(() => {
          if (fullyOut(target)) target.classList.remove('is-in');
        }, 160));
      }
    });
  }, { root: deck, threshold: [0, 0.1, 0.2, 0.5] });
  [...panels, infoBlock].filter(Boolean).forEach((el) => revealObserver.observe(el));

  // 滚轮/触摸/翻页键一按就提前揭示下一屏：动效从滑动开始一直持续到落定，
  // 底态本身是半透明，所以提前揭示不会出现空白。
  const revealAhead = (direction) => {
    const target = panels[current + direction];
    if (target) {
      clearTimeout(resetTimers.get(target));
      target.classList.add('is-in');
    }
  };
  deck.addEventListener('wheel', (event) => {
    if (Math.abs(event.deltaY) < 6) return;
    revealAhead(event.deltaY > 0 ? 1 : -1);
  }, { passive: true });

  let touchStartY = 0;
  deck.addEventListener('touchstart', (event) => {
    touchStartY = event.touches[0]?.clientY || 0;
  }, { passive: true });
  deck.addEventListener('touchmove', (event) => {
    const delta = touchStartY - (event.touches[0]?.clientY || 0);
    if (Math.abs(delta) < 24) return;
    revealAhead(delta > 0 ? 1 : -1);
  }, { passive: true });

  deck.addEventListener('keydown', (event) => {
    if (['ArrowDown', 'PageDown', ' '].includes(event.key)) revealAhead(1);
    if (['ArrowUp', 'PageUp'].includes(event.key)) revealAhead(-1);
  });

  // 首屏定位：直接落在地址对应的那一屏；先渲染一帧隐藏态，再触发入场。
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
    // 「预约咨询」这类只弹窗的入口不参与分屏跳转，否则点开会顺带翻到项目课程那一屏
    if (link.hasAttribute('data-consult')) return;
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

  // 项目缩略图分页：翻页只换下方缩略图，详情保持不动；选中项不在本页时自动选本页第一个
  const thumbsPager = site.querySelector('[data-thumbs-pager]');
  if (thumbsPager) {
    const allThumbs = Array.from(site.querySelectorAll('.thumb'));
    const pageButtons = Array.from(thumbsPager.querySelectorAll('[data-thumb-page-btn]'));
    const totalPages = pageButtons.length || 1;
    let page = 1;
    const showThumbPage = (next) => {
      page = Math.max(1, Math.min(totalPages, next));
      allThumbs.forEach((thumb) => {
        thumb.hidden = Number(thumb.dataset.thumbPage) !== page;
      });
      pageButtons.forEach((button) => {
        button.classList.toggle('is-active', Number(button.dataset.thumbPageBtn) === page);
      });
      thumbsPager.querySelector('[data-thumb-prev]').disabled = page === 1;
      thumbsPager.querySelector('[data-thumb-next]').disabled = page === totalPages;
      const visible = allThumbs.filter((thumb) => Number(thumb.dataset.thumbPage) === page);
      if (visible.length && !visible.some((thumb) => thumb.classList.contains('is-active'))) {
        visible[0].click();
      }
    };
    thumbsPager.addEventListener('click', (event) => {
      const numbered = event.target.closest('[data-thumb-page-btn]');
      if (numbered) {
        showThumbPage(Number(numbered.dataset.thumbPageBtn));
        return;
      }
      if (event.target.closest('[data-thumb-prev]')) showThumbPage(page - 1);
      if (event.target.closest('[data-thumb-next]')) showThumbPage(page + 1);
    });
  }

  // 免费评估：结果放弹层，避免撑破一屏
  const assessForm = site.querySelector('[data-assess-form]');
  if (assessForm) {
    bindSubmit(assessForm, async (values) => {
      const result = await customerApi.recommend({
        age: values.age ? Number(values.age) : null,
        education: values.education || null,
        intent: values.intent || null,
        language_level: values.language_level || null,
        hands_on: values.hands_on || null,
        logical_thinking: values.logical_thinking || null,
      });
      openModal({
        title: '可以先考虑的方向',
        subtitle: '初步判断，最终以顾问核实为准',
        wide: true,
        body: `<div class="rec-wrap" style="margin-top:0">${renderRecommendation(result)}</div>`,
        onMount(root) {
          // 留资：写入 CRM 线索并由系统分配给接洽顾问
          const leadForm = root.querySelector('[data-lead-form]');
          if (!leadForm) return;
          const bestName = result.best_match?.project?.project_name || '';
          bindSubmit(leadForm, async (values) => {
            const receipt = await customerApi.inquiry({
              customer_name: String(values.customer_name || '').trim(),
              contact_phone: String(values.contact_phone || '').trim(),
              background_info: [
                '来源：官网免费评估',
                bestName ? `推荐方向：${bestName}` : '',
                result.summary ? `评估摘要：${result.summary}` : '',
              ].filter(Boolean).join('｜'),
            });
            const card = root.querySelector('[data-lead-card]');
            if (card) {
              card.innerHTML = `
                <div class="lead-done">
                  <span class="lead-done-icon">${icon('check', 18)}</span>
                  <div>
                    <b>${esc(receipt.message)}</b>
                    <p>想立刻沟通也可以直接致电 020-37628058（工作日 9:00–18:00）。</p>
                  </div>
                </div>`;
            }
            toast('已提交，顾问会尽快联系你');
          });
        },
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
        <span class="brand-mark">海</span>
        <span class="brand-text"><strong>海驿跨境留学智服系统</strong><span style="display:block">HAIYI ABROAD SERVICE</span></span>
      </div>
      <div class="auth-quote">
        <h2>把学员的每一步，<br>都记录在<em>同一个地方</em>。</h2>
        <p>成绩、请假、反馈与心理关怀在学员端一目了然；线索、日报、审批与预警在员工端闭环处理。</p>
      </div>
      <div class="auth-meta">
        <span>跨境留学规划</span>
        <span>全流程智能服务</span>
        <span>广州市越秀区</span>
      </div>
    </div>

    <div class="auth-panel">
      <div class="auth-card">
        <a class="back" href="#/">${icon('arrowLeft', 14)} 返回首页</a>
        <h1 data-auth-title>登录海驿跨境留学智服系统</h1>
        <p class="lead" data-auth-lead>学员与员工使用同一入口，登录后按身份进入对应工作台。</p>

        <div data-auth-pane="login">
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

          <p class="auth-switch">还没有学员账号？<button type="button" data-auth-switch="register">注册一个</button></p>

          <div class="auth-demo">
            <div class="title">演示账号 · 本地环境</div>
            <p class="hint">点击任一账号自动填入账号与密码。</p>
            <div class="accounts">
              <button class="item" type="button" data-demo-user="leader01" data-demo-role="EMPLOYEE">领导 · 市场部总监</button>
              <button class="item" type="button" data-demo-user="leader02" data-demo-role="EMPLOYEE">领导 · 教学部主任</button>
              <button class="item" type="button" data-demo-user="teacher02" data-demo-role="EMPLOYEE">班主任 · 教学部</button>
              <button class="item" type="button" data-demo-user="advisor02" data-demo-role="EMPLOYEE">顾问 · 林小雨</button>
              <button class="item" type="button" data-demo-user="advisor01" data-demo-role="EMPLOYEE">顾问 · 张顾问</button>
              <button class="item" type="button" data-demo-user="student02" data-demo-role="STUDENT">学员</button>
              <button class="item item--wide" type="button" data-demo-user="admin01" data-demo-role="EMPLOYEE">管理员（后台）</button>
            </div>
            <div class="tip">管理员可在侧边栏「数据管理」查看全量数据。</div>
          </div>
        </div>

        <div data-auth-pane="register" hidden>
          <form class="auth-form" data-register-form>
            <div class="sx-form-grid" style="gap:14px">
              <div class="sx-field">
                <label for="reg-realname">姓名 *</label>
                <input class="sx-input" id="reg-realname" name="real_name" required maxlength="50" autocomplete="name" placeholder="请输入真实姓名">
              </div>
              <div class="sx-field">
                <label for="reg-phone">手机号</label>
                <input class="sx-input" id="reg-phone" name="contact_phone" maxlength="25" autocomplete="tel" placeholder="用于接收通知">
              </div>
            </div>
            <div class="sx-field">
              <label for="reg-username">登录名 *</label>
              <input class="sx-input" id="reg-username" name="username" required minlength="3" maxlength="50"
                autocomplete="username" placeholder="字母、数字或下划线，3–50 位">
            </div>
            <div class="sx-field">
              <label for="reg-password">密码 *</label>
              <input class="sx-input" id="reg-password" name="password" type="password" required minlength="8"
                autocomplete="new-password" placeholder="至少 8 位">
            </div>
            <div class="sx-field">
              <label for="reg-confirm">确认密码 *</label>
              <input class="sx-input" id="reg-confirm" name="confirm" type="password" required
                autocomplete="new-password" placeholder="再输入一次密码">
            </div>
            <div class="sx-error" data-register-error></div>
            <button class="sx-btn sx-btn--block" type="submit">注册并进入学习中心 ${icon('arrow', 15)}</button>
          </form>
          <p class="auth-switch">已经有账号？<button type="button" data-auth-switch="login">返回登录</button></p>
          <p class="auth-note">员工账号由公司管理员创建，不在此处注册。</p>
        </div>
      </div>
    </div>
  </div>`;
}

function mountLogin(root, ctx) {
  const next = ctx.query.next || '';
  const title = root.querySelector('[data-auth-title]');
  const lead = root.querySelector('[data-auth-lead]');
  const panes = {
    login: root.querySelector('[data-auth-pane="login"]'),
    register: root.querySelector('[data-auth-pane="register"]'),
  };

  const setMode = (mode) => {
    panes.login.hidden = mode !== 'login';
    panes.register.hidden = mode !== 'register';
    title.textContent = mode === 'login' ? '登录海驿跨境留学智服系统' : '注册学员账号';
    lead.textContent = mode === 'login'
      ? '学员与员工使用同一入口，登录后按身份进入对应工作台。'
      : '填写基本信息即可开通学员账号，注册完成后直接进入学习中心。';
    root.querySelector(mode === 'login' ? '#login-username' : '#reg-realname')?.focus();
  };

  root.querySelectorAll('[data-auth-switch]').forEach((button) => {
    button.addEventListener('click', () => setMode(button.dataset.authSwitch));
  });

  /* ---------------------------------------------------------------- 登录 */
  const form = root.querySelector('[data-login-form]');
  const errorBox = root.querySelector('[data-login-error]');

  root.querySelectorAll('[data-role]').forEach((button) => {
    button.addEventListener('click', () => {
      root.querySelectorAll('[data-role]').forEach((item) => item.classList.toggle('is-active', item === button));
      const role = button.dataset.role;
      root.querySelector('#login-username').value = role === 'STUDENT' ? 'student02' : '';
      root.querySelector('#login-username').focus();
    });
  });

  /* 演示账号：点击即填入账号与统一密码，并同步切换身份标签 */
  const DEMO_PASSWORD = 'Yuejiao@2026';
  const demoItems = [...root.querySelectorAll('[data-demo-user]')];
  const pickDemo = (item) => {
    const username = item.dataset.demoUser;
    const label = item.textContent.trim();
    const role = item.dataset.demoRole === 'STUDENT' ? 'STUDENT' : 'EMPLOYEE';
    root.querySelectorAll('[data-role]').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.role === role));
    root.querySelector('#login-username').value = username;
    root.querySelector('#login-password').value = DEMO_PASSWORD;
    errorBox.textContent = '';
    demoItems.forEach((node) => node.classList.toggle('is-picked', node === item));
    form.querySelector('[type="submit"]').focus();
    toast(`已填入「${label}」演示账号，点登录即可进入`);
  };
  demoItems.forEach((item) => {
    item.addEventListener('click', () => pickDemo(item));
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

  /* ---------------------------------------------------------------- 注册 */
  const regForm = root.querySelector('[data-register-form]');
  const regError = root.querySelector('[data-register-error]');

  regForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(regForm);
    const username = String(values.get('username') || '').trim();
    const password = String(values.get('password') || '');
    const confirm = String(values.get('confirm') || '');
    const phone = String(values.get('contact_phone') || '').trim();

    const fail = (message) => { regError.textContent = message; toast(message, 'err'); };
    // 老页面可能还缓存着旧版 api.js，这里给一句可操作的提示，而不是抛出 TypeError。
    if (typeof authApi.register !== 'function') {
      return fail('页面脚本还是旧版本，请强制刷新（Cmd+Shift+R）后再试');
    }
    if (!/^[A-Za-z0-9_]{3,50}$/.test(username)) return fail('登录名只能使用字母、数字和下划线，长度 3–50 位');
    if (password.length < 8) return fail('密码至少 8 位，建议字母与数字混合');
    if (password !== confirm) return fail('两次输入的密码不一致');
    if (phone && !/^\d{7,15}$/.test(phone.replace(/[\s-]/g, ''))) return fail('手机号格式看起来不对');

    const button = regForm.querySelector('[type="submit"]');
    regError.textContent = '';
    button.disabled = true;
    button.innerHTML = '正在创建账号…';
    try {
      const result = await authApi.register({
        real_name: String(values.get('real_name') || '').trim(),
        username,
        password,
        contact_phone: phone || null,
      });
      setSession(result.access_token, result.user);
      window.dispatchEvent(new CustomEvent('auth:changed', { detail: result.user }));
      go('/student', { replace: true });
      toast(`账号已创建，欢迎你，${result.user.real_name}`);
    } catch (error) {
      regError.textContent = error.message;
      toast(error.message, 'err');
    } finally {
      button.disabled = false;
      button.innerHTML = `注册并进入学习中心 ${icon('arrow', 15)}`;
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
  deckRoute('/', '海驿跨境留学智服系统', '/'),
  deckRoute('/projects', '课程项目', '/projects'),
  deckRoute('/events', '活动讲座', '/events'),
  deckRoute('/about', '关于我们', '/about'),
  deckRoute('/assessment', '免费评估', '/projects'),
  { path: '/projects/:id', title: '课程详情', layout: 'public', navActive: '/projects', footer: true, render: renderProjectDetail },
  { path: '/login', title: '登录', layout: 'bare', render: renderLogin, mounted: mountLogin },
];
