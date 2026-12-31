import { adminCSS, adminClient } from "./admin-ui.mjs";
import { reviewRoom, roomSetupCSS, roomTemplates } from "./room-setup.mjs";
import { mark, paths } from "./brand.mjs";
import { insightsCSS, insightsClient } from "./insights-ui.mjs";
import { investorCSS, investorClient } from "./investor-ui.mjs";
import { libraryCSS, libraryClient, pdfTools } from "./library-ui.mjs";

function shared(icons, logo) {
  window.logo = () => logo;
  window.icon = (name, size = 18) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons["circle-alert"]}</svg>`;
}
function login() {
  const { icon, logo } = window;
  const $ = (id) => document.getElementById(id);
  $("app").innerHTML =
    `<main class="signin"><section class="signin-panel">${logo()}
 <div><h1 id="title">Admin sign in</h1><p id="help">Enter your work email to receive a one-time sign-in code.</p>
 <form id="auth"><label id="label" for="value">Email address</label>
 <input id="value" type="email" name="email" autocomplete="email" placeholder="you@company.com" maxlength="254" required>
 <button class="btn primary" id="submit">Send code ${icon("arrow-right", 18)}</button></form>
 <div id="choices" hidden><button id="back">Change email</button><button id="resend">Resend code</button></div>
 <p id="status" role="status" aria-live="polite"></p></div>
 <footer>${icon("shield-check", 16)} IRG Data &amp; Power · Administrator access</footer></section>
 <div class="panorama"><div><b>Deal room</b><span>IRG Data &amp; Power</span></div><img src="/brand/hero.webp" alt=""></div></main>`;
  const input = $("value"),
    submit = $("submit"),
    status = $("status");
  let challenge,
    email,
    countdown,
    busy = false;
  function cooldown() {
    clearInterval(countdown);
    let left = 60;
    const tick = () => {
      $("resend").disabled = left > 0;
      $("resend").textContent = left
        ? "Resend in " + left + "s"
        : "Resend code";
      if (!left) clearInterval(countdown);
      left--;
    };
    tick();
    countdown = setInterval(tick, 1000);
  }
  async function send(data) {
    if (busy) return;
    busy = true;
    status.textContent = "";
    submit.disabled = true;
    $("back").disabled = true;
    submit.textContent = data.action === "send" ? "Sending…" : "Signing in…";
    try {
      const res = await fetch("/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const result = await res.json();
      if (!res.ok) {
        status.textContent = result.error || "Please try again.";
        input.select();
        return;
      }
      if (data.action === "verify") {
        location.replace(
          "/access" +
            (/^#(new|setup\/[A-Za-z0-9_-]{1,6500})$/.test(location.hash) ||
            /^#[a-z0-9]+\/(documents|overview|investors|settings|analytics|rooms)$/i.test(
              location.hash,
            )
              ? location.hash
              : ""),
        );
        return;
      }
      challenge = result.challenge;
      $("title").textContent = "Check your email";
      $("help").textContent =
        "If " +
        email +
        " is an administrator, you’ll receive an 8-digit code. It expires in 10 minutes.";
      $("label").textContent = "Verification code";
      input.value = "";
      input.type = "text";
      input.name = "code";
      input.inputMode = "numeric";
      input.autocomplete = "one-time-code";
      input.placeholder = "00000000";
      input.maxLength = 8;
      input.pattern = "[0-9]{8}";
      input.onpaste = (e) => {
        const digits = e.clipboardData.getData("text").replace(/[\s-]/g, "");
        if (/^\d{8}$/.test(digits)) {
          e.preventDefault();
          input.value = digits;
        }
      };
      $("choices").hidden = false;
      cooldown();
      input.focus();
    } catch {
      status.textContent = "Could not reach the server. Please try again.";
    } finally {
      busy = false;
      submit.disabled = false;
      $("back").disabled = false;
      submit.innerHTML =
        (challenge ? "Verify and sign in" : "Send code") +
        " " +
        icon("arrow-right", 18);
    }
  }
  $("auth").onsubmit = (e) => {
    e.preventDefault();
    if (challenge)
      return send({ action: "verify", challenge, code: input.value.trim() });
    email = input.value.trim();
    send({ action: "send", email });
  };
  $("back").onclick = () => {
    clearInterval(countdown);
    login();
    $("value").value = email;
    $("value").focus();
  };
  $("resend").onclick = () => send({ action: "send", email });
}
const sharedCSS = `
@font-face{font-family:'Inter Tight';src:url(/brand/inter-tight-latin.woff2) format('woff2');font-weight:100 900;font-display:swap}
:root{color-scheme:light;--ink:#181d26;--press:#0d1218;--muted:#555a64;--line:#dddddd;--field:#c7cad0;--panel:#ffffff;--bg:#f8fafc;--accent:#3d6b00;--lime:#76b900;--soft:#eff6e4;--forest:#2c6a1f;--danger:#aa2d00;--info:#254fad;--font:'Inter Tight',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',sans-serif}
[data-color=navy]{--forest:#1f3a63}
[data-color=teal]{--forest:#0f5257}
[data-color=plum]{--forest:#53305c}
[data-color=rust]{--forest:#7d3a1b}
[data-color=charcoal]{--forest:#2b313d}
*{box-sizing:border-box}
body{margin:0;background:var(--panel);color:var(--ink);font:400 14px/1.5 var(--font);letter-spacing:.01em;-webkit-font-smoothing:antialiased}
button,input,select,textarea{color:inherit;font:inherit}
button,a{touch-action:manipulation}
button{background:none;border:0;cursor:pointer;padding:0}
button:disabled{opacity:.5;cursor:default}
a{color:inherit}
svg{flex:none;vertical-align:middle}
b,strong{font-weight:500}
small{font-size:13px}
h1,h2,h3,p{margin:0}
h1,h2,h3{line-height:1.3;text-wrap:balance}
h1{font-size:32px;font-weight:400;line-height:1.2;letter-spacing:0}
h2{font-size:18px;font-weight:500}
h3{font-size:16px;font-weight:500}
p{color:var(--muted)}
::placeholder{color:#70757f;opacity:1}
[hidden]{display:none!important}
:is(button,a,input,select,textarea,summary):focus-visible{outline:2px solid #458fff;outline-offset:2px}
.btn{display:inline-flex;justify-content:center;align-items:center;gap:8px;font-size:14px;font-weight:500;padding:0 16px;min-height:40px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:var(--ink);white-space:nowrap;text-decoration:none;transition:background .15s,border-color .15s}
.btn:hover:not(:disabled){background:var(--bg);border-color:var(--field)}
.btn.primary{background:var(--ink);color:#fff;border-color:var(--ink)}
.btn.primary:hover:not(:disabled){background:#2b313d;border-color:#2b313d}
.btn.primary:active:not(:disabled){background:var(--press)}
.btn.square{padding:0;width:40px}
.card{border:1px solid var(--line);background:var(--panel);border-radius:12px;min-width:0}
.signin{display:grid;grid-template-columns:46fr 54fr;min-height:100dvh;padding:16px}
.signin-panel{display:flex;flex-direction:column;justify-content:space-between;gap:26px;max-width:440px;width:100%;padding:36px;margin:auto;height:100%}
.signin h1{font-size:40px}
.signin p{font-size:16px;margin:12px 0 32px;overflow-wrap:anywhere}
.signin label{font-weight:500}
.signin input{border:1px solid var(--field);padding:12px 16px;width:100%;height:48px;border-radius:6px;display:block;background:var(--panel);font-size:16px;margin:8px 0 16px}
.signin input[name=code]{font-size:22px;font-weight:500;letter-spacing:.25em;text-align:center;font-variant-numeric:tabular-nums}
.signin button{width:100%;min-height:48px;font-size:16px}
.signin #choices{display:flex;justify-content:space-between;margin-top:8px}
.signin #choices button{width:auto;font-size:14px;font-weight:500;color:var(--accent)}
.signin #status{font-size:14px;color:var(--danger);margin:6px 0}
.signin #status:empty{display:none}
.signin footer{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:13px}
.panorama{background:var(--forest);color:#fff;border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.panorama div{padding:48px}
.panorama b{display:block;font-size:clamp(40px,5vw,72px);line-height:1.05;font-weight:400;letter-spacing:-.02em}
.panorama span{display:block;font-size:18px;margin-top:12px}
.panorama img{display:block;width:100%;flex:1;min-height:0;height:0;object-fit:cover}
@media(max-width:720px){
.signin{display:flex;flex-direction:column-reverse}
.signin-panel{flex:1;padding:28px 8px 12px;max-width:none;justify-content:start;gap:36px}
.signin footer{margin-top:auto}
.signin h1{font-size:32px}
.panorama{flex-direction:row;height:148px}
.panorama div{padding:24px;flex:1;align-self:end}
.panorama b{font-size:32px}
.panorama span{font-size:14px;margin-top:4px}
.panorama img{height:100%;flex:0 0 42%;width:42%}
}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;
export function portalHTML(mode) {
  const nonce = crypto.randomUUID(),
    admin = mode === true,
    signin = mode === "login";
  const css = admin
    ? adminCSS + libraryCSS + insightsCSS + roomSetupCSS
    : signin
      ? ""
      : investorCSS;
  const script = admin
    ? `(${adminClient})(${libraryClient},${insightsClient},${reviewRoom},${JSON.stringify(roomTemplates)},${pdfTools})`
    : `(${signin ? login : investorClient})()`;
  const title = admin
    ? "Workspace"
    : signin
      ? "Admin sign in"
      : "Investor portal";
  return new Response(
    `<!doctype html><html lang="en"><head><meta name="color-scheme" content="light"><meta name="theme-color" content="#ffffff"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · IRG Data &amp; Power</title><link rel="icon" href="/brand/favicon.svg"><link rel="preload" href="/brand/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin><style nonce="${nonce}">${sharedCSS}${css}</style></head><body><div id="app"></div><script nonce="${nonce}">(${shared})(${JSON.stringify(paths)},${JSON.stringify(mark)});${script}</script></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self' 'nonce-" +
          nonce +
          "'; style-src 'nonce-" +
          nonce +
          "'; style-src-attr 'unsafe-inline'; connect-src 'self'; media-src 'self'; img-src 'self' blob: data:; font-src 'self'; worker-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
