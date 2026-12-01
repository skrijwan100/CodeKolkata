export const messageLimit = 8000
let accountId
export function setApiAccount(id) { accountId = id }

class ApiError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

async function request(path, { body, signal } = {}) {
  const timeout = AbortSignal.timeout(body ? 100_000 : 15_000)
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  let data

  try {
    response = await fetch(`/api${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(accountId && { 'X-Workspace-Account': accountId }) },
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

  if (response.status === 401 || data?.error?.code === 'ACCOUNT_CHANGED') window.dispatchEvent(new Event('nova-session-changed'))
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

export const getSession = signal => request('/auth/session', { signal })
export const signOut = () => request('/auth/logout', { body: {} })
export const getHealth = signal => request('/health', { signal })
export const getTools = signal => request('/tools', { signal })
export const listConversations = (before, signal) => request('/conversations' + (before ? '?before=' + encodeURIComponent(before) : ''), { signal })
export const getConversation = (id, signal) => request('/conversations/' + id, { signal })
export const sendChat = (turn, signal) => request('/chat', { body: turn, signal })
export const chatAction = (operation, threadId, confirmationId, signal) =>
  request('/chat/' + operation, { body: { threadId, confirmationId }, signal })
