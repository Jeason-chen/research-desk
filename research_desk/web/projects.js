import { $, app, actions, btn, close, esc, go, icon, popup, save, tag, titlebar, toast } from './core.js'
import { tasksMini } from './work.js'
import { flush } from './materials.js'
import { strip, currentStage } from './progress.js'

const chapterTitles = ['引言', '研究对象与假设', '理论分析', '研究方法', '实验设计', '结果与讨论', '验证与局限', '结论']
export const title = () => app.state.title
export function select(id) {
  const projects = app.workspace.projects
  app.project = Object.hasOwn(projects, id) ? id : Object.hasOwn(projects, 'main') ? 'main' : Object.keys(projects)[0]
  sessionStorage.setItem('selected-project', app.project)
  app.state = projects[app.project]
  app.lib = {
    ...app.catalog,
    docs: app.catalog.projects?.[app.project] || [],
    guides: Object.fromEntries(chapterTitles.map((name, index) => [index + 1, { title: name, guide: app.state.question || '记录本节需要回答的问题、证据和适用条件。' }])),
  }
}
export const available = () => true

function mesh() {
  const paths = Array.from({ length: 39 }, (_, i) => {
    const points = Array.from({ length: 90 }, (_, j) => {
      const x = j * 6
      const y = i * 3.9 + 41 - 64 * Math.sin(j / 10 + i / 14) * Math.exp(-((j - 44) ** 2) / 950) + 12 * Math.sin(j / 5 - i / 12)
      return `${x},${y.toFixed(1)}`
    })
    return `<polyline points="${points.join(' ')}" stroke-opacity="${0.32 + i / 80}"/>`
  }).join('')
  return `<svg aria-hidden="true" viewBox="0 0 534 240" preserveAspectRatio="none" class="mesh" fill="none" stroke="currentColor" stroke-width=".85">${paths}</svg>`
}
function projectCard([id, project], index) {
  const open = project.tasks.filter((task) => !task.done).length
  return `<article class="project panel" style="--order:${index}"><button class="project-open" data-act="project" data-id="${esc(id)}"><div class="project-art ${index % 2 ? 'indigo' : 'green'}"><span>RESEARCH　/　${String(index + 1).padStart(2, '0')}</span>${mesh()}</div><div class="pbody"><div class="row wrap">${tag(currentStage(id, project), 'mint')}<span class="enter">进入项目 ${icon('ArrowUpRight', 17)}</span></div><h2>${esc(project.title)}</h2><p>${esc(project.question || '在项目中填写研究问题与目标')}</p></div></button>${strip(id, project)}<div class="project-links">${[
    ['tasks', 'ClipboardList', `${open} 待办`],
    ['notes', 'NotebookPen', `${project.notes.length} 笔记`],
    ['writing', 'SquarePen', `${Object.values(project.draft).filter((text) => text.trim()).length} 节草稿`],
  ].map(([page, ico, text]) => btn('project', text, ico, 'textbtn', `${id}/${page}`)).join('')}</div></article>`
}
export function projects() {
  const items = Object.entries(app.workspace.projects)
  const queue = items.flatMap(([id, project]) => project.tasks.filter((task) => !task.done).map((task) => ({ ...task, project: id, name: project.title }))).sort((a, b) => (a.due || 'z').localeCompare(b.due || 'z'))
  return `<section class="overview"><div><small>RESEARCH DESK</small><h1>我的研究项目</h1><p>${items.length} 个项目　·　${queue.length} 项待办　·　${items.reduce((sum, [, project]) => sum + project.notes.length, 0)} 篇笔记</p></div>${btn('newProject', '新建项目', 'Plus', 'btn primary')}</section><div class="portfolio">${items.map(projectCard).join('')}</div><section class="panel queue">${titlebar('近期任务', tag('按截止日期排列'))}${queue.slice(0, 6).map((task) => btn('onTask', `<span>${esc(task.title)}</span><small>${esc(task.name)}</small><small>${esc(task.due || '待安排')}</small>`, 'Circle', 'queue-item', `${task.project}/${task.id}`)).join('') || '<p class="hint">当前没有待办事项。</p>'}</section><div class="row wrap"><small>本机工作区 · 项目记录与导入资料分开管理，可在数据管理页完整备份。</small>${go('manage', '数据管理', 'Database', 'textbtn')}</div>`
}
export function alternate() {
  const project = app.state
  return `<section class="alt-hero"><div class="project-art indigo">${mesh()}</div><div>${tag(currentStage(app.project, project), 'mint')}<h1>${esc(project.title)}</h1><p>${esc(project.question || '用一句话记录这个项目要回答的研究问题。')}</p><div class="links">${btn('newProject', '编辑项目', 'Pencil', 'btn', app.project)}${go('writing', '论文撰写', 'SquarePen', 'btn primary')}</div></div></section><div class="twocol"><section class="panel mini">${tasksMini()}</section><section class="panel">${titlebar('研究笔记', btn('note', '添加笔记', 'Plus', 'textbtn'))}${project.notes.slice(0, 4).map((note) => btn('readNote', esc(note.title), 'NotebookPen', 'match', note.id)).join('') || '<p class="hint">记录研究假设、实验条件与讨论结论。</p>'}${go('library', '资料与文献', 'LibraryBig', 'btn')}</section></div>`
}
async function switchTo(key, to = 'home') {
  if (app.page === 'writing') await flush()
  close()
  select(key)
  const url = new URL(location.href)
  if (url.searchParams.has('project')) {
    url.searchParams.set('project', app.project)
    history.replaceState(null, '', url)
  }
  app.page = ''
  window.dispatchEvent(new Event('desk-library'))
  app.navigate(to)
}
Object.assign(actions, {
  project(id) { return switchTo(...id.split('/')) },
  async onTask(id) {
    const [key, task] = id.split('/')
    await switchTo(key, 'tasks')
    requestAnimationFrame(() => { if (app.project === key && app.state.tasks.some((row) => row.id === task)) actions.task(task) })
  },
  newProject(id) {
    const project = app.workspace.projects[id] || {}
    popup(id ? '编辑项目' : '新建研究项目', `<label>项目名称<input id="newtitle" autofocus maxlength="80" placeholder="研究课题名称" value="${esc(project.title)}"></label><label>研究问题<textarea id="newquestion" rows="4" maxlength="1800" placeholder="用一句话说明研究对象、约束和要回答的问题">${esc(project.question)}</textarea></label>${project.milestones ? '<p class="hint">当前阶段可在项目进度中编辑。</p>' : `<label>当前阶段<input id="newstage" maxlength="30" value="${esc(project.stage || '研究设计')}"></label>`}<div class="tools foot">${btn('close', '取消')}${btn('saveProject', '保存并进入项目', 'Save', 'btn primary', id)}</div>`)
  },
  async saveProject(id) {
    const fields = {
      title: $('#newtitle').value.trim(),
      question: $('#newquestion').value.trim(),
      stage: $('#newstage')?.value.trim() || app.workspace.projects[id]?.stage || '研究设计',
    }
    if (!fields.title) return toast('请输入项目名称')
    const key = id || 'p' + crypto.randomUUID()
    await save((state) => {
      state.projects[key] = { ...(state.projects[key] || { tasks: [], notes: [], draft: {}, references: {}, review: {} }), ...fields }
    }, true)
    await switchTo(key)
  },
})
