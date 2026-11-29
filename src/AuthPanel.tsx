import React from 'react'
import { validateAuthInput } from './auth-validation.js'
import { getAuthError, type AuthErrorPayload } from './auth-error.js'

interface AuthPanelProps {
  onAuthenticated: () => Promise<boolean>
}

export function AuthPanel({ onAuthenticated }: AuthPanelProps) {
  const [mode, setMode] = React.useState<'sign-in' | 'sign-up'>('sign-in')
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [name, setName] = React.useState('')
  const [error, setError] = React.useState('')
  const [pending, setPending] = React.useState(false)

  const submitting = React.useRef(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setPending(true)
    setError('')

    const normalizedEmail = email.trim().toLowerCase()
    const normalizedName = name.trim()

    const validationError = validateAuthInput({ mode, email: normalizedEmail, password, name: normalizedName })
    if (validationError) {
      setError(validationError)
      submitting.current = false
      setPending(false)
      return
    }

    try {
      const endpoint = mode === 'sign-in' ? 'sign-in/email' : 'sign-up/email'
      const response = await fetch(`/api/auth/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        credentials: 'include',
        body: JSON.stringify(
          mode === 'sign-in'
            ? { email: normalizedEmail, password }
            : { email: normalizedEmail, password, name: normalizedName },
        ),
      })

      const payload = await response.json().catch(() => null) as AuthErrorPayload | null
      if (!response.ok) {
        setError(getAuthError(payload, mode, response.status))
        return
      }

      const sessionConfirmed = await onAuthenticated()
      if (!sessionConfirmed) {
        setError('Não foi possível confirmar sua sessão. Tente novamente.')
      }
    } catch {
      setError('Não foi possível conectar ao serviço de autenticação.')
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return <section className="auth-panel" aria-labelledby="auth-title">
    <p className="eyebrow">MONSYS CONTROL ROOM</p>
    <h1 id="auth-title">{mode === 'sign-in' ? 'Entrar no workspace' : 'Criar acesso operacional'}</h1>
    <p className="auth-copy">Acesse incidentes, agents e ações da sua organização.</p>
    <form onSubmit={submit} noValidate aria-busy={pending}>
      {mode === 'sign-up' && <label>Nome<input disabled={pending} value={name} onChange={event => setName(event.target.value)} autoComplete="name" required /></label>}
      <label>Email<input disabled={pending} value={email} onChange={event => setEmail(event.target.value)} type="email" autoComplete="email" required /></label>
      <label>Senha<input disabled={pending} value={password} onChange={event => setPassword(event.target.value)} type="password" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} minLength={8} required /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="primary auth-submit" disabled={pending}>{pending ? 'Validando...' : mode === 'sign-in' ? 'Entrar' : 'Criar conta'}</button>
    </form>
    <button type="button" className="link auth-switch" disabled={pending} onClick={() => { if (submitting.current) return; setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in'); setPassword(''); setError('') }}>
      {mode === 'sign-in' ? 'Ainda não tenho acesso' : 'Já tenho uma conta'}
    </button>
  </section>
}
