// Keep codes and invitation links as text, independent of images and CSS.
const escape = (value) =>
  String(value).replace(/[&<>"']/g, (ch) => "&#" + ch.charCodeAt(0) + ";");

const table =
  'role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"';
const font = "Arial, Helvetica, sans-serif";

function message({ subject, preview, heading, intro, content, note, plain }) {
  const html = `<!doctype html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="format-detection" content="telephone=no">
  <meta name="color-scheme" content="light dark">
  <title>${escape(subject)}</title>
  <style>
    @media only screen and (max-width:520px) {
      .outer { padding:12px 8px !important }
      .inner { padding:14px 20px 24px !important }
      .title { font-size:27px !important; line-height:33px !important }
      .digits { font-size:28px !important; letter-spacing:3px !important }
    }
    @media (prefers-color-scheme:dark) {
      .canvas { background:#151517 !important }
      .sheet { background:#1d1e20 !important; border-color:#37383b !important }
      .rule { border-color:#3c3d40 !important }
      .wordmark { margin-left:0 !important }
      .panel { background:#2b2c2f !important }
      .ink { color:#f5f5f6 !important }
      .body { color:#dedee1 !important }
      .quiet { color:#bcbec5 !important }
      .button { background:#f4f4f5 !important; color:#191a1c !important }
    }
  </style>
</head>
<body style="margin:0;padding:0">
<div lang="en" dir="ltr" class="canvas" style="background:#f5f6f5;font-family:${font};-webkit-text-size-adjust:100%">
  <div aria-hidden="true" style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escape(preview)}${"&zwnj;&nbsp;".repeat(48)}</div>
  <table ${table}><tr><td align="center" class="outer" style="padding:28px 12px">
    <!--[if mso]><table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
    <table ${table} class="sheet" style="max-width:520px;background:#ffffff;border:1px solid #e1e4e1;border-radius:12px;border-spacing:0">
      <tr><td align="left" class="inner" style="padding:20px 32px 28px;font-family:${font}">
        <table ${table} class="rule" style="border-bottom:1px solid #e4e6e5">
          <tr>
            <td style="padding:0 0 16px">
              <img class="wordmark" src="https://irgdata.com/logo.png" width="96" height="48" alt="IRG DATA &amp; POWER" style="display:block;margin-left:-8px;border:0;border-radius:4px;color:#191a1c;background:#ffffff;font:bold 12px/16px ${font}">
            </td>
            <td align="right" valign="middle" class="quiet" style="padding:0 0 16px;color:#585d63;font:600 13px/18px ${font};letter-spacing:0.3px">Investor Relations</td>
          </tr>
        </table>
        <h1 class="title ink" style="margin:26px 0 8px;color:#191a1c;font:normal 32px/38px Georgia,'Times New Roman',serif;letter-spacing:-0.7px;word-break:break-word;overflow-wrap:anywhere">${escape(heading)}</h1>
        <p class="body" style="margin:0 0 22px;color:#42464c;font:16px/24px ${font}">${escape(intro)}</p>
        ${content}
        <p class="quiet" style="margin:22px 0 0;color:#5b6067;font:14px/21px ${font}">${escape(note)}</p>
      </td></tr>
    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr></table>
</div>
</body>
</html>`;
  return { subject, html, text: [heading, intro, plain, note].join("\n\n") };
}

function codeEmail({ admin, code }) {
  const expiry = "Expires in 10 minutes";
  return message({
    subject: admin
      ? "Your IRG admin sign-in code"
      : "Your IRG Deal Room verification code",
    preview: admin
      ? "Use your one-time code to sign in to the admin workspace. It expires in 10 minutes."
      : "Use your one-time code to verify your email. It expires in 10 minutes.",
    heading: admin ? "Your sign-in code" : "Your verification code",
    intro: admin
      ? "Enter this code in the IRG admin workspace."
      : "Enter this code in the IRG investor portal.",
    content: `<table ${table}><tr>
          <td align="center" class="panel" style="padding:18px 8px;background:#f3f5f2;border-radius:8px">
            <span class="digits ink" dir="ltr" style="display:inline-block;white-space:nowrap;color:#171a18;font-family:Consolas,'Liberation Mono',monospace;font-size:34px;font-weight:600;line-height:44px;letter-spacing:5px;-webkit-user-select:all;user-select:all">${escape(code)}</span>
            <p class="quiet" style="margin:4px 0 0;color:#555d59;font:14px/20px ${font}">${expiry}</p>
          </td>
        </tr></table>`,
    plain: `${code}\n${expiry}.`,
    note: "Never share this code. If you didn’t request it, ignore this email.",
  });
}

function invitationEmail({ link, name, end, downloads }) {
  const access = downloads ? "View and download" : "View only";
  const expiry = new Date(end);
  const date = expiry.toLocaleDateString("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const time =
    expiry.toLocaleTimeString("en-US", {
      timeStyle: "short",
      timeZone: "UTC",
    }) + " UTC";
  const action = "Open data room";
  return message({
    subject: "Your IRG Deal Room invitation",
    preview: "IRG Data & Power has invited you to review a private data room.",
    heading: name,
    intro:
      "IRG Data & Power has invited you to review this data room. Sign in with your email, then sign the nondisclosure agreement for this deal to open the files.",
    content: `<table ${table} class="panel" style="background:#f3f5f2;border-radius:8px">
          <tr><td class="quiet" style="padding:15px 12px 4px 16px;color:#555d59;font:14px/21px ${font}">Access</td>
              <td class="ink" style="padding:15px 16px 4px 0;color:#191a1c;font:600 14px/21px ${font}">${access}</td></tr>
          <tr><td class="quiet" valign="top" style="padding:4px 12px 15px 16px;color:#555d59;font:14px/21px ${font}">Expires</td>
              <td class="ink" style="padding:4px 16px 15px 0;color:#191a1c;font:600 14px/21px ${font}">${date}, <span style="white-space:nowrap">${time}</span></td></tr>
        </table>
        <p style="margin:22px 0 0"><a class="button" href="${escape(link)}" style="display:inline-block;background:#191a1c;border-radius:6px;color:#ffffff;font:600 16px/22px ${font};padding:13px 22px;text-decoration:none">${action}</a></p>`,
    plain: `${access}. Access expires on ${date} at ${time}.\n\n${action}\n${link}`,
    note: "This invitation is personal. Please don’t forward it. IRG records visits, pages viewed, downloads and estimated reading time.",
  });
}

export function dealRoomEmail(details) {
  return details.admin || details.code
    ? codeEmail(details)
    : invitationEmail(details);
}
