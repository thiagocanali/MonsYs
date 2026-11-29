import React from 'react'

export function OrganizationSetup({ onCreated, onSignOut }: { onCreated: () => Promise<void>; onSignOut: () => Promise<void> }) {
  const [name, setName] = React.useState('')
  const [slug, setSlug] = React.useState('')
  const [error, setError] = React.useState('')
  const [pending, setPending] = React.useState(false)

  const busy = React.useRef(false)
  const [signingOut, setSigningOut] = React.useState(false)

  const signOut = async () => {
    if (busy.current) return
    busy.current = true
    setSigningOut(true)
    setError('')
    try { await onSignOut() }
    catch { setError('Não foi possível encerrar a sessão. Tente novamente.') }
    finally { busy.current = false; setSigningOut(false) }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy.current) return
    busy.current = true
    setPending(true)
    setError('')
    try {
      const response = await fetch('/api/organizations', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, slug }) })
      if (!response.ok) throw new Error()
      await onCreated()
    } catch {
      setError('Não foi possível criar a organização. Verifique se o slug está disponível.')
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return <section className="auth-panel" aria-labelledby="organization-title">
    <p className="eyebrow">PRIMEIRO ACESSO</p>
    <h1 id="organization-title">Crie sua organização</h1>
    <p className="auth-copy">O workspace separa seus incidentes, agents e regras com segurança.</p>
    <form onSubmit={submit} aria-busy={pending || signingOut}>
      <label>Nome da organização<input disabled={pending || signingOut} value={name} onChange={event => setName(event.target.value)} required /></label>
      <label>Slug<input disabled={pending || signingOut} value={slug} onChange={event => setSlug(event.target.value)} pattern="[a-z0-9-]{3,60}" placeholder="acme-ops" required /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="primary auth-submit" disabled={pending || signingOut}>{pending ? 'Criando...' : 'Criar workspace'}</button>
    </form>
    <button type="button" className="link auth-switch" disabled={pending || signingOut} onClick={() => void signOut()}>{signingOut ? 'Saindo...' : 'Sair'}</button>
  </section>
}
