import { useEffect, useRef, useState } from 'react'
import { chatAction, getConversation, listConversations, messageLimit, sendChat } from '../lib/api.js'

export function useChat() {
  const [threads, setThreads] = useState([])
  const [thread, setThread] = useState(null)
  const [next, setNext] = useState(null)
  const [activity, setActivity] = useState({ kind: 'loading' })
  const [error, setError] = useState('')
  const pending = useRef(null)
  const retryTurn = useRef(null)

  function display(saved) {
    setThread(saved)
    setThreads(current => [{ id: saved.id, title: saved.title }, ...current.filter(row => row.id !== saved.id)])
  }

  useEffect(() => {
    const ctrl = new AbortController()
    pending.current = ctrl
    async function load() {
      try {
        const page = await listConversations(null, ctrl.signal)
        if (ctrl.signal.aborted) return
        setThreads(page.threads)
        setNext(page.next)
        if (page.threads.length) {
          const data = await getConversation(page.threads[0].id, ctrl.signal)
          if (!ctrl.signal.aborted) setThread(data.thread)
        }
      } catch (failure) {
        if (!ctrl.signal.aborted) setError(failure.message)
      } finally {
        if (!ctrl.signal.aborted) { pending.current = null; setActivity(null) }
      }
    }
    void load()
    return () => { ctrl.abort(); pending.current?.abort() }
  }, [])

  async function request(kind, threadId, perform, onError) {
    if (pending.current) return
    const ctrl = new AbortController()
    pending.current = ctrl
    setActivity({ kind, threadId })
    setError('')
    try {
      await perform(ctrl.signal)
    } catch (failure) {
      if (!ctrl.signal.aborted) {
        setError(failure.message)
        await onError?.(failure, ctrl.signal)
      }
    } finally {
      if (!ctrl.signal.aborted) { pending.current = null; setActivity(null) }
    }
  }

  function selectChat(id) {
    if (pending.current) return
    setError('')
    const failed = retryTurn.current
    if (failed && !failed.previous) {
      if (id === failed.turn.threadId) return
      setThreads(current => current.filter(item => item.id !== failed.turn.threadId))
    }
    retryTurn.current = null
    if (!id) { setThread(null); return }
    void request('loading', id, async signal => {
      const data = await getConversation(id, signal)
      if (!signal.aborted) setThread(data.thread)
    })
  }

  function more() {
    if (!next) return
    void request('loading', null, async signal => {
      const page = await listConversations(next, signal)
      if (signal.aborted) return
      setThreads(current => [...current, ...page.threads.filter(row => !current.some(item => item.id === row.id))])
      setNext(page.next)
    })
  }

  async function reconcile(id, signal) {
    try {
      const data = await getConversation(id, signal)
      if (!signal.aborted) { display(data.thread); retryTurn.current = null }
    } catch { /* Keep the original request error visible. */ }
  }

  function submit(turn, previous) {
    const { threadId, messageId, message, label } = turn
    const optimistic = { ...previous, id: threadId, title: previous?.title || label || message.slice(0, 100),
      messages: [...(previous?.messages ?? []), { id: messageId, role: 'user', text: message, label }] }
    display(optimistic)
    void request('chat', threadId, async signal => {
      const data = await sendChat(turn, signal)
      if (!signal.aborted) { display(data.thread); retryTurn.current = null }
    }, async (failure, signal) => {
      if (failure.code === 'CHAT_CHANGED') {
        await reconcile(threadId, signal)
        return
      }
      retryTurn.current = { turn, previous }
      setThread({ ...optimistic, error: { message: failure.message, retryMessageId: messageId } })
      setError('')
    })
  }

  function send(text, label) {
    const message = text.trim()
    if (!message || message.length > messageLimit || pending.current || thread?.proposal || retryTurn.current) return false
    submit({ threadId: thread?.id || crypto.randomUUID(), messageId: crypto.randomUUID(), message,
      label: label?.slice(0, 200), revision: thread?.revision ?? 0 }, thread)
    return true
  }

  function retry() {
    if (retryTurn.current && !pending.current) submit(retryTurn.current.turn, retryTurn.current.previous)
  }

  function resolveProposal(operation) {
    if (!thread?.proposal) return
    void request(operation, thread.id, async signal => {
      const data = await chatAction(operation, thread.id, thread.proposal.id, signal)
      if (!signal.aborted) display(data.thread)
    }, async (_failure, signal) => reconcile(thread.id, signal))
  }

  return { threads, activeId: thread?.id, thread, activity, error, selectChat, next, more, send, retry,
    confirm: () => resolveProposal('confirm'), cancel: () => resolveProposal('cancel') }
}
