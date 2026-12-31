import assert from "node:assert/strict";
import test from "node:test";

import { dealRoomEmail } from "./email.mjs";

function checkHeader(html) {
  const header = html.slice(0, html.indexOf("<h1"));
  assert.ok(header.includes(">Investor Relations</td>"));
  assert.doesNotMatch(header, />DEAL ROOM</i);
}

for (const admin of [true, false]) {
  test(
    (admin ? "Admin" : "Investor") +
      " code stays copyable, including a leading zero",
    () => {
      const code = "01234567";
      const { html, text, subject } = dealRoomEmail({ code, admin });
      checkHeader(html);
      assert.match(
        subject,
        admin ? /admin sign-in code/i : /verification code/i,
      );
      assert.ok(!subject.includes(code));
      assert.ok(!html.slice(0, html.indexOf("<h1")).includes(code));
      assert.ok(html.includes(">" + code + "</span>"));
      assert.ok(text.includes("\n" + code + "\n"));
      for (const body of [html, text]) {
        assert.equal(body.split(code).length, 2);
        assert.match(
          body,
          admin ? /IRG admin workspace/ : /IRG investor portal/,
        );
        assert.doesNotMatch(body, admin ? /investor portal/i : /admin/i);
        assert.match(body, /expires in 10 minutes/i);
        assert.match(body, /Never share this code/);
        assert.match(body, /ignore this email/);
        assert.doesNotMatch(body, /<a\s|\/investor#/);
      }
    },
  );
}

for (const downloads of [true, false]) {
  test(
    "Invitation shows " + (downloads ? "download access" : "view-only access"),
    () => {
      const name = 'Sample <img src=x> & "Partners"';
      const link = "https://example.invalid/investor#" + "a".repeat(64);
      const end = "2027-01-16T01:00:00+07:00";
      const { subject, text, html } = dealRoomEmail({
        name,
        link,
        end,
        downloads,
      });
      checkHeader(html);
      assert.ok(!subject.includes(name) && !subject.includes(link));
      assert.ok(
        html.includes("Sample &#60;img src=x&#62; &#38; &#34;Partners&#34;"),
      );
      assert.ok(!html.includes(name) && text.includes(name));
      assert.ok(html.includes(`href="${link}"`));
      for (const body of [html, text]) {
        assert.equal(body.split(link).length, 2);
        assert.match(body, downloads ? /View and download/ : /View only/);
        assert.match(body, /Jan 15, 2027/);
        assert.match(body, /6:00\sPM UTC/);
        assert.match(body, /nondisclosure agreement/);
        assert.match(body, /don’t forward/);
        assert.match(
          body,
          /pages viewed, downloads and estimated reading time/,
        );
      }
    },
  );
}
