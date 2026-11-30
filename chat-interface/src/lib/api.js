const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')
export const messageLimit = 8000
const historyLimit = 20
const bodyLimit = 256 * 1024
const encoder = new TextEncoder()

class ApiError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

async function request(path, { body, signal, acceptDegraded = false } = {}) {
  const timeout = AbortSignal.timeout(body ? 100_000 : 15_000)
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  let data

  try {
    response = await fetch(`${baseUrl}/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: deadline,
    })
    if (response.headers.get('content-type')?.includes('application/json')) {
      data = await response.json()
    }
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeout.aborted) {
      throw new ApiError('The request timed out. Try again.', 'REQUEST_TIMEOUT')
    }
    if (response) {
      throw new ApiError('The backend returned an unreadable response.', 'INVALID_RESPONSE')
    }
    throw new ApiError('Could not reach the backend. Check that it is running and try again.', 'NETWORK_ERROR')
  }

  if (acceptDegraded && response.status === 503 && data?.status === 'degraded') return data
  if (!response.ok) {
    const fallback = response.status >= 500 && !data
      ? 'Could not reach the backend. Check that it is running and try again.'
      : `The backend returned HTTP ${response.status}.`
    throw new ApiError(data?.error?.message || fallback, data?.error?.code || 'HTTP_ERROR')
  }
  if (!data || typeof data !== 'object') {
    throw new ApiError('The backend returned an unexpected response. Check the API URL.', 'INVALID_RESPONSE')
  }
  return data
}

function buildHistory(message, messages) {
  const history = messages.slice(-historyLimit).map(({ role, text }) => ({
    role,
    text: text.slice(0, messageLimit),
  }))
  while (history.length && encoder.encode(JSON.stringify({ message, history })).length > bodyLimit) {
    history.shift()
  }
  return history
}

export const getHealth = (signal) => request('/health', { signal, acceptDegraded: true })
export const getTools = (signal) => request('/tools', { signal })

export function sendChat(message, messages, signal) {
  return request('/chat', { body: { message, history: buildHistory(message, messages) }, signal })
}

export function confirmChatAction(confirmationId, signal) {
  return request('/chat/confirm', { body: { confirmationId }, signal })
}
