import { $, actions, api, btn, esc, tag, toast } from './core.js'

const phases = {
  Off:'已关闭', Starting:'正在连接', NeedsLogin:'等待主机登录', NeedsMachineAuth:'等待管理员批准主机',
  Running:'私网已连接', DNS:'需启用 MagicDNS 和 HTTPS', Owner:'请使用个人设备身份登录', Failed:'连接中断，请重新连接',
}
let refresh
const snapshots = new WeakMap()
function render(cfg) {
  const allowed = cfg.Allowed
  const devices = { ...allowed, ...(cfg.Phase === 'Running' ? cfg.Devices : {}) }
  const rows = Object.entries(devices).map(([id, name]) => {
    const enabled = Object.hasOwn(allowed, id)
    const expired = cfg.Expired?.[id] === true
    const missing = cfg.Phase === 'Running' && !Object.hasOwn(cfg.Devices || {}, id)
    const notice = expired ? '登录已过期，请在这台设备上重新登录 Tailscale。' :
      missing ? '当前私网中未找到此编号，请核对设备是否已重新注册。' : ''
    const action = enabled ? btn('privateRevoke','撤销权限','','textbtn danger',id) :
      expired ? '' : btn('privateAllow','允许访问','Check','btn',id)
    return '<div class="row wrap"><p>' + esc(name) + '<br><small>' + esc(id) + '</small>' +
      (notice ? '<br><strong>' + notice + '</strong>' : '') + '</p>' + action + '</div>'
  }).join('')
  return '<div class="row wrap"><h2>跨设备访问</h2>' +
    tag(phases[cfg.Phase] || '正在连接', cfg.Phase === 'Running' ? 'mint' : '') + '</div>' +
    '<p class="caption">在其他设备安装 Tailscale，使用同一账号登录。核对设备名称、私网地址和编号后逐台授权，最多五台。已授权设备可以查看资料、修改所有项目并调用主机离线模型。主机需要保持运行。</p>' +
    (!cfg.Address ? '<p class="hint">首次绑定请启用 MagicDNS 和 HTTPS。证书域名会出现在公开证书日志中。请勿分享登录链接。</p>' : '') +
    (cfg.Address ? '<code class="path">' + esc(cfg.Address) + '</code>' : '') +
    (cfg.Loaded ? '<p class="hint">本次连接中，已有获准设备成功请求科研台资料目录。</p>' : '') +
    '<div class="links">' +
    (cfg.Login ? '<a class="btn primary" target="_blank" rel="noreferrer" href="'+esc(cfg.Login)+'">登录 Tailscale 绑定主机</a>' : '') +
    (cfg.Phase === 'DNS' ? '<a class="btn primary" target="_blank" rel="noreferrer" href="https://login.tailscale.com/admin/dns">配置私网 DNS 与 HTTPS</a>' : '') +
    (cfg.Installed && (!cfg.Enabled || cfg.Phase === 'Failed') ? btn('privateEnable','开启私网连接','Plus','btn primary') : '') +
    (cfg.Enabled ? btn('privateDisable','关闭连接') : '') +
    '<a class="textbtn" target="_blank" rel="noreferrer" href="https://tailscale.com/download">设备客户端下载</a>' +
    '</div>' + (cfg.Installed ? '' : '<p class="hint">此主机尚未安装私网组件。安装方法见项目说明。</p>') +
    '<p class="hint">已授权 ' + Object.keys(allowed).length + ' / 5　·　关闭连接后保留设备名单</p>' + rows
}

export async function privatePanel(body = {}) {
  clearTimeout(refresh)
  const panel = $('#privateAccess')
  if (!panel) return
  try {
    const cfg = await api('private', body)
    if (!panel.isConnected) return
    const html = render(cfg)
    if (snapshots.get(panel) !== html) {
      panel.innerHTML = html
      snapshots.set(panel, html)
    }
    // Another host tab can restart the component while this page is open.
    if (cfg.Installed) refresh = setTimeout(() => privatePanel(), cfg.Enabled ? 4500 : 15000)
  } catch (error) {
    if (body.action) toast(error.message)
    else {
      snapshots.delete(panel)
      panel.textContent = error.message
    }
    if (panel.isConnected) refresh = setTimeout(() => privatePanel(), 10000)
  }
}

actions.privateEnable = () => privatePanel({action:'enable'})
actions.privateDisable = () => privatePanel({action:'disable'})
actions.privateRevoke = device => privatePanel({action:'revoke',device})
actions.privateAllow = (device, el) => {
  const name = el.parentElement.querySelector('p').innerText
  if (confirm('允许以下设备查看和修改全部研究项目？\n\n'+name)) return privatePanel({action:'allow',device})
}
