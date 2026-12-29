import { $, actions, app, api, btn, close, copy, esc, opt, popup, save, today, toast } from './core.js'
import { activeChapter, flush, readDoc } from './materials.js'
import { stageSummary } from './progress.js'

const conversations = new Map()
let editor
function options() {
  const entries = [['note', '新建笔记'], ['task', '新建任务'], ...Object.entries({ 0: { title: '摘要' }, ...app.lib.guides }).map(([id, chapter]) => [`draft/${id}`, `论文 · ${chapter.title}`])]
  for (const kind of ['notes', 'tasks']) for (const row of app.state[kind]) entries.push([`${kind}/${row.id}`, `${kind === 'notes' ? '笔记 · ' : '任务 · '}${row.title}`])
  return Object.fromEntries(entries)
}
function original(target, state) {
  const [kind, id] = target.split('/')
  if (kind === 'draft') return state.draft[id] || ''
  if (!id) return ''
  const row = state[kind].find((item) => item.id === id)
  if (!row) throw Error('条目已移除，请重新选择')
  return row.body
}
function context(target, range) {
  const source = original(target, app.state)
  const [start, end] = range || [0, source.length]
  const key = `${app.project}:${target}`
  if (!conversations.has(key)) conversations.set(key, [])
  editor = { project: app.project, target, start, end, source, turns: conversations.get(key) }
  const text = source.slice(start, end)
  $('#excerpt').value = text
  $('#excerpt').readOnly = true
  $('#excerptWrap').hidden = !text
  $('#share').disabled = !text || text.length > 18000
  $('#share').checked = $('#useHistory').checked = false
  $('#titleWrap').hidden = target.includes('/')
  $('#proposalTitle').value = $('#proposal').value = $('#sourceDoc').value = $('#extraMaterial').value = ''
  $('#extraMaterial').hidden = true
  $('#proposed').open = false
  $('#statusLine').textContent = text.length > 18000 ? '选文超过 18,000 字，请返回编辑器选取较短段落。' : ''
  $('#excerptLabel').textContent = `${range ? '选中段落' : '完整条目'} · ${text.length} 字符`
  historyView()
}
function historyView() {
  const messages = editor.turns
  $('#thread').innerHTML = messages.map(([question, answer]) => `<p class="ask">${esc(question)}</p><p class="answer">${esc(answer)}</p>`).join('')
  $('#thread').scrollTop = $('#thread').scrollHeight
  $('#useHistory').disabled = !messages.length
  $('#historyText').textContent = messages.map(([question, answer]) => `问：${question}\n答：${answer}`).join('\n').slice(-6000)
  $('#historyBlock').hidden = !messages.length
}
function payload() {
  const question = $('#ask').value.trim()
  if (!question) throw Error('请先填写问题')
  const attachment = $('#extraMaterial').value.trim()
  const text = [$('#share').checked ? $('#excerpt').value : '', attachment && `仅作参考的资料摘录（不改动）\n${attachment}`].filter(Boolean).join('\n\n')
  if (text.length > 18000) throw Error('请缩短附带的选文或资料')
  return { question, target: $('#topic').value.split('/')[0], text, history: $('#useHistory').checked ? $('#historyText').textContent : '' }
}
function reply(question, { answer, replacement, title }) {
  if (![answer, replacement, title].every((value) => typeof value === 'string')) throw Error('建议格式不完整')
  editor.turns.push([question, [...new Set([answer, replacement])].filter(Boolean).join('\n\n')])
  if (editor.turns.length > 12) editor.turns.shift()
  historyView()
  $('#proposal').value = replacement
  $('#proposalTitle').value = title.slice(0, 150)
  $('#proposed').open = !!replacement
  $('#ask').value = ''
  $('#statusLine').textContent = replacement ? '已生成修改建议，请核对后再写入。' : '已回复'
  $(replacement ? '#proposed' : '#thread').scrollIntoView({ block: 'nearest' })
}
const visible = () => editor && $('#modal').open && $('#topic') && app.project === editor.project
function lockRequest(pending) {
  for (const id of ['ask', 'topic', 'engine', 'sourceDoc', 'extraMaterial', 'sendText', 'clearTurns', 'saveText', 'proposal', 'proposalTitle']) {
    const field = $('#' + id)
    if (field) field.disabled = pending
  }
}
async function request() {
  const data = payload()
  const session = editor
  const local = $('#engine').value === 'local'
  if (!local && !confirm(`本次将向云端服务提交以下内容，继续发送？\n\n${[data.question, data.text, data.history].filter(Boolean).join('\n\n')}`)) return
  lockRequest(true)
  $('#statusLine').textContent = local ? '正在本机生成回复…' : '云端服务正在处理…'
  try {
    const result = await api(local ? 'suggest-local' : 'suggest', data)
    if (session === editor && visible()) reply(data.question, result)
  } catch (error) { if (session === editor && visible()) $('#statusLine').textContent = error.message } finally { if (session === editor && visible()) lockRequest(false) }
}
async function applyProposal() {
  const { project, target, source, start, end } = editor
  const replacement = $('#proposal').value.trim()
  if (!replacement || !visible()) throw Error('请先填写修改内容')
  const title = $('#proposalTitle').value.trim() || replacement.split('\n')[0].slice(0, 60)
  const body = source.slice(0, start) + replacement + source.slice(end)
  const [kind, id] = target.split('/')
  await save((state) => {
    if (app.project !== project || source !== original(target, state)) throw Error('原文有改动，请重新选择')
    if (kind === 'draft') state.draft[id] = body
    else if (id) {
      const row = state[kind].find((item) => item.id === id)
      row.body = body
      if (kind === 'notes') row.updated = today()
    } else {
      const row = { id: crypto.randomUUID(), title, body, category: '论文' }
      if (kind === 'task') state.tasks.unshift({ ...row, due: '', done: false })
      else state.notes.unshift({ ...row, updated: today() })
    }
  })
  close(); app.render()
}
actions.discuss = async (id) => {
  const field = $('#draft')
  const range = field && field.selectionEnd > field.selectionStart ? [field.selectionStart, field.selectionEnd] : null
  const target = app.page === 'writing' ? `draft/${activeChapter()}` : 'note'
  await flush()
  const docs = app.lib.docs.filter((doc) => ['md', 'txt'].includes(doc.ext))
  const sources = Object.fromEntries(docs.map((doc) => [doc.id, doc.title]))
  popup(`科研对话 · ${esc(app.state.title)}`, `<p class="discussion-tip" id="privacy">本机离线处理，原文与最近对话按勾选附带。讨论仅在当前页面暂存。</p><label>处理方式<select id="engine"><option value="local">本机离线模型</option>${app.catalog.remote ? '' : '<option value="cloud">Codex · 云端处理</option>'}</select></label><label>修改位置<select id="topic">${opt(options(), target)}</select></label><label>参考资料<select id="sourceDoc">${opt({ '': '不附加资料', ...sources }, '')}</select></label><textarea id="extraMaterial" hidden rows="5" maxlength="6000" aria-label="提交的资料摘录"></textarea><section id="excerptWrap"><div class="row"><small id="excerptLabel"></small><label><input type="checkbox" id="share"> 附上原文</label></div><textarea id="excerpt" rows="4" aria-label="原文"></textarea></section><div id="thread" aria-live="polite"></div><section id="historyBlock"><div class="row"><label><input type="checkbox" id="useHistory"> 附上最近对话</label><button class="textbtn" id="clearTurns">清空对话</button></div><details><summary>查看可附带的对话内容</summary><pre id="historyText"></pre></details></section><label>你的问题<textarea autofocus id="ask" maxlength="4000" rows="3" placeholder="例如：精简选中的讨论段，保留样本量和适用条件。"></textarea></label><div class="links"><button class="btn primary" id="sendText">本机生成</button><button class="btn" id="copyQuestion">复制提问</button></div><p id="statusLine" role="status"></p><details id="proposed"><summary>修改预览 · 可直接粘贴改稿</summary><label id="titleWrap">标题<input id="proposalTitle" maxlength="150"></label><label>修改后<textarea id="proposal" rows="6"></textarea></label><div class="links"><button id="saveText" class="btn primary">确认写入所选位置</button>${btn('close', '取消')}</div></details>`, 'discussion')
  context(target, range)
  $('#sourceDoc').onchange = async (event) => {
    const session = editor
    const key = event.target.value
    const field = $('#extraMaterial')
    field.value = ''
    field.hidden = true
    if (!key) return
    try {
      const raw = await readDoc(key)
      if (session !== editor || event.target.value !== key) return
      field.value = raw.slice(0, 3600)
      field.hidden = false
      $('#statusLine').textContent = `可编辑上方摘录。已载入 ${field.value.length} 字符，共 ${raw.length} 字符。`
    } catch (error) { $('#statusLine').textContent = error.message }
  }
  $('#engine').onchange = () => {
    const local = $('#engine').value === 'local'
    $('#share').checked = $('#useHistory').checked = false
    $('#sourceDoc').value = $('#extraMaterial').value = ''
    $('#extraMaterial').hidden = true
    $('#privacy').textContent = local ? '本机离线处理。只使用提问和你勾选的内容。' : '发送前请核对提问与选文。确认后将发送给云端服务。'
    $('#sendText').textContent = local ? '本机生成' : '核对并发送'
    $('#statusLine').textContent = ''
  }
  if (id === 'plan') {
    $('#ask').value = '请根据项目进展，提出下一步可检验的研究任务。'
    $('#extraMaterial').hidden = false
    $('#extraMaterial').value = stageSummary().slice(0, 3800)
    $('#statusLine').textContent = '已附上当前项目的阶段说明，可直接编辑或清空。'
  }
  $('#topic').onchange = (event) => { $('#ask').value = ''; context(event.target.value) }
  $('#clearTurns').onclick = () => { editor.turns.length = 0; historyView() }
  const run = (fn) => () => Promise.resolve().then(fn).catch((error) => {
    const line = $('#statusLine')
    if (line) line.textContent = error.message
    else toast(error.message)
  })
  $('#saveText').onclick = run(applyProposal)
  $('#sendText').onclick = run(request)
  $('#copyQuestion').onclick = run(() => {
    const { question, text, history } = payload()
    return copy([question, history && `上次讨论\n${history}`, text && `原文\n${text}`].filter(Boolean).join('\n\n'))
  })
}
