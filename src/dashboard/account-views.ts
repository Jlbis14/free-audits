import type { Env } from '../types';
import { html, raw } from './html';
import { bare } from './views';

const note = (msg?: string) => (msg ? html`<p class="alert">${msg}</p>` : raw(''));

export function loginView(_env: Env, msg?: string): string {
  return bare(
    'School Audit',
    html`<section class="auth">
      <h1>School Audit</h1>
      <p class="sub">Free website audits for schools in England. Statutory content, document dates and SEO.</p>
      ${note(msg)}
      <form method="post" action="/login" class="stack">
        <input name="email" type="email" placeholder="Email" autocomplete="email" required>
        <button type="submit">Email me a sign in link</button>
      </form>
      <p class="fine">Free and open source.</p>
    </section>`
  );
}

export function checkEmailView(email: string, devLink: string | null): string {
  return bare(
    'Check your email',
    html`<section class="auth">
      <h1>Check your email</h1>
      <p class="sub">A sign in link is on its way to ${email}. It works once and expires in 15 minutes.</p>
      ${devLink ? html`<p class="alert"><a href="${devLink}">Open sign in link</a></p>` : raw('')}
      <p class="fine"><a href="/login">Use a different email</a></p>
    </section>`
  );
}

export function verifyView(email: string, token: string): string {
  return bare(
    'Sign in',
    html`<section class="auth">
      <h1>Sign in</h1>
      <p class="sub">${email}</p>
      <form method="post" action="/login/verify" class="stack">
        <input type="hidden" name="token" value="${token}">
        <button type="submit">Continue</button>
      </form>
    </section>`
  );
}

export function accountView(email: string, msg?: string): string {
  return bare(
    'Account',
    html`<div class="crumb"><a href="/">Schools</a></div>
    <h1>Account</h1>
    <div class="sub">${email}</div>
    ${note(msg)}
    <div class="panel" style="margin-top:22px">
      <form method="post" action="/logout"><button type="submit" class="ghost">Sign out</button></form>
    </div>
    <h2>Delete account</h2>
    <div class="panel">
      <form method="post" action="/account/delete" class="stack">
        <label class="check"><input type="checkbox" name="confirm" value="yes"> Delete my account, schools and results</label>
        <button type="submit" class="danger">Delete account</button>
      </form>
    </div>`
  );
}
