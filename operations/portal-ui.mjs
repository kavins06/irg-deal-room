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
 <div><div class="lock">${icon("lock-keyhole", 22)}</div>
 <h1 id="title">Admin sign in</h1><p id="help">Enter your work email to receive a one-time sign-in code.</p>
 <form id="auth"><label id="label" for="value">Email address</label>
 <input id="value" type="email" name="email" autocomplete="email" placeholder="you@company.com" maxlength="254" required>
 <button class="btn primary" id="submit">Send code ${icon("arrow-right", 18)}</button></form>
 <div id="choices" hidden><button id="back">Change email</button><button id="resend">Resend code</button></div>
 <p id="status" role="status" aria-live="polite"></p></div>
 <footer>${icon("shield-check", 16)} IRG Data &amp; Power · Administrator access</footer></section>
 <div class="panorama"><span>IRG DATA &amp; POWER</span><b>Deal room</b></div></main>`;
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
@font-face{font-family:'IRG Display';src:url(/brand/newsreader-latin.woff2) format('woff2');font-weight:200 800;font-display:swap}
@font-face{font-family:Manrope;src:url(/brand/manrope-latin.woff2) format('woff2');font-weight:200 800;font-display:swap}
:root{--navy:#191a1c;--lime:#f3f4f5;color-scheme:dark;--ink:#f4f4f5;--muted:#acadb4;--line:#36373a;--panel:#1d1e20;--bg:#151517;--accent:#ececef;--soft:#303135;--danger:#ffa69b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:500 14px/1.55 Manrope,system-ui,sans-serif;-webkit-font-smoothing:antialiased}button,input,select,textarea{color:inherit;font:inherit}button,a{touch-action:manipulation}button{background:none;border:0;cursor:pointer;padding:0}button:disabled{opacity:.55;cursor:default}a{color:inherit}svg{flex:none;vertical-align:middle}h1,h2,h3,p{margin:0}h1,h2,h3{letter-spacing:-.035em;line-height:1.23}h1{font-size:30px}h2{font-size:18px}p{color:var(--muted)}[hidden]{display:none!important}button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid #7db847;outline-offset:3px}
.btn{display:inline-flex;justify-content:center;align-items:center;gap:8px;font-size:13px;font-weight:750;padding:0 15px;min-height:39px;border-radius:9px;border:1px solid var(--line);background:var(--panel);box-shadow:0 1px 2px #111a1410;white-space:nowrap;text-decoration:none;transition:background .15s,box-shadow .15s}
.btn:hover{background:var(--bg);box-shadow:0 2px 5px #13211010}.btn.primary{background:var(--navy);color:white;border-color:transparent}.btn.primary:hover{background:#38393e}html[data-theme=dark] .btn.primary,.btn.lime{background:var(--lime);color:#17181b;border-color:transparent}.btn.lime:hover{background:#dddfe3}.btn.square{padding:0;width:39px}.card{border:1px solid var(--line);background:var(--panel);border-radius:16px;box-shadow:0 2px 4px #14241304;min-width:0}
.signin{display:grid;grid-template-columns:46fr 54fr;min-height:100dvh;padding:16px;background:var(--panel)}.signin-panel{display:flex;flex-direction:column;justify-content:space-between;max-width:460px;width:100%;padding:44px 36px;margin:auto;height:100%;gap:55px}.signin .lock{background:var(--soft);color:var(--accent);padding:14px;width:fit-content;border-radius:14px;margin-bottom:22px}.signin h1{font-size:36px}.signin p{font-size:15px;margin:15px 0 30px}.signin footer{color:var(--muted);font-size:12px}.signin button{width:100%;min-height:50px;font-size:15px}.panorama{background:linear-gradient(transparent 30%,#090a0dde),url(/brand/hero.webp) center/cover;border-radius:20px;display:flex;flex-direction:column;justify-content:end;color:white;padding:9%;letter-spacing:.16em;font-weight:750}.panorama b{font-size:clamp(48px,6vw,100px);letter-spacing:-.065em;font-weight:600}@media(max-width:720px){.signin{display:flex;flex-direction:column-reverse}.panorama{min-height:24vh;padding:22px;font-size:11px}.signin-panel{flex:1;padding:32px 14px}.signin h1{font-size:30px}}
.signin label{font-weight:700}.signin input{border:1px solid var(--line);padding:14px;width:100%;border-radius:9px;display:block;background:var(--bg);font-size:16px;margin:7px 0 16px}.signin input[name=code]{font:600 23px monospace;letter-spacing:.22em}.signin #choices{display:flex;justify-content:space-between}.signin #choices button{width:auto;font-size:13px;font-weight:700;color:var(--accent)}.signin #status{font-size:14px;color:var(--danger);margin:6px 0}.signin #status:empty{display:none}
.signin h1,.panorama b{font-family:'IRG Display',Georgia,serif;font-weight:500;line-height:1.05;letter-spacing:-.035em}.signin h1{font-size:clamp(35px,3.5vw,50px)}.signin p{overflow-wrap:anywhere}.panorama span{color:#ffffff;font-size:12px;margin-bottom:18px}.signin input:focus{outline:2px solid var(--accent);outline-offset:2px}.signin input[name=code]{letter-spacing:.25em;text-align:center;font-variant-numeric:tabular-nums}.signin footer{display:flex;align-items:center;gap:8px}.signin-panel{gap:26px}.signin .lock{background:var(--navy);color:var(--lime)}
@media(max-width:720px){.signin-panel{padding:15px 9px}.signin .lock{display:none}.panorama{min-height:20vh}.panorama span{margin-bottom:8px}.signin .irg-logo{width:76px}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important;scroll-behavior:auto!important}}

body{background:var(--panel)}
.btn,.signin input{border-radius:6px}.card{border-radius:9px;box-shadow:none}
.signin .lock{display:none}.signin h1{font:700 clamp(28px,2.7vw,36px)/1.2 Manrope,sans-serif}.signin .panorama{border-radius:6px}.signin input{background:var(--panel)}.signin #submit{min-height:46px}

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
    `<!doctype html><html lang="en" data-theme="dark"><head><meta name="color-scheme" content="dark"><meta name="theme-color" content="#1d1e20"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · IRG Data &amp; Power</title><link rel="icon" href="/brand/favicon.svg"><link rel="preload" href="/brand/manrope-latin.woff2" as="font" type="font/woff2" crossorigin><style nonce="${nonce}">${sharedCSS}${css}</style></head><body><div id="app"></div><script nonce="${nonce}">(${shared})(${JSON.stringify(paths)},${JSON.stringify(mark)});${script}</script></body></html>`,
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
          "'; style-src-attr 'unsafe-inline'; connect-src 'self'; media-src 'self'; img-src 'self' blob: data:; font-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
