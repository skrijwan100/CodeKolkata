import { useEffect, useState } from 'react'
import { getHealth, getTools } from '../lib/api.js'

export function useBackend() {
  const [snapshot, setSnapshot] = useState({ checking: true, health: null, tools: [], toolsError: '' })
  const [refreshCount, setRefreshCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    async function check() {
      const [health, tools] = await Promise.allSettled([
        getHealth(controller.signal),
        getTools(controller.signal),
      ])
      if (controller.signal.aborted) return
      const catalog = tools.status === 'fulfilled' ? tools.value.tools : null
      setSnapshot({
        checking: false,
        health: health.status === 'fulfilled' ? health.value : null,
        tools: Array.isArray(catalog) ? catalog : [],
        toolsError: tools.status === 'rejected'
          ? tools.reason.message
          : Array.isArray(catalog) ? '' : 'The backend returned an invalid tool catalog.',
      })
    }

    void check()
    const interval = window.setInterval(() => {
      if (!document.hidden) void check()
    }, 30_000)
    return () => {
      controller.abort()
      window.clearInterval(interval)
    }
  }, [refreshCount])

  function refresh() {
    setSnapshot((current) => ({ ...current, checking: true }))
    setRefreshCount((count) => count + 1)
  }

  return { ...snapshot, refresh }
}
