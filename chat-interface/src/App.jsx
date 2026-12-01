import { useEffect, useState } from 'react'
import Home from './pages/Home.jsx'
import Icon from './components/Icon.jsx'
import { getSession, signOut, setApiAccount } from './lib/api.js'

const messages = {
  denied: 'GitHub sign-in was canceled. You can connect when you’re ready.',
  expired: 'Your sign-in link expired. Start again to reconnect.',
  permissions: 'Allow repository access and deletion on GitHub to use the full tool catalog.',
  unavailable: 'GitHub could not complete sign-in. Please try again.',
}

export default function App() {
  const [session, setSession] = useState(null)
  const [error, setError] = useState(() => messages[new URLSearchParams(location.search).get('auth')] || '')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (new URLSearchParams(location.search).has('auth')) window.history.replaceState(null, '', location.pathname)
    const controller = new AbortController()
    let version = 0
    async function refresh() {
      const current = ++version
      try {
        const result = await getSession(controller.signal)
        if (controller.signal.aborted || current !== version) return
        setApiAccount(result.user?.id)
        setSession(result)
      } catch (failure) {
        if (controller.signal.aborted || current !== version) return
        setApiAccount(null)
        setSession(null)
        setError(failure.message)
      }
    }
    function invalidate() {
      setSession(null)
      setApiAccount(null)
      void refresh()
    }
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('nova-session-changed', invalidate)
    return () => {
      controller.abort()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('nova-session-changed', invalidate)
    }
  }, [attempt])

  async function logout() {
    try {
      await signOut()
      setApiAccount(null)
      setSession(null)
      setError('')
      setAttempt(count => count + 1)
    } catch (failure) { setError(failure.message) }
  }

  if (session?.user) return <Home key={session.user.id} user={session.user} onLogout={logout} authError={error} />
  return (
    <main className="sign-in">
      <section className="sign-in-card" aria-labelledby="signin-title">
        <div className="brand"><span className="brand-mark"><Icon name="nova" size={22} /></span><strong>Nova</strong></div>
        <h1 id="signin-title">Your GitHub workspace</h1>
        <p>Connect GitHub to chat about your repositories, review pull requests, and return to your conversations.</p>
        <p className="permission-note">Nova requests access to public and private repositories, including deletion. You review each change before it runs. Chat messages and relevant GitHub tool results are sent to Gemini.</p>
        {error && <p role="alert" className="field-error">{error}</p>}
        {session ? <a className="button button--primary" href={session.loginUrl}>Continue with GitHub</a>
          : error ? <button className="button button--secondary" onClick={() => { setError(''); setAttempt(count => count + 1) }}>Try connecting again</button>
          : <p role="status">Checking your session…</p>}
      </section>
    </main>
  )
}
