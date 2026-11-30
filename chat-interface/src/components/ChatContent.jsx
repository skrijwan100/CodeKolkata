import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fieldLabel, toolLabel } from '../lib/tools.js'
import Icon from './Icon.jsx'

const markdownComponents = {
  a: ({ href, children }) => {
    if (!href || !/^https?:\/\//i.test(href)) return <>{children}</>
    return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
  },
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
}

export function ChatMessage({ message }) {
  if (message.role === 'user') {
    return <div className="message-row message-row--user"><div className="user-message">{message.label || message.text}</div></div>
  }

  return (
    <div className="message-row">
      <div className="assistant-icon"><Icon name="nova" size={16} /></div>
      <div className="assistant-message">
        <span className="assistant-name">Nova</span>
        <div className="message-markdown">
          <Markdown skipHtml remarkPlugins={[remarkGfm]} components={markdownComponents}>{message.text}</Markdown>
        </div>
        {message.toolCalls?.length > 0 && (
          <div className="tool-results">
            {message.toolCalls.map(({ name, ok }, index) => (
              <span key={`${name}-${index}`} className={`tool-result ${ok ? '' : 'tool-result--failed'}`}>
                <Icon name={ok ? 'check' : 'alert'} size={13} />
                {toolLabel(name)}{ok ? '' : ' failed'}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function Confirmation({ proposal, busy, confirming, onConfirm, onCancel }) {
  const expires = new Date(proposal.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const args = proposal.arguments ?? {}
  return (
    <section className="confirmation" aria-label="Review GitHub change">
      <div className="confirmation-title">
        <span className="confirmation-symbol"><Icon name="lock" size={18} /></span>
        <div>
          <h2>Review GitHub change</h2>
          <p>{toolLabel(proposal.tool)}</p>
        </div>
      </div>
      <dl className="confirmation-args">
        {Object.entries(args).map(([key, value]) => (
          <div key={key}>
            <dt>{fieldLabel(key)}</dt>
            <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
          </div>
        ))}
        {proposal.tool === 'create_pr' && !args.base && (
          <div><dt>Target branch</dt><dd>Repository default</dd></div>
        )}
      </dl>
      <div className="confirmation-footer">
        <span>Expires at {expires}</span>
        <div>
          <button className="button button--secondary" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
          <button className="button button--primary" type="button" disabled={busy} onClick={onConfirm}>
            {confirming ? 'Applying…' : 'Confirm change'}
          </button>
        </div>
      </div>
    </section>
  )
}

export function ChatError({ error, busy, onRetry }) {
  return (
    <div className="chat-error">
      <div role="alert">
        <Icon name="alert" size={18} />
        <p>{error.message}</p>
      </div>
      {error.retryMessageId && (
        <button className="button button--secondary" type="button" disabled={busy} onClick={onRetry}>
          <Icon name="retry" size={15} /> Retry
        </button>
      )}
    </div>
  )
}
