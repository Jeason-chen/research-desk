# Research Desk

一个本机优先、按项目隔离的通用科研工作区。用于管理研究问题、阶段进度、任务、笔记、项目资料、参考文献和论文草稿。界面为中文，数据默认只保存在当前电脑的用户目录。

## 功能

- 多项目管理与可编辑研究流程
- 任务、笔记、参考文献核验状态和审阅核对表
- 按计划、参考文献、论文、实验、汇报和其他分类导入本机文件
- 项目级资料隔离、SHA-256 登记、阅读与下载
- Markdown 论文编辑、自动保存、导出前检查和 Word/LaTeX 审阅包
- 完整 ZIP 备份、恢复前差异预览与逐文件散列校验
- 可选本机离线对话，以及需要明确确认的云端文本建议
- 可选 Tailscale 私网访问，默认不授权任何其他设备

仓库不包含研究资料、个人笔记、论文正文、实验数据、模型权重或设备授权记录。应用首次启动时建立一个空白项目，不会导入其他工作区的数据。

## 启动

需要 Python 3.11 或更高版本。

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -e .
python -m research_desk --open
```

macOS 或 Linux 可使用对应的虚拟环境激活命令。默认地址为 `http://127.0.0.1:8765/`。

```bash
python -m pip install -e .
python -m research_desk --open
```

也可用 `research-desk --open` 启动。`--port` 或 `RESEARCH_DESK_PORT` 可修改本机端口。

## 数据位置与隔离

Windows 默认写入 `%LOCALAPPDATA%\ResearchDesk\workspace`，其他系统默认写入 `~/.local/share/ResearchDesk/workspace`。设置 `RESEARCH_DESK_HOME` 可指定独立数据目录。

导入文件通过浏览器文件选择器上传到当前项目。服务端不接收源文件路径，不扫描文档目录，也不访问任意本机路径。文件原件复制到用户数据目录，项目之间不能使用对方的资料编号下载文件。

备份 ZIP 包含项目记录和已导入资料。恢复会替换整个工作区，必须先通过结构、版本、SHA-256 和差异预览检查。程序目录不应作为数据目录。

## 对话与隐私

复制提问始终可用。离线生成需要自行提供兼容 ChatML 的 GGUF 模型与 `llama-completion`，默认不下载模型。配置方法见 [数据与隐私说明](docs/DATA_AND_PRIVACY.md)。

云端处理是可选项。只有主动选择云端方式并再次确认后，当前问题、勾选的原文和勾选的历史对话才会提交给相应服务。科研台不会在后台上传工作区。

## 私网访问

可选网关使用 Tailscale，在同一账号的个人设备之间提供 HTTPS 访问。默认无设备获得授权，最多允许五台设备，每次请求都重新核验设备身份。主机授权、备份恢复、云端请求和退出服务不会暴露给远端设备。

构建与配置见 [私网访问说明](docs/PRIVATE_ACCESS.md)。请勿将本机 HTTP 服务直接映射到公网。

## 测试

```bash
python -m unittest discover -s tests -v
cd gateway
go test ./...
```

Python 测试使用临时目录。Node.js 可用时还会检查全部前端模块语法。持续集成覆盖 Windows、Ubuntu 和 Python 3.11/3.12，并单独运行 Go 网关测试。

## 许可

主项目采用 [MIT License](LICENSE)。图标与第三方组件声明见 [NOTICE](NOTICE)。
