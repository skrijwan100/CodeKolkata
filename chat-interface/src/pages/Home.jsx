import { useLayoutEffect, useRef, useState } from 'react'
import { ChatError, ChatMessage, Confirmation } from '../components/ChatContent.jsx'
import Icon from '../components/Icon.jsx'
import Modal from '../components/Modal.jsx'
import ToolDrawer from '../components/ToolDrawer.jsx'
import { useBackend } from '../hooks/useBackend.js'
import { useChat } from '../hooks/useChat.js'
import { messageLimit } from '../lib/api.js'
import { toolMessageLabel, toolPrompt } from '../lib/tools.js'

const starters = [
  { name: 'list_repos', icon: 'repo', title: 'List my repositories', description: 'See repositories you can access.', args: { type: 'all' } },
  { name: 'get_repo', icon: 'search', title: 'Inspect a repository', description: 'Find details about a specific project.' },
  { name: 'list_prs', icon: 'branch', title: 'Browse pull requests', description: 'See what’s open in a repository.' },
  { name: 'get_readme', icon: 'file', title: 'Read a README', description: 'Open a project’s documentation.' },
]

function Sidebar({ threads, activeId, toolCount, onSelect, onNew, onTools, onClose, user, onLogout, next, more, busy }) {
  return (
    <div className="sidebar">
      <div className="sidebar-header">
        <div className="brand">
          <span className="brand-mark"><Icon name="nova" size={21} /></span>
          <div><strong>Nova</strong><span>GitHub workspace</span></div>
        </div>
        {onClose && (
          <button className="icon-button" type="button" aria-label="Close conversations" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        )}
      </div>
      <div className="sidebar-actions">
        <button className="new-chat" type="button" onClick={onNew} disabled={busy}>
          <Icon name="plus" size={20} /> New chat
        </button>
        <button className="tools-nav" type="button" onClick={onTools} aria-haspopup="dialog">
          <Icon name="tools" size={17} /> <span>MCP tools</span>
          {toolCount > 0 && <span className="tool-count">{toolCount}</span>}
        </button>
      </div>
      <nav className="conversations" aria-label="Conversations">
        <h2>Conversations</h2>
        {threads.length === 0 ? <p>Start a chat to see it here.</p> : (
          <ul>
            {threads.map(({ id, title }) => (
              <li key={id}>
                <button className="conversation-link" type="button"
                  aria-current={id === activeId ? 'true' : undefined}
                  title={title} disabled={busy} onClick={() => onSelect(id)}>
                  <Icon name="chat" size={17} /><span>{title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {next && <button className="tools-nav" disabled={busy} onClick={more}>Older conversations</button>}
      </nav>
      <div className="sidebar-account"><span>@{user.login}</span><button className="button button--secondary" onClick={onLogout}>Sign out</button></div>
    </div>
  )
}

function ConnectionStatus({ backend }) {
  let label = 'Checking connection'
  let state = 'waiting'
  if (!backend.checking) {
    if (backend.health?.status === 'ok' && !backend.toolsError) {
      label = 'MCP connected'
      state = 'connected'
    } else {
      label = backend.health ? 'MCP unavailable' : 'Backend offline'
      state = 'offline'
    }
  }
  return (
    <button type="button" className={`connection connection--${state}`}
      aria-label={`${label}. Recheck connection`} disabled={backend.checking}
      title="Recheck connection" onClick={backend.refresh}>
      <span aria-hidden="true" className="connection-dot" /> {label}
    </button>
  )
}

function Welcome({ tools, onStarter, disabled }) {
  const available = starters.filter(({ name }) => tools.some((tool) => tool.name === name))
  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <div className="welcome-symbol"><Icon name="nova" size={34} /></div>
      <h1 id="welcome-title">What are we working on?</h1>
      <p>Ask about your GitHub repositories, branches, and pull requests.</p>
      {available.length > 0 && (
        <div className="starter-grid" aria-label="GitHub shortcuts">
          {available.map((starter) => (
            <button key={starter.name} type="button" className="starter" disabled={disabled} onClick={() => onStarter(starter)}>
              <span className="starter-icon"><Icon name={starter.icon} size={19} /></span>
              <span className="starter-text"><strong>{starter.title}</strong><span>{starter.description}</span></span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export default function Home({ user, onLogout, authError }) {
  const backend = useBackend()
  const chat = useChat()
  const [draft, setDraft] = useState('')
  const [panel, setPanel] = useState(null)
  const composer = useRef(null)
  const viewport = useRef(null)
  const stickToBottom = useRef(true)
  const { thread, activity } = chat
  const activeRequest = activity?.threadId === thread?.id ? activity : null
  const actionPending = Boolean(thread?.proposal)
  const busy = Boolean(activity)
  const canSend = !busy && !actionPending && !thread?.error?.retryMessageId
  const hasMessages = Boolean(thread?.messages.length)

  useLayoutEffect(() => {
    const element = composer.current
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 144)}px`
  }, [draft])

  useLayoutEffect(() => {
    if (stickToBottom.current && viewport.current) {
      viewport.current.scrollTop = viewport.current.scrollHeight
    }
  }, [chat.activeId, thread?.messages, thread?.error, thread?.proposal, activeRequest])

  function selectChat(id) {
    stickToBottom.current = true
    chat.selectChat(id)
    setDraft('')
    setPanel(null)
  }

  function sendMessage(text, label) {
    stickToBottom.current = true
    if (chat.send(text, label)) {
      setDraft('')
      setPanel(null)
      return true
    }
    return false
  }

  function openTools(name = null) {
    setPanel({ type: 'tools', name })
  }

  function useStarter(starter) {
    const tool = backend.tools.find(({ name }) => name === starter.name)
    if (!tool) return
    if (starter.args) sendMessage(toolPrompt(tool, starter.args), toolMessageLabel(tool, starter.args))
    else openTools(tool.name)
  }

  function handleSubmit(event) {
    event.preventDefault()
    if (canSend && sendMessage(draft)) composer.current.focus()
  }

  const sidebarProps = {
    user, onLogout, next: chat.next, more: chat.more, busy,
    threads: chat.threads,
    activeId: chat.activeId,
    toolCount: backend.tools.length,
    onSelect: selectChat,
    onNew: () => selectChat(null),
    onTools: () => openTools(),
  }

  return (
    <div className="workspace">
      <aside className="desktop-sidebar"><Sidebar {...sidebarProps} /></aside>
      <main className="chat">
        <header className="chat-header">
          <div className="chat-header-title">
            <button className="icon-button mobile-menu" type="button" aria-label="Open conversations"
              aria-haspopup="dialog" onClick={() => setPanel({ type: 'sidebar' })}>
              <Icon name="menu" size={22} />
            </button>
            <span>GitHub chat</span>
          </div>
          <div className="chat-header-actions">
            <button className="icon-button mobile-tools" type="button" aria-label="Open MCP tools"
              aria-haspopup="dialog" onClick={() => openTools()}>
              <Icon name="tools" size={18} />
            </button>
            <ConnectionStatus backend={backend} />
          </div>
        </header>

        <div ref={viewport} className="chat-scroll" onScroll={(event) => {
          const { scrollHeight, clientHeight, scrollTop } = event.currentTarget
          stickToBottom.current = scrollHeight - clientHeight - scrollTop < 100
        }}>
          {(authError || chat.error) && <p className="workspace-feedback" role="alert">{authError || chat.error}</p>}
          {activity?.kind === 'loading' && <p className="workspace-feedback" role="status">Loading conversations…</p>}
          {hasMessages ? (
            <div className="chat-width transcript">
              <div role="log" aria-label="Chat messages" aria-live="polite">
                {thread.messages.map((message) => <ChatMessage key={message.id} message={message} />)}
              </div>
              {activeRequest?.kind === 'chat' && (
                <div className="message-row" role="status">
                  <div className="assistant-icon"><Icon name="nova" size={16} /></div>
                  <div className="working"><span className="spinner" aria-hidden="true" /> Working on your request…</div>
                </div>
              )}
              {thread.proposal && (
                <Confirmation proposal={thread.proposal} busy={busy}
                  confirming={activeRequest?.kind === 'confirm'} onCancel={chat.cancel}
                  onConfirm={() => { stickToBottom.current = true; chat.confirm() }} />
              )}
              {thread.error && (
                <ChatError error={thread.error} busy={busy}
                  onRetry={() => { stickToBottom.current = true; chat.retry() }} />
              )}
            </div>
          ) : (
            <Welcome tools={backend.tools} onStarter={useStarter} disabled={!canSend} />
          )}
        </div>

        <div className="composer-area">
          <form className="chat-width composer" onSubmit={handleSubmit}>
            <label htmlFor="chat-message" className="visually-hidden">Message Nova</label>
            <div className="composer-box">
              <textarea id="chat-message" ref={composer} rows={1} value={draft}
                maxLength={messageLimit} onChange={(event) => setDraft(event.target.value)}
                placeholder={actionPending ? 'Review the GitHub change above to continue' : 'Ask Nova about GitHub…'}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    handleSubmit(event)
                  }
                }} />
              <button className="send-button" type="submit" aria-label="Send message"
                disabled={!canSend || !draft.trim()}>
                <Icon name="send" size={20} />
              </button>
            </div>
            <div className="composer-meta">
              <span><kbd>Enter</kbd> to send <span aria-hidden="true">·</span> <kbd>Shift + Enter</kbd> for a new line</span>
              {draft.length > 7500 && <span>{draft.length.toLocaleString()} / {messageLimit.toLocaleString()}</span>}
            </div>
          </form>
        </div>
      </main>
      {panel?.type === 'sidebar' && (
        <Modal className="drawer drawer--sidebar" label="Conversations" onClose={() => setPanel(null)}>
          <Sidebar {...sidebarProps} onClose={() => setPanel(null)} />
        </Modal>
      )}
      {panel?.type === 'tools' && (
        <ToolDrawer backend={backend} initialTool={panel.name} disabled={!canSend}
          onUse={sendMessage} onClose={() => setPanel(null)} />
      )}
    </div>
  )
}
