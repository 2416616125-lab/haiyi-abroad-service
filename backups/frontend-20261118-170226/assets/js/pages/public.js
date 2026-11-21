/**
 * 官网（公开站点）：首屏、课程项目（含免费评估）、活动讲座（含报名）、关于我们（含招聘）、登录。
 * 视觉为深色影院式，内容只读取公开接口，不涉及需要身份的业务数据。
 */

import { customerApi, authApi, setSession } from '../core/api.js';
import {
  bindSubmit, esc, fmtDateTime, icon, openModal, toast, weekdayLabel,
} from '../core/ui.js';
import { go } from '../core/router.js';

/* ------------------------------------------------------------------ 影像素材 */

/** 首屏企业文化动图：五张城市 / 校园照片自动交叉淡入，并缓慢推近。 */
const CINE = [
  { img: 'hero-singapore.jpg', alt: '城市天际线与滨海步道', pin: '新加坡 · 滨海湾' },
  { img: 'city-river.jpg', alt: '河畔城市建筑', pin: '城市与校园' },
  { img: 'gallery-germany.jpg', alt: '欧洲老城街道', pin: '德国 · 双元制城镇' },
  { img: 'campus-red.jpg', alt: '红砖校舍与草坪', pin: '合作院校' },
  { img: 'grad-view.jpg', alt: '年轻人一起眺望城市', pin: '毕业与出发' },
];

const CATEGORY_IMAGES = {
  新加坡升学: ['gallery-singapore.jpg', 'hero-singapore.jpg', 'city-modern.jpg', 'city-river.jpg'],
  德国双元制: ['gallery-germany.jpg', 'city-europe.jpg', 'campus-red.jpg'],
  学历提升: ['gallery-graduate.jpg', 'grad-view.jpg', 'library-shelf.jpg'],
};
const FALLBACK_IMAGES = ['gallery-library.jpg', 'campus-red.jpg', 'lecture-hall.jpg', 'class-collab.jpg'];

function projectImage(project, index = 0) {
  const pool = CATEGORY_IMAGES[project?.category] || FALLBACK_IMAGES;
  return pool[Math.abs(index) % pool.length];
}

/* ------------------------------------------------------------------ 公共片段 */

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

function sectionHead({ kicker, title, desc = '', action = '' }) {
  return `<div class="sx-head">
    <div>
      <span class="page-kicker">${esc(kicker)}</span>
      <h2 class="mt-12">${title}</h2>
      ${desc ? `<p>${desc}</p>` : ''}
    </div>
    ${action}
  </div>`;
}

function emptyBox(title, desc) {
  return `<div class="sx-empty">${icon('layers', 30)}<div>${esc(title)}</div>
    ${desc ? `<div class="tiny mt-8" style="color:rgba(255,255,255,.28)">${esc(desc)}</div>` : ''}</div>`;
}

/* ------------------------------------------------------------------ 项目卡 / 活动 */

function projectCard(project, index = 0) {
  return `<a class="pcard" href="#/projects/${project.id}"
    data-cat="${esc(project.category || '')}" data-name="${esc(project.project_name || '')}">
    <div class="pcard-media">
      <img src="assets/img/${projectImage(project, index)}" alt="${esc(project.category || '升学项目')}方向配图" loading="lazy" decoding="async">
      <span class="pcard-cat">${esc(project.category || '升学项目')}</span>
    </div>
    <div class="pcard-body">
      <h3>${esc(project.project_name)}</h3>
      <p class="clip-3">${esc(project.description || '项目详情请咨询顾问。')}</p>
      <div class="pcard-meta">
        ${project.duration_text ? `<span>学制 <b>${esc(project.duration_text)}</b></span>` : ''}
        ${project.tuition_text ? `<span>费用 <b>${esc(project.tuition_text)}</b></span>` : ''}
      </div>
      <span class="pcard-link">查看项目详情 ${icon('arrow', 14)}</span>
    </div>
  </a>`;
}

function eventDateBlock(event) {
  const date = String(event.start_time).slice(0, 10);
  return `<div class="ev-date">
    <b>${esc(date.slice(8, 10))}</b>
    <span>${esc(date.slice(5, 7))} 月 · ${esc(weekdayLabel(date))}</span>
  </div>`;
}

function eventRow(event, { past = false } = {}) {
  const max = event.max_participants || 0;
  const joined = event.current_participants || 0;
  const ratio = max ? Math.min(100, Math.round((joined / max) * 100)) : 0;
  return `<article class="ev${past ? ' ev--past' : ''}">
    ${eventDateBlock(event)}
    <div>
      <h3>${esc(event.event_name)}</h3>
      <div class="ev-meta">
        <span>${icon('clock', 13)}${esc(fmtDateTime(event.start_time))}</span>
        ${event.location ? `<span>${icon('pin', 13)}${esc(event.location)}</span>` : ''}
        ${event.event_type ? `<span>${esc(event.event_type)}</span>` : ''}
      </div>
      ${event.description ? `<p class="ev-desc clip-2">${esc(event.description)}</p>` : ''}
    </div>
    <div class="ev-side">
      ${past
        ? '<span class="page-kicker" style="color:rgba(255,255,255,.3)">已结束</span>'
        : `${max ? `<div class="ev-cap">已报名 ${joined} / ${max}<div class="bar"><i style="width:${ratio}%"></i></div></div>` : ''}
           <button class="sx-btn sx-btn--sm" type="button" data-register="${event.id}" data-name="${esc(event.event_name)}">报名这一场</button>`}
    </div>
  </article>`;
}

function openRegisterModal(eventId, eventName) {
  openModal({
    title: '预约活动名额',
    subtitle: eventName,
    body: `<form data-register-form>
      <div class="sx-form-grid">
        <div class="sx-field">
          <label for="reg-name">姓名</label>
          <input class="sx-input" id="reg-name" name="customer_name" required maxlength="150" placeholder="请输入你的姓名">
        </div>
        <div class="sx-field">
          <label for="reg-phone">手机号</label>
          <input class="sx-input" id="reg-phone" name="contact_phone" required maxlength="25" placeholder="用于接收活动提醒">
        </div>
        <div class="span-2 rec-note" style="margin-top:4px">报名信息仅用于活动通知与顾问联系，不会对外公开。</div>
      </div>
    </form>`,
    footer: `<button class="sx-btn sx-btn--line" type="button" data-cancel>取消</button>
             <button class="sx-btn sx-btn--sm" type="button" data-confirm>确认报名</button>`,
    onMount(root, close) {
      const form = root.querySelector('[data-register-form]');
      root.querySelector('[data-cancel]').addEventListener('click', close);
      bindSubmit(form, async (values) => {
        const receipt = await customerApi.register(eventId, {
          customer_name: values.customer_name,
          contact_phone: values.contact_phone,
        });
        close();
        toast(`报名成功，报名编号 ${receipt.registration_id}`);
        go('/events');
      });
      root.querySelector('[data-confirm]').addEventListener('click', () => form.requestSubmit());
      root.querySelector('#reg-name').focus();
    },
  });
}

/** 企业影片：先留白，只给一个可替换的播放位。 */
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
             <a class="sx-btn sx-btn--sm" href="#/projects">去看课程项目</a>`,
    onMount(root, close) {
      root.querySelector('[data-close]').addEventListener('click', close);
    },
  });
}

/* ------------------------------------------------------------------ 首屏 */

function renderHome() {
  return `
  <section class="cine" data-cine>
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
      <h1 class="cine-title">四十五年，<br>把升学的每一步<em>讲清楚</em>。</h1>
      <p class="cine-sub">
        新加坡国际本硕、德国双元制、国内学历提升三条主线。
        从第一次评估到落地入学，同一位顾问跟到底。
      </p>
      <div class="cine-actions">
        <button class="sx-btn" type="button" data-next-page>下一屏 · 课程项目 ${icon('arrow', 16)}</button>
        <button class="sx-btn sx-btn--ghost" type="button" data-play-film>${icon('play', 15)} 播放企业影片</button>
      </div>
    </div>

    <nav class="cine-index" aria-label="页面索引">
      ${[
        ['/', '01', '首页'],
        ['/projects', '02', '课程项目'],
        ['/events', '03', '活动讲座'],
        ['/about', '04', '关于我们'],
      ].map(([href, no, label]) => `
        <a href="#${href}" class="${href === '/' ? 'is-active' : ''}"><i>${no}</i>${esc(label)}</a>`).join('')}
    </nav>

    <div class="cine-foot">
      <div class="cine-foot-inner">
        <div class="cine-stats">
          <div><b>1981<small> 年</small></b><span>创办年份</span></div>
          <div><b>3<small> 条</small></b><span>升学主线</span></div>
          <div><b>98<small>%+</small></b><span>签证通过率</span></div>
          <div><b>数百<small> 所</small></b><span>合作院校</span></div>
        </div>
        <span class="cine-scroll">下滑或点击进入下一篇 <i></i></span>
      </div>
    </div>
  </section>`;
}

function mountHome(root) {
  const cine = root.querySelector('[data-cine]');
  if (!cine) return;

  root.querySelector('[data-next-page]')?.addEventListener('click', () => go('/projects'));
  root.querySelector('[data-play-film]')?.addEventListener('click', openFilmModal);

  // 首屏不滚动：滚轮 / 触屏上滑 / 方向键都视为「进入下一篇」。
  let acc = 0;
  let locked = false;
  const next = () => {
    if (locked) return;
    locked = true;
    go('/projects');
  };

  cine.addEventListener('wheel', (event) => {
    if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    acc += event.deltaY;
    if (acc > 120) next();
    if (acc < 0) acc = 0;
  }, { passive: true });

  let startY = 0;
  cine.addEventListener('touchstart', (event) => { startY = event.touches[0].clientY; }, { passive: true });
  cine.addEventListener('touchend', (event) => {
    if (startY - event.changedTouches[0].clientY > 70) next();
  }, { passive: true });

  const onKey = (event) => {
    if (!cine.isConnected) { window.removeEventListener('keydown', onKey); return; }
    if (['ArrowDown', 'PageDown', ' '].includes(event.key)) {
      event.preventDefault();
      next();
    }
  };
  window.addEventListener('keydown', onKey);
}

/* ------------------------------------------------------------------ 课程项目 + 免费评估 */

function renderAssessForm() {
  return `<div class="assess-card">
    <div class="card-title">
      <h3>学生情况</h3>
      <span>带 * 为必填 · 其余可留空</span>
    </div>
    <form data-assess-form>
      <div class="sx-form-grid">
        <div class="sx-field">
          <label for="a-name">学生姓名</label>
          <input class="sx-input" id="a-name" name="name" maxlength="100" placeholder="选填">
        </div>
        <div class="sx-field">
          <label for="a-age">年龄 *</label>
          <input class="sx-input" id="a-age" name="age" type="number" min="10" max="100" required placeholder="例如 18">
        </div>
        <div class="sx-field">
          <label for="a-education">最高学历 *</label>
          <select class="sx-select" id="a-education" name="education" required>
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
          <label for="a-stage">在读阶段</label>
          <input class="sx-input" id="a-stage" name="study_stage" maxlength="100" placeholder="如 高二 / 大专三年级">
        </div>
        <div class="sx-field">
          <label for="a-intent">意向方向</label>
          <select class="sx-select" id="a-intent" name="intent">
            <option value="">不限</option>
            <option>新加坡升学</option>
            <option>德国双元制</option>
            <option>学历提升</option>
            <option>国际研学</option>
          </select>
        </div>
        <div class="sx-field">
          <label for="a-language">语言水平</label>
          <input class="sx-input" id="a-language" name="language_level" maxlength="200" placeholder="如 雅思 5.5 / 德语零基础">
        </div>
        <div class="sx-field">
          <label for="a-hands">动手能力</label>
          <select class="sx-select" id="a-hands" name="hands_on">
            <option value="">未评估</option>
            <option>强</option>
            <option>一般</option>
            <option>弱</option>
          </select>
        </div>
        <div class="sx-field">
          <label for="a-logic">逻辑思维</label>
          <select class="sx-select" id="a-logic" name="logical_thinking">
            <option value="">未评估</option>
            <option>强</option>
            <option>一般</option>
            <option>弱</option>
          </select>
        </div>
        <div class="sx-field span-2">
          <label for="a-note">补充说明</label>
          <textarea class="sx-textarea" id="a-note" name="raw_text" maxlength="5000"
            placeholder="例如：孩子高二在读，数学物理较好，希望本科阶段出国，预算 30 万以内"></textarea>
        </div>
        <div class="span-2">
          <div class="row" style="gap:22px;flex-wrap:wrap">
            <label class="sx-check"><input type="checkbox" name="no_criminal_record"> 可提供无犯罪记录证明</label>
            <label class="sx-check"><input type="checkbox" name="family_support"> 家庭支持长期海外学习</label>
          </div>
        </div>
      </div>
      <div class="sx-actions">
        <button class="sx-btn sx-btn--line" type="reset">重置</button>
        <button class="sx-btn" type="submit">看看适合的方向 ${icon('arrow', 15)}</button>
      </div>
    </form>
  </div>`;
}

function renderAssessmentSection() {
  return `<section class="sx-section" id="assess">
    <div class="wrap-site">
      <div class="assess-wrap">
        <div class="assess-intro">
          <span class="page-kicker">FREE ASSESSMENT</span>
          <h2 class="mt-12">先看清条件，<br>再一起<em>规划路径</em>。</h2>
          <p>
            填一遍基础信息，我们会列出可以优先考虑的方向和理由，
            以及还需要你补充确认的几项。信息越完整，建议越具体。
          </p>
          <ul class="assess-points">
            <li><b>01</b><div><strong>学历与在读阶段</strong><span>决定可申的起点，也决定要不要先读预科或语言班。</span></div></li>
            <li><b>02</b><div><strong>语言与预算</strong><span>影响国家选择、学制长短，以及四年下来的总花费区间。</span></div></li>
            <li><b>03</b><div><strong>时间与家庭支持</strong><span>决定申请节奏，以及能不能长期在海外学习与生活。</span></div></li>
          </ul>
          <p class="assess-tip">评估结果只作参考，最终录取与费用以院校当年招生简章为准。</p>
        </div>
        ${renderAssessForm()}
      </div>
      <div class="rec-wrap" data-result>
        <div class="rec-empty">
          ${icon('target', 28)}
          <div>填写左侧信息后，这里会列出可以优先考虑的方向</div>
          <div class="tiny" style="color:rgba(255,255,255,.24)">先给一个初步判断，最终以顾问核实为准</div>
        </div>
      </div>
    </div>
  </section>`;
}

async function renderProjects(ctx) {
  const projects = await customerApi.projects().catch(() => []);
  const categories = ['全部', ...new Set((projects || []).map((item) => item.category).filter(Boolean))];
  const initialCategory = ctx.query.cat || '全部';

  return `
  ${pageTop({
    no: '02',
    kicker: 'PROGRAMMES',
    title: '课程项目',
    lead: '按学历阶段与意向方向筛选。每个项目都标注了学制与费用口径，点开可看到适合人群、申请流程与还需要确认的条件。',
    meta: [`${(projects || []).length} 个在招项目`, `${categories.length - 1} 个方向`, '广州 · 新加坡 · 德国'],
    image: 'city-modern.jpg',
  })}

  <section class="sx-section">
    <div class="wrap-site">
      <div class="sx-toolbar">
        <div class="sx-chips" data-cat-list>
          ${categories.map((cat) => `<button class="sx-chip ${cat === initialCategory ? 'is-active' : ''}" type="button" data-cat="${esc(cat)}">${esc(cat)}</button>`).join('')}
        </div>
        <div class="sx-search">
          <input class="sx-input" placeholder="搜索项目关键词" data-search value="${esc(ctx.query.q || '')}">
          <button class="sx-btn sx-btn--line" type="button" data-search-go>${icon('search', 14)}</button>
        </div>
      </div>

      <div class="sx-grid sx-grid--3" data-project-grid>
        ${(projects || []).length
          ? projects.map(projectCard).join('')
          : emptyBox('暂无已发布项目', '管理员在数据管理平台发布后会显示在这里')}
      </div>
    </div>
  </section>

  <section class="sx-section">
    <div class="wrap-site">
      ${sectionHead({
        kicker: 'HOW IT WORKS',
        title: '从第一次咨询到落地，分四步',
        desc: '每一步都有明确的交付物，你能清楚知道当下处在哪一环、下一步由谁推进。',
      })}
      <div class="flow">
        <div><b>STEP 01</b><h4>初步评估</h4><p>学历、语言、预算与意向国家四项信息，先判断可行区间。</p></div>
        <div><b>STEP 02</b><h4>路径方案</h4><p>给出 2–3 条备选路径，标清学制、费用与录取门槛差异。</p></div>
        <div><b>STEP 03</b><h4>材料与申请</h4><p>文书、成绩单、公证与院校投递，由顾问逐项跟进节点。</p></div>
        <div><b>STEP 04</b><h4>签证与行前</h4><p>签证策略、住宿与落地支持，入学后仍有班主任跟进。</p></div>
      </div>
    </div>
  </section>

  ${renderAssessmentSection()}`;
}

function mountProjects(root, ctx = {}) {
  const cards = Array.from(root.querySelectorAll('.pcard'));
  const applyFilter = (category, keyword) => {
    cards.forEach((card) => {
      const matchCategory = !category || category === '全部' || card.dataset.cat === category;
      const matchKeyword = !keyword || (card.dataset.name || '').includes(keyword);
      card.classList.toggle('hidden', !(matchCategory && matchKeyword));
    });
  };

  root.querySelector('[data-cat-list]')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-cat]');
    if (!button) return;
    root.querySelectorAll('[data-cat]').forEach((item) => item.classList.toggle('is-active', item === button));
    applyFilter(button.dataset.cat, root.querySelector('[data-search]').value.trim());
  });

  const search = root.querySelector('[data-search]');
  const runSearch = () => applyFilter(
    root.querySelector('[data-cat].is-active')?.dataset.cat,
    search.value.trim(),
  );
  root.querySelector('[data-search-go]')?.addEventListener('click', runSearch);
  search?.addEventListener('keydown', (event) => { if (event.key === 'Enter') runSearch(); });

  // 评估表单
  const form = root.querySelector('[data-assess-form]');
  const resultBox = root.querySelector('[data-result]');
  if (form) {
    bindSubmit(form, async (values) => {
      const result = await customerApi.recommend({
        name: values.name || null,
        age: values.age ? Number(values.age) : null,
        education: values.education || null,
        study_stage: values.study_stage || null,
        intent: values.intent || null,
        language_level: values.language_level || null,
        hands_on: values.hands_on || null,
        logical_thinking: values.logical_thinking || null,
        raw_text: values.raw_text || null,
        no_criminal_record: values.no_criminal_record ? true : null,
        family_support: values.family_support ? true : null,
      });
      resultBox.innerHTML = renderRecommendation(result);
      resultBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('已经为你整理好方向');
    });
  }

  // 从「免费评估」入口进来时，直接落到评估区。
  const focusAssess = ctx.query?.assess === '1' || ctx.path === '/assessment';
  if (focusAssess) {
    setTimeout(() => {
      root.querySelector('#assess')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }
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
        </div>`).join('') : `<p>暂时没有特别贴近的方向，可以补充信息后再试一次。</p>`}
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
        <p style="margin-top:6px">把结果发给顾问，或预约一场说明会，当面确认录取条件与费用。</p>
      </div>
      <div class="row" style="gap:10px">
        <a class="sx-btn sx-btn--line" href="#/events">预约说明会</a>
        <a class="sx-btn sx-btn--sm" href="#/projects">看项目详情</a>
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ 项目详情 */

const DETAIL_STEPS = [
  ['初步评估', '学历、语言、预算与意向国家四项信息，先判断可行区间。'],
  ['路径方案', '给出 2–3 条备选路径，标清学制、费用与录取门槛差异。'],
  ['材料与申请', '文书、成绩单、公证与院校投递，由顾问逐项跟进节点。'],
  ['签证与行前', '签证策略、住宿与落地支持，入学后仍有班主任跟进。'],
];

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
      lead: '它可能已经下架，或链接不完整。回到项目列表可以继续浏览其他方向。',
      image: 'city-modern.jpg',
      crumbs: `<div class="page-crumbs"><a href="#/">首页</a><span>/</span><a href="#/projects">课程项目</a></div>`,
    })}
    <section class="sx-section"><div class="wrap-site">
      <a class="sx-btn sx-btn--ghost" href="#/projects">返回项目列表 ${icon('arrow', 15)}</a>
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
          <a class="sx-btn sx-btn--block" href="#/projects?assess=1">免费评估我的条件</a>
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

/* ------------------------------------------------------------------ 活动讲座 */

async function renderEvents() {
  const events = await customerApi.events().catch(() => []);
  const now = new Date();
  const parse = (value) => new Date(String(value).replace(' ', 'T'));
  const upcoming = (events || []).filter((event) => parse(event.start_time) >= now);
  const past = (events || []).filter((event) => parse(event.start_time) < now);
  const nearest = upcoming[0];

  return `
  ${pageTop({
    no: '03',
    kicker: 'EVENTS & LECTURES',
    title: '活动讲座',
    lead: '招生官见面会、政策解析会与文书工作坊。填姓名与手机号即可锁定名额，顾问会在活动前一天发送参会提醒。',
    meta: [`${upcoming.length} 场即将开始`, `${past.length} 场往期记录`, '线下 · 线上直播'],
    image: 'meetup.jpg',
  })}

  <section class="sx-section">
    <div class="wrap-site">
      ${sectionHead({
        kicker: 'UPCOMING',
        title: '即将开始',
        desc: '每场活动都限人数，报名后会收到具体地址或直播链接。',
        action: `<span class="page-kicker">${upcoming.length} 场</span>`,
      })}
      <div class="ev-list">
        ${upcoming.length
          ? upcoming.map((event) => eventRow(event)).join('')
          : emptyBox('暂无已发布的活动', '关注公众号 gdjfgs333 可第一时间收到通知')}
      </div>
    </div>
  </section>

  <section class="sx-section">
    <div class="wrap-site">
      <div class="reg-panel">
        <div>
          <span class="page-kicker">REGISTRATION</span>
          <h2 class="mt-12">活动报名</h2>
          <p>留下姓名与手机号即可锁定名额。如果还没决定参加哪一场，可以直接在下面登记，由顾问按方向安排。</p>
          ${nearest ? `<div class="reg-target">
            <div class="t">最近一场</div>
            <b>${esc(nearest.event_name)}</b>
            <span>${esc(fmtDateTime(nearest.start_time))}${nearest.location ? ` · ${esc(nearest.location)}` : ''}</span>
          </div>` : '<div class="reg-target"><div class="t">提示</div><b>近期暂无排期</b><span>登记后顾问会在新场次确定时联系你</span></div>'}
          <ul class="reg-steps">
            <li><b>01</b><span>提交姓名与手机号，系统立即返回报名编号。</span></li>
            <li><b>02</b><span>顾问在活动前一天电话或短信确认到场方式。</span></li>
            <li><b>03</b><span>现场可携带成绩单，招生官会做一对一评估。</span></li>
          </ul>
        </div>

        <div>
          <form data-event-register ${nearest ? `data-event-id="${nearest.id}"` : 'data-event-id=""'}>
            <div class="sx-form-grid">
              <div class="sx-field">
                <label for="ev-name">姓名 *</label>
                <input class="sx-input" id="ev-name" name="customer_name" required maxlength="150" placeholder="请输入你的姓名">
              </div>
              <div class="sx-field">
                <label for="ev-phone">手机号 *</label>
                <input class="sx-input" id="ev-phone" name="contact_phone" required maxlength="25" placeholder="用于接收活动提醒">
              </div>
              <div class="span-2 rec-note" style="margin-top:2px">
                报名信息仅用于活动通知与顾问联系，不会对外公开。
              </div>
            </div>
            <div class="sx-actions">
              <button class="sx-btn" type="submit" ${nearest ? '' : 'disabled'}>
                ${nearest ? '提交报名' : '等待新场次'} ${icon('arrow', 15)}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </section>

  ${past.length ? `<section class="sx-section">
    <div class="wrap-site">
      ${sectionHead({ kicker: 'ARCHIVE', title: '往期活动', desc: '部分场次的资料与回放可以找顾问索取。' })}
      <div class="ev-list">${past.map((event) => eventRow(event, { past: true })).join('')}</div>
    </div>
  </section>` : ''}`;
}

function mountEvents(root) {
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-register]');
    if (button) openRegisterModal(button.dataset.register, button.dataset.name);
  });

  const form = root.querySelector('[data-event-register]');
  if (!form) return;
  const eventId = form.dataset.eventId;
  bindSubmit(form, async (values) => {
    if (!eventId) throw new Error('近期还没有可报名的场次，可以关注公众号等待通知');
    const receipt = await customerApi.register(eventId, {
      customer_name: values.customer_name,
      contact_phone: values.contact_phone,
    });
    form.reset();
    toast(`报名成功，报名编号 ${receipt.registration_id}`);
  });
}

/* ------------------------------------------------------------------ 关于我们 */

const HISTORY = [
  ['1981', '广东省教育服务有限公司成立', '从教育装备与教学服务起步，服务广东省内中小学。'],
  ['2005', '拓展国际教育业务', '开始承接国际研学、留学咨询与院校合作项目。'],
  ['2016', '引入德国双元制', '与德国企业与院校共建双元制培养通道，落地中德人才交流。'],
  ['2021', '四个业务板块成型', '国际教育、智慧教育、素质教育、实体教育四条线并行。'],
  ['2024', '划转至粤教国际', '2024 年 3 月划转至广东教育国际交流服务中心有限公司。'],
];

const JOBS = [
  ['升学顾问（新加坡方向）', '本科及以上，2 年以上留学咨询经验，能独立完成院校沟通与材料跟进。', '广州 · 越秀', '全职'],
  ['德语项目主管（双元制）', '德语 B2 及以上，熟悉德国双元制申请流程与企业对接。', '广州 / 德国', '全职'],
  ['学生事务专员（班主任）', '负责学员成绩、请假与心理关怀跟进，有学生工作经验优先。', '广州 · 越秀', '全职'],
  ['内容运营（新媒体）', '负责公众号与视频号的内容策划与剪辑，熟悉教育类内容表达。', '广州 · 越秀', '全职'],
];

function renderAbout() {
  return `
  ${pageTop({
    no: '04',
    kicker: 'ABOUT US',
    title: '关于我们',
    lead: '广东省教育服务有限公司（简称“小俊服务”）创办于 1981 年，2024 年 3 月划转至广东教育国际交流服务中心有限公司（粤教国际）。四十余年间，我们整合各方优质教育资源，搭建专业、可靠的文化教育综合服务平台。',
    meta: ['1981 年创办', '广州市越秀区', '5 个事业部', '省属国有教育服务品牌'],
    image: 'campus-red.jpg',
  })}

  <section class="sx-section">
    <div class="wrap-site about-quote">
      <blockquote>以教育为桥，<br>让每一次出发<br><em>都有清楚的路径</em>。</blockquote>
      <div class="body">
        <p><b>我们做什么。</b>国际教育是主航道：新加坡国际本硕、德国双元制、学历提升与国际研学。围绕这条主线，语言培训、材料准备、签证与落地支持都由同一个团队承接，学生不需要在多个机构之间来回解释自己的情况。</p>
        <p><b>我们怎么做事。</b>先把院校要求、时间成本与费用结构讲在前面，再谈申请。能做与不能做、需要满足与需要核实的条件，都写进方案里，避免用模糊承诺换取签约。</p>
        <p><b>我们希望留下什么。</b>一个学生从咨询到毕业，可能跨越四五年。我们希望这段时间里，他和家长始终知道下一步是什么、由谁负责。</p>
      </div>
    </div>
  </section>

  <section class="sx-section">
    <div class="wrap-site">
      ${sectionHead({ kicker: 'CULTURE', title: '企业文化', desc: '使命与价值观不是墙上的标语，而是我们判断一件事该不该做的依据。' })}
      <div class="creed">
        <article>
          <span class="k">MISSION · 使命</span>
          <h3>致力让生活更美好</h3>
          <p>以积极乐观的姿态向美而行：激发全体员工活力，践行初心使命，加速企业转型升级，为美好生活赋能。</p>
        </article>
        <article>
          <span class="k">VALUES · 价值观</span>
          <h3>向上向善，实干笃行</h3>
          <p>“向上”是社会责任与精神状态，“向善”是内在人格。学而能用是真学，知而能行是真知。</p>
        </article>
      </div>
    </div>
  </section>

  <section class="sx-section">
    <div class="wrap-site">
      <div class="strip-3">
        <figure>
          <img src="assets/img/students-group.jpg" alt="学生在校园台阶上合影" loading="lazy">
          <figcaption>一起出发的同学</figcaption>
        </figure>
        <figure>
          <img src="assets/img/class-collab.jpg" alt="学生围桌讨论课程内容" loading="lazy">
          <figcaption>小班课与小组作业</figcaption>
        </figure>
        <figure>
          <img src="assets/img/lecture-hall.jpg" alt="阶梯教室授课场景" loading="lazy">
          <figcaption>课堂与讲座</figcaption>
        </figure>
      </div>
    </div>
  </section>

  <section class="sx-section">
    <div class="wrap-site">
      ${sectionHead({ kicker: 'HISTORY', title: '四十五年，一步一步走过来' })}
      <ul class="history">
        ${HISTORY.map(([year, title, desc]) => `
          <li><span class="y">${year}</span><div><b>${esc(title)}</b><p>${esc(desc)}</p></div></li>`).join('')}
      </ul>
    </div>
  </section>

  <section class="sx-section">
    <div class="wrap-site">
      ${sectionHead({ kicker: 'STRUCTURE', title: '五个事业部，各自面对一类真实需求', desc: '从职业人才培养到科技赛事，业务边界清晰，资源可以互相调用。' })}
      <ul class="dept-list">
        ${[
          ['双元制事业部', '专注德国双元制教育模式的探索与推广，构建中德人才交流与合作的桥梁。'],
          ['智能装备事业部', '联合高校与机构资源，提供大学生实习平台、智慧校园、AI 助教与实验室共建服务。'],
          ['课后服务事业部', '围绕“双减”落地，构建“教育 + 科技 + 文化”三位一体的课后服务生态。'],
          ['研学服务事业部', '整合超 200 个在地化研学资源，打造主题研学、劳动教育与职业体验产品。'],
          ['科技赛事事业部', '承办青少年机器人、人工智能创新挑战赛等官方赛事，提供备赛与成果孵化支持。'],
        ].map(([name, desc], index) => `
          <li><span class="no">0${index + 1}</span><b>${esc(name)}</b><p>${esc(desc)}</p></li>`).join('')}
      </ul>
    </div>
  </section>

  <section class="sx-section">
    <div class="wrap-site">
      ${sectionHead({
        kicker: 'CAREERS',
        title: '招聘信息',
        desc: '我们更看重对学生的耐心和对细节的较真。以下岗位长期开放，也欢迎应届生投递实习岗。',
      })}
      <div class="job-list">
        ${JOBS.map(([title, req, place, type]) => `
          <a class="job" href="mailto:postmaster@ges1981.com?subject=${encodeURIComponent(`应聘：${title}`)}">
            <div>
              <h4>${esc(title)}</h4>
              <div class="req">${esc(req)}</div>
            </div>
            <span class="place">${esc(place)}</span>
            <span class="type">${esc(type)}</span>
            <span class="go">${icon('arrow', 16)}</span>
          </a>`).join('')}
      </div>
      <div class="job-note">
        <span>投递方式：发送简历至 <a href="mailto:postmaster@ges1981.com">postmaster@ges1981.com</a>，邮件标题写明「应聘 + 岗位」。</span>
        <span>本页岗位为演示内容，不对应真实在招职位。</span>
      </div>
    </div>
  </section>

  <section class="sx-section">
    <div class="wrap-site contact-grid">
      <div>
        <span class="page-kicker">CONTACT</span>
        <h2 class="page-title" style="font-size:clamp(24px,2.8vw,36px);margin:16px 0 22px">联系我们</h2>
        <div class="contact-list">
          <div><span class="k">地址</span><span class="v">广东省广州市越秀区东风东路 723 号高教大厦二楼</span></div>
          <div><span class="k">邮编</span><span class="v">510599</span></div>
          <div><span class="k">电话</span><span class="v">020-37628058</span></div>
          <div><span class="k">邮箱</span><span class="v">postmaster@ges1981.com</span></div>
          <div><span class="k">公众号</span><span class="v">gdjfgs333</span></div>
          <div><span class="k">网址</span><span class="v">www.gdjyfw.cn</span></div>
          <div><span class="k">到访</span><span class="v">建议提前电话预约，工作日 9:00–18:00</span></div>
        </div>
      </div>

      <div class="contact-cta">
        <span class="page-kicker">NEXT STEP</span>
        <h3 class="mt-12">先做一次免费评估</h3>
        <p>电话咨询时，顾问通常需要先了解学历、语言与预算。提前填写评估表，可以省掉一轮来回沟通。</p>
        <a class="sx-btn sx-btn--block mt-24" href="#/projects?assess=1">打开免费评估 ${icon('arrow', 15)}</a>
        <a class="sx-btn sx-btn--ghost sx-btn--block" href="#/events">看看近期活动</a>
      </div>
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
        <span class="brand-mark" style="width:38px;height:38px">粤</span>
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

export const publicRoutes = [
  { path: '/', title: '国际教育综合服务平台', layout: 'public', navActive: '/', render: renderHome, mounted: mountHome },
  { path: '/projects', title: '课程项目', layout: 'public', navActive: '/projects', render: renderProjects, mounted: mountProjects },
  { path: '/projects/:id', title: '课程详情', layout: 'public', navActive: '/projects', render: renderProjectDetail },
  { path: '/events', title: '活动讲座', layout: 'public', navActive: '/events', render: renderEvents, mounted: mountEvents },
  {
    path: '/assessment',
    title: '免费评估',
    layout: 'public',
    navActive: '/projects',
    render: renderProjects,
    mounted: (root, ctx) => mountProjects(root, { ...ctx, path: '/assessment' }),
  },
  { path: '/about', title: '关于我们', layout: 'public', navActive: '/about', render: renderAbout },
  { path: '/login', title: '登录', layout: 'bare', render: renderLogin, mounted: mountLogin },
];
