// A small local mail server (test data only): enough IMAP and SMTP for Studio to read, answer and file email.
import net from "node:net";
import type { AddressInfo } from "node:net";

export interface MailStandIn { imapPort: number; smtpPort: number; inbox: { uid: number; raw: string; seen?: boolean }[]; sentBox: string[]; delivered: { to: string; raw: string }[]; commands: string[]; add: (raw: string) => void; uidValidity: number; logins: number; busy?: number; close: () => void }
export async function startMail(user: string, pass: string, ports = [0, 0]): Promise<MailStandIn> {
  const self: MailStandIn = { imapPort: 0, smtpPort: 0, inbox: [], sentBox: [], delivered: [], commands: [], uidValidity: 7, logins: 0, close: () => (imap.close(), smtp.close()), add: (raw) => void self.inbox.push({ uid: (self.inbox.at(-1)?.uid ?? 0) + 1, raw: raw.replace(/\r?\n/g, "\r\n") }) };
  const imap = net.createServer((c) => {
    let buf = "";
    let box: { uid: number; raw: string; seen?: boolean }[] = [];
    let literal: { left: number; tag: string } | undefined;
    const say = (s: string) => void c.write(`${s}\r\n`, "latin1");
    c.on("error", () => {});
    say("* OK [CAPABILITY IMAP4rev1 SPECIAL-USE] ready");
    const run = (line: string) => {
      const [tag, ...r] = line.split(" ");
      let cmd = r.join(" ");
      self.commands.push(cmd.replace(pass, "***"));
      if (/^LOGIN /i.test(cmd)) {
        self.logins++;
        return say(cmd.includes(user) && cmd.includes(pass) ? `${tag} OK [CAPABILITY IMAP4rev1 SPECIAL-USE] in` : `${tag} NO [AUTHENTICATIONFAILED] wrong`);
      }
      if (/^CAPABILITY/i.test(cmd)) say("* CAPABILITY IMAP4rev1 SPECIAL-USE");
      if (/^(LIST|LSUB)/i.test(cmd) && !/""\s*$/.test(cmd)) { say('* LIST (\\HasNoChildren) "/" INBOX'); say('* LIST (\\HasNoChildren \\Sent) "/" Sent'); }
      if (/^(EXAMINE|SELECT)/i.test(cmd)) {
        box = /sent/i.test(cmd) ? self.sentBox.map((raw, i) => ({ uid: i + 1, raw })) : self.inbox;
        say(`* ${box.length} EXISTS`); say("* FLAGS (\\Seen)"); say(`* OK [UIDVALIDITY ${self.uidValidity}] ok`); say(`* OK [UIDNEXT ${(box.at(-1)?.uid ?? 0) + 1}] ok`);
        return say(`${tag} OK [${/^EX/i.test(cmd) ? "READ-ONLY" : "READ-WRITE"}] done`);
      }
      if (/^UID SEARCH/i.test(cmd)) {
        const from = Number(/UID (\d+):\*/i.exec(cmd.slice(10))?.[1] ?? 0);
        const id = /message-id"? "?(<[^>]+>)/i.exec(cmd)?.[1];
        const who = /(TO|FROM) "?([^" ]+)"?/.exec(cmd.slice(10));
        const hit = box.filter((m, i) => (who ? new RegExp(`^${who[1]}:.*${who[2].replace(/[.+]/g, "\\$&")}`, "im").test(m.raw) : id ? m.raw.includes(id) : /UNSEEN/i.test(cmd) ? !m.seen : m.uid >= from || i === box.length - 1)); // * always matches the last one
        say(`* SEARCH ${hit.map((m) => m.uid).join(" ")}`);
      }
      if (/^UID FETCH/i.test(cmd)) {
        const uids = cmd.split(" ")[2].split(",").map(Number);
        const part = /BODY\.PEEK\[\](<[^>]*>)?/i.exec(cmd);
        box.forEach((m, i) => uids.includes(m.uid) && say(`* ${i + 1} FETCH (UID ${m.uid} INTERNALDATE "04-Dec-2026 10:00:00 +0000"${part ? ` BODY[]${part[1] ? "<0>" : ""} {${Buffer.byteLength(m.raw, "latin1")}}\r\n${m.raw}` : ""})`));
      }
      if (/^APPEND/i.test(cmd)) { literal = { left: Number(/\{(\d+)\+?\}$/.exec(cmd)![1]), tag }; return say("+ go on"); }
      if (/^LOGOUT/i.test(cmd)) { say("* BYE"); say(`${tag} OK bye`); return void c.end(); }
      say(`${tag} OK done`);
    };
    c.setEncoding("latin1").on("data", (d: string) => {
      buf += d;
      for (;;) {
        if (literal) {
          if (buf.length < literal.left) return;
          self.sentBox.push(buf.slice(0, literal.left));
          buf = buf.slice(literal.left).replace(/^\r\n/, "");
          say(`${literal.tag} OK saved`);
          literal = undefined;
        }
        const i = buf.indexOf("\r\n");
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (line) run(line);
      }
    });
  });
  const smtp = net.createServer((c) => {
    let buf = "", to = "", data = false;
    const say = (s: string) => void c.write(`${s}\r\n`);
    c.on("error", () => {});
    say("220 test");
    c.setEncoding("latin1").on("data", (d: string) => {
      buf += d;
      for (;;) {
        if (data) {
          const end = buf.indexOf("\r\n.\r\n");
          if (end < 0) return;
          self.delivered.push({ to, raw: buf.slice(0, end) });
          buf = buf.slice(end + 5);
          data = false;
          say("250 sent");
        }
        const i = buf.indexOf("\r\n");
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (/^EHLO/i.test(line)) { say("250-test"); say("250 AUTH PLAIN"); }
        else if (/^AUTH PLAIN/i.test(line)) say(Buffer.from(line.slice(11), "base64").toString() === `\0${user}\0${pass}` ? "235 in" : "535 wrong");
        else if (/^RCPT/i.test(line)) { to = /<([^>]+)>/.exec(line)![1]; const busy = self.busy && self.busy-- > 0; say(busy ? "451 try again later" : "250 ok"); }
        else if (/^DATA/i.test(line)) { data = true; say("354 go on"); }
        else if (/^QUIT/i.test(line)) { say("221 bye"); c.end(); }
        else say("250 ok");
      }
    });
  });
  await Promise.all([imap, smtp].map((s, i) => new Promise<void>((r) => s.listen(ports[i], "127.0.0.1", r))));
  self.imapPort = (imap.address() as AddressInfo).port;
  self.smtpPort = (smtp.address() as AddressInfo).port;
  return self;
}
export const mail = (x: { from: string; subject: string; text: string; id?: string; head?: string }) =>
  `From: ${x.from}\nTo: owner@example.test\nSubject: ${x.subject}\nDate: Fri, 04 Dec 2026 10:00:00 +0000\nMessage-ID: ${x.id ?? `<${x.subject.replace(/\W/g, "")}@example.test>`}\n${x.head ? `${x.head}\n` : ""}Content-Type: text/plain; charset=utf-8\n\n${x.text}\n`;

// By hand, for a local demo: npx tsx test/mail-standin.ts 4393 4465  (sign in as owner@example.test / test-password)
if (process.argv[1]?.endsWith("mail-standin.ts")) {
  const m = await startMail("owner@example.test", "test-password", [Number(process.argv[2]) || 4393, Number(process.argv[3]) || 4465]);
  m.add(mail({ from: "Older Sender <older@example.test>", subject: "An older question", text: "TEST DATA. Is this still open?" }));
  setInterval(() => m.inbox.length < 3 && m.add(mail({ from: "Sample Person <person@example.test>", subject: `Sample question ${m.inbox.length}`, text: "TEST DATA. Hello, do you build websites, and what does one cost?" })), 20_000);
  console.log(`Test mail server: IMAP ${m.imapPort}, SMTP ${m.smtpPort}`);
}
