import { useState } from 'react'
import { messageLimit } from '../lib/api.js'
import { fieldLabel, toolLabel, toolMessageLabel, toolPrompt } from '../lib/tools.js'
import Icon from './Icon.jsx'
import Modal from './Modal.jsx'

function ToolField({ name, schema, required }) {
  const id = `tool-${name}`
  const select = schema.enum || schema.type === 'boolean'
  const options = schema.enum ?? ['true', 'false']
  const defaultValue = schema.default === undefined ? '' : String(schema.default)
  const number = ['integer', 'number'].includes(schema.type)
  const multiline = ['body', 'content', 'description'].includes(name)
  return (
    <div className="tool-field">
      <label htmlFor={id}>{fieldLabel(name)} {required && <span aria-hidden="true">*</span>}</label>
      {select ? (
        <div className="select-field">
          <select id={id} name={name} required={required} defaultValue={defaultValue}>
            {defaultValue === '' && <option value="">Select an option</option>}
            {options.map((option) => (
              <option key={option} value={String(option)}>
                {schema.type === 'boolean' ? (option === 'true' ? 'Yes' : 'No') : fieldLabel(String(option))}
              </option>
            ))}
          </select>
          <Icon name="down" size={14} />
        </div>
      ) : multiline ? (
        <textarea id={id} name={name} required={required} defaultValue={defaultValue}
          rows={name === 'content' ? 5 : 3} maxLength={messageLimit} />
      ) : (
        <input
          id={id}
          name={name}
          required={required}
          type={number ? 'number' : schema.format === 'uri' ? 'url' : 'text'}
          step={schema.type === 'integer' ? 1 : number ? 'any' : undefined}
          min={schema.minimum ?? (schema.type === 'integer' && schema.exclusiveMinimum !== undefined
            ? schema.exclusiveMinimum + 1 : undefined)}
          max={schema.maximum}
          minLength={schema.minLength}
          maxLength={schema.maxLength}
          defaultValue={defaultValue}
        />
      )}
      {schema.description && <small>{schema.description}</small>}
    </div>
  )
}

function ToolForm({ tool, disabled, onUse }) {
  const [error, setError] = useState('')
  const fields = Object.entries(tool.inputSchema?.properties ?? {})
  const required = new Set(tool.inputSchema?.required ?? [])

  function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const args = {}
    for (const [name, schema] of fields) {
      const raw = form.get(name)
      const value = ['body', 'content'].includes(name) ? raw : raw?.trim()
      if (!value) {
        if (required.has(name)) {
          setError(`Enter a value for ${fieldLabel(name).toLowerCase()}.`)
          return
        }
        continue
      }
      if (schema.type === 'boolean') args[name] = value === 'true'
      else if (['integer', 'number'].includes(schema.type)) args[name] = Number(value)
      else args[name] = value
    }
    const prompt = toolPrompt(tool, args)
    if (prompt.length > messageLimit) {
      setError('These arguments exceed the chat message limit. Shorten the content and try again.')
      return
    }
    onUse(prompt, toolMessageLabel(tool, args))
  }

  return (
    <form className="tool-form" onSubmit={submit} onChange={() => error && setError('')}>
      <div className="tool-form-intro">
        <h3>{toolLabel(tool.name)}</h3>
        <p>{tool.description}</p>
        {tool.requiresConfirmation && <p className="tool-review-hint"><Icon name="lock" size={15} /> Requires confirmation in chat</p>}
      </div>
      {fields.map(([name, schema]) => (
        <ToolField key={name} name={name} schema={schema} required={required.has(name)} />
      ))}
      {error && <p className="field-error" role="alert">{error}</p>}
      <button type="submit" className="button button--primary" disabled={disabled}>Send to chat</button>
    </form>
  )
}

export default function ToolDrawer({ backend, initialTool, disabled, onClose, onUse }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(initialTool)
  const search = query.trim().toLowerCase()
  const tools = backend.tools.filter((tool) => (
    `${tool.name} ${toolLabel(tool.name)} ${tool.description}`.toLowerCase().includes(search)
  ))
  const tool = backend.tools.find(({ name }) => name === selected)

  return (
    <Modal className="drawer drawer--tools" label="MCP tools" onClose={onClose}>
      <div className="drawer-layout">
        <div className="drawer-header">
          <div className="drawer-heading">
            {tool ? (
              <button className="button drawer-back" type="button" aria-label="Back to all tools"
                onClick={() => setSelected(null)}>
                <Icon name="tools" size={16} /> All tools
              </button>
            ) : <h2>MCP tools</h2>}
          </div>
          <button className="icon-button" type="button" aria-label="Close tools" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>
        {tool ? (
          <div className="drawer-body">
            <ToolForm key={tool.name} tool={tool} onUse={onUse} disabled={disabled} />
          </div>
        ) : (
          <div className="drawer-body">
            <label className="tool-search">
              <Icon name="search" size={18} />
              <input type="search" value={query} placeholder="Search tools" aria-label="Search tools"
                onChange={(event) => setQuery(event.target.value)} autoFocus />
            </label>
            {backend.toolsError && (
              <div className="drawer-feedback" role="alert">
                <p>{backend.toolsError}</p>
                <button className="button button--secondary" type="button" disabled={backend.checking}
                  onClick={backend.refresh}>Retry</button>
              </div>
            )}
            {!backend.toolsError && !tools.length && (
              <p className="drawer-feedback">{backend.checking ? 'Loading tools…' : search ? 'No matching tools.' : 'No tools available.'}</p>
            )}
            <ul className="tool-list">
              {tools.map((item) => (
                <li key={item.name}>
                  <button type="button" className="tool-list-item" onClick={() => setSelected(item.name)}>
                    <span>
                      <span className="tool-list-title">{toolLabel(item.name)}</span>
                      <span className="tool-list-description">{item.description}</span>
                    </span>
                    {item.requiresConfirmation && <span className="tool-list-lock" title="Requires confirmation"><Icon name="lock" size={15} /></span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}
