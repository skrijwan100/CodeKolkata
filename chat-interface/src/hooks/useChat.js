import { useEffect, useRef, useState } from 'react'
import { confirmChatAction, messageLimit, sendChat } from '../lib/api.js'

const storageKey = 'nova.github-chat.v1'
const emptyWorkspace = { activeId: null, threads: [] }

function loadWorkspace() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey))
    if (Array.isArray(saved?.threads)) return saved
  } catch {
    // Chat still works when browser storage is unavailable.
  }
  return emptyWorkspace
}

function makeMessage(role, text, toolCalls = []) {
  return { id: crypto.randomUUID(), role, text, toolCalls }
}

export function useChat() {
  const [workspace, setWorkspace] = useState(loadWorkspace)
  const [activity, setActivity] = useState(null)
  const inFlight = useRef(null)
  const thread = workspace.threads.find(({ id }) => id === workspace.activeId)

  useEffect(() => {
    try {
      const threads = workspace.threads.map(({ id, messages }) => ({ id, messages }))
      sessionStorage.setItem(storageKey, JSON.stringify({ activeId: workspace.activeId, threads }))
    } catch {
      // Conversations remain available in memory if storage is full or disabled.
    }
  }, [workspace])

  useEffect(() => () => inFlight.current?.abort(), [])

  function updateThread(threadId, update) {
    setWorkspace((current) => ({
      ...current,
      threads: current.threads.map((item) => item.id === threadId ? update(item) : item),
    }))
  }

  function selectChat(activeId) {
    setWorkspace((current) => ({ ...current, activeId }))
  }

  async function runRequest(threadId, kind, execute, retryMessageId) {
    const controller = new AbortController()
    inFlight.current = controller
    setActivity({ threadId, kind })
    updateThread(threadId, (item) => ({ ...item, error: null }))

    try {
      const result = await execute(controller.signal)
      if (controller.signal.aborted) return
      if (result.status === 'confirmation_required' && result.confirmation?.id) {
        updateThread(threadId, (item) => ({ ...item, proposal: result.confirmation }))
      } else if (result.status === 'completed' && typeof result.reply === 'string') {
        const reply = makeMessage('assistant', result.reply, result.toolCalls)
        updateThread(threadId, (item) => ({
          ...item,
          proposal: null,
          messages: [...item.messages, reply],
        }))
      } else {
        throw new Error('The backend returned an unexpected chat response.')
      }
    } catch (error) {
      if (controller.signal.aborted) return
      let message = error.message
      if (kind === 'confirm' && ['NETWORK_ERROR', 'REQUEST_TIMEOUT', 'INVALID_RESPONSE', 'HTTP_ERROR', undefined].includes(error.code)) {
        message = 'Could not verify whether GitHub applied the change. Check GitHub before trying again.'
      }
      updateThread(threadId, (item) => ({
        ...item,
        proposal: kind === 'confirm' ? null : item.proposal,
        error: { message, retryMessageId },
      }))
    } finally {
      inFlight.current = null
      if (!controller.signal.aborted) setActivity(null)
    }
  }

  function send(text, label) {
    const value = text.trim()
    if (!value || value.length > messageLimit || inFlight.current || thread?.proposal) return false

    const threadId = thread?.id ?? crypto.randomUUID()
    const history = thread?.messages ?? []
    const message = makeMessage('user', value)
    if (label) message.label = label
    const nextThread = { id: threadId, messages: [...history, message] }
    setWorkspace((current) => ({
      activeId: threadId,
      threads: [nextThread, ...current.threads.filter(({ id }) => id !== threadId)],
    }))
    void runRequest(threadId, 'chat', (signal) => sendChat(value, history, signal), message.id)
    return true
  }

  function retry() {
    if (inFlight.current || !thread?.error?.retryMessageId) return
    const index = thread.messages.findIndex(({ id }) => id === thread.error.retryMessageId)
    if (index === -1) return
    const message = thread.messages[index]
    const history = thread.messages.slice(0, index)
    void runRequest(thread.id, 'chat', (signal) => sendChat(message.text, history, signal), message.id)
  }

  function confirm() {
    if (inFlight.current || !thread?.proposal) return
    const { id } = thread.proposal
    void runRequest(thread.id, 'confirm', (signal) => confirmChatAction(id, signal))
  }

  function cancel() {
    if (inFlight.current || !thread?.proposal) return
    updateThread(thread.id, (item) => ({ ...item, proposal: null }))
  }

  return { ...workspace, thread, activity, selectChat, send, retry, confirm, cancel }
}
