import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  let signedIn = false
  let logins = 0
  let logouts = 0
  let failLogout = true
  let failLogin = false
  let organizationCreates = 0
  let releaseCreation
  const creationGate = new Promise(resolve => { releaseCreation = resolve })
  let reportCreateRequest
  const createRequested = new Promise(resolve => { reportCreateRequest = resolve })
  let releaseLogin
  const loginGate = new Promise(resolve => { releaseLogin = resolve })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = (value, status = 200) => route.fulfill({ status, json: value })
    if (path === '/api/auth/get-session') return json(signedIn ? { user: { name: 'Fixture', email: 'fixture@example.invalid' } } : null)
    if (path === '/api/auth/sign-in/email') {
      logins++
      await loginGate
      if (failLogin) return json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, 401)
      signedIn = true
      return json({})
    }
    if (path === '/api/organizations' && route.request().method() === 'GET') return json([])
    if (path === '/api/organizations' && route.request().method() === 'POST') {
      organizationCreates++
      reportCreateRequest()
      await creationGate
      return json({ error: 'Simulated failure' }, 500)
    }
    if (path === '/api/auth/sign-out') {
      logouts++
      if (failLogout) return json({}, 500)
      signedIn = false
      return json({})
    }
    return json({}, 404)
  })
  await page.goto('http://127.0.0.1:4173')
  await page.getByLabel('Email').fill('fixture@example.invalid')
  await page.getByLabel('Senha').fill('fixture-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.getByRole('button', { name: 'Validando...' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Ainda não tenho acesso' }).isDisabled(), true)
  await page.locator('form').evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  releaseLogin()
  await page.getByRole('heading', { name: 'Crie sua organização' }).waitFor()
  assert.equal(logins, 1)
  await page.getByRole('button', { name: 'Sair', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Não foi possível encerrar a sessão' }).waitFor()
  failLogout = false
  await page.getByRole('button', { name: 'Sair', exact: true }).click()
  await page.getByRole('heading', { name: 'Entrar no workspace' }).waitFor()
  assert.equal(logouts, 2)

  // Failed credentials must be recoverable without creating a session.
  failLogin = true
  await page.getByLabel('Email').fill('fixture@example.invalid')
  await page.getByLabel('Senha').fill('fixture-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.getByRole('alert').waitFor()
  assert.equal(signedIn, false)
  assert.equal(await page.getByRole('heading', { name: 'Entrar no workspace' }).isVisible(), true)
  failLogin = false
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  await page.getByRole('heading', { name: 'Crie sua organização' }).waitFor()

  // Submission and sign-out share a synchronous guard: no duplicate POST or
  // concurrent session revocation while organization creation is in flight.
  await page.getByLabel('Nome da organização').fill('Fixture Organization')
  await page.getByLabel('Slug').fill('fixture-organization')
  await page.getByRole('button', { name: 'Criar workspace' }).click()
  await createRequested
  await page.getByRole('button', { name: 'Criando...' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Sair', exact: true }).isDisabled(), true)
  await page.locator('form').evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  await page.getByRole('button', { name: 'Sair', exact: true }).evaluate(button => button.click())
  assert.equal(organizationCreates, 1)
  assert.equal(logouts, 2)
  releaseCreation()
  await page.getByRole('alert').filter({ hasText: 'Não foi possível criar a organização' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Sair', exact: true }).isEnabled(), true)
  await page.getByRole('button', { name: 'Sair', exact: true }).click()
  await page.getByRole('heading', { name: 'Entrar no workspace' }).waitFor()
  assert.equal(logouts, 3)
  console.log('Browser login rejection/retry, duplicate submission, concurrent organization guard, failed creation recovery and logout passed')
} finally {
  await browser.close()
}
