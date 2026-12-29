import { $, actions, app, btn, close, esc, go, icon, opt, popup, save, tag, toast } from './core.js'

const labels = { done: '已完成', active: '进行中', waiting: '待条件就绪', planned: '待开始' }
function stages(id, project) {
  if (project.milestones) return project.milestones
  return [
    { name: project.stage || '研究设计', status: 'active', note: '明确研究问题、评价指标与证据需求。' },
    { name: '方法研究', status: 'planned', note: '' },
    { name: '实验验证', status: 'planned', note: '' },
    { name: '论文撰写', status: 'planned', note: '' },
    { name: '投稿', status: 'planned', note: '' },
  ]
}
export function validStages(rows) {
  return Array.isArray(rows) && rows.length > 0 && rows.length <= 12 && rows.every((row) => row && typeof row.name === 'string' && row.name.trim() && row.name.length <= 36 && Object.hasOwn(labels, row.status) && typeof row.note === 'string' && row.note.length <= 1200)
}
const current = (rows) => rows.find((row) => row.status === 'active') || rows.find((row) => row.status !== 'done')
export const currentStage = (id, project) => current(stages(id, project))?.name || '已完成'
export const stageSummary = () => stages(app.project, app.state).map((row) => `${row.name}　${labels[row.status]}　${row.note}`).join('\n')
export function strip(id, project) {
  const rows = stages(id, project)
  const line = rows.map((row) => `<i class="${row.status}" title="${esc(`${row.name} · ${labels[row.status]}`)}"></i>`).join('')
  return btn('project', `<span class="milestone-strip">${line}</span><span>项目进度　${rows.filter((row) => row.status === 'done').length} / ${rows.length}</span>${icon('ChevronRight', 15)}`, '', 'stage-link', `${id}/progress`)
}
export function progress() {
  const project = app.state
  const rows = stages(app.project, project)
  const done = rows.filter((row) => row.status === 'done').length
  const percent = 100 * done / rows.length
  const nodes = rows.map((row, index) => btn('milestone', `<span class="node">${icon({ done: 'Check', active: 'PenLine', waiting: 'Clock3', planned: 'Circle' }[row.status])}</span><span class="node-info"><strong>${esc(row.name)}</strong><small>${labels[row.status]}</small><span>${esc(row.note)}</span></span>${icon('Pencil', 16)}`, '', `stage-node ${row.status}`, String(index))).join('')
  const tasks = project.tasks.filter((task) => !task.done).sort((a, b) => (a.due || 'z').localeCompare(b.due || 'z'))
  const started = Object.values(project.draft).filter((text) => text.trim()).length
  const recentDocs = app.lib.docs.slice(0, 3).map((doc) => btn('doc', esc(doc.title), 'FileText', 'match', doc.id)).join('')
  return `<section class="progress-top"><div class="progress-ring" style="--done:${percent}%"><b>${done}<small> / ${rows.length}</small></b></div><div><small>已完成阶段</small><h2>${esc(current(rows)?.name || '全部阶段已完成')}</h2><span>${tasks.length} 项待办　·　${started} 节草稿　·　${project.notes.length} 篇笔记</span></div>${btn('discuss', '讨论下一步', 'Discussion', 'btn white', 'plan')}</section><div class="flow-layout"><section class="panel"><div class="row"><h2>研究流程</h2>${rows.length < 12 ? btn('milestone', '新增阶段', 'Plus', 'textbtn') : ''}</div><div class="flow-nodes">${nodes}</div></section><div class="flow-side"><section class="panel"><div class="row"><h2>项目资料</h2>${go('library', '查看全部', 'LibraryBig', 'textbtn')}</div>${recentDocs || '<p class="hint">导入研究计划、参考文献和实验资料。</p>'}</section><section class="panel"><div class="row"><h2>近期任务</h2>${btn('task', '添加任务', 'Plus', 'textbtn')}</div>${tasks.slice(0, 5).map((task) => btn('task', `<div>${esc(task.title)}<small>${esc(task.due || task.category)}</small></div>`, 'Circle', 'match', task.id)).join('') || '<p class="hint">暂无待办事项</p>'}${go('tasks', '管理任务', 'ClipboardList', 'textbtn')}</section><section class="panel"><h2>论文草稿</h2><div class="chapter-strip">${['0', ...Object.keys(app.lib.guides)].map((key) => btn('chapter', key === '0' ? '摘' : key, '', project.draft[key]?.trim() ? 'written' : '', key, app.lib.guides[key]?.title || '摘要')).join('')}</div><small>深色章节已有正文，点击进入编辑。</small></section></div></div>`
}
actions.milestone = (id) => {
  const rows = stages(app.project, app.state)
  const index = id === '' ? rows.length : Number(id)
  const row = rows[index] || { status: 'planned' }
  popup('编辑研究阶段', `<label>阶段名称<input maxlength="36" autofocus id="stageName" value="${esc(row.name)}"></label><div class="line"><label>状态<select id="stageStatus">${opt(labels, row.status)}</select></label><label>位置<select id="stageOrder">${opt(Object.fromEntries(Array.from({ length: Math.max(rows.length, index + 1) }, (_, i) => [i, i + 1])), index)}</select></label></div><label>阶段说明<textarea id="stageNote" rows="4" maxlength="1200">${esc(row.note)}</textarea></label><div class="row foot">${rows[index] && rows.length > 1 ? btn('deleteStage', '移除此阶段', '', 'textbtn danger', id) : '<span></span>'}${btn('saveStage', '保存阶段', 'Save', 'btn primary', String(index))}</div>`)
}
async function updateStages(id, remove) {
  const rows = [...stages(app.project, app.state)]
  rows.splice(Number(id), 1)
  if (!remove) rows.splice(Number($('#stageOrder').value), 0, { name: $('#stageName').value.trim(), status: $('#stageStatus').value, note: $('#stageNote').value })
  if (!validStages(rows)) return toast('请填写有效的阶段名称')
  await save((state) => { state.milestones = rows })
  close()
  app.render()
}
actions.saveStage = (id) => updateStages(id, false)
actions.deleteStage = (id) => { if (confirm('确认从本项目移除这个阶段及说明？')) return updateStages(id, true) }
