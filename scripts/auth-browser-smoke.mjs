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
  let releaseLogin
  const loginGate = new Promise(resolve => { releaseLogin = resolve })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = (value, status = 200) => route.fulfill({ status, json: value })
    if (path === '/api/auth/get-session') return json(signedIn ? { user: { name: 'Fixture', email: 'fixture@example.invalid' } } : null)
    if (path === '/api/auth/sign-in/email') {
      logins++
      await loginGate
      signedIn = true
      return json({})
    }
    if (path === '/api/organizations' && route.request().method() === 'GET') return json([])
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
  console.log('Browser login, duplicate submission, first-access logout and retry passed')
} finally {
  await browser.close()
}
