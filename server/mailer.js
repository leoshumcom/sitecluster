'use strict';

/**
 * 询盘邮件投递：每条线索按所属域名投递到该域名的 sales@<domain>（或站点自定义 lead_email），
 * 并支持抄送到统一收件邮箱。支持 HTTP Webhook / Resend / SMTP，未配置时如实标记 skipped。
 * 线索始终先入库，邮件失败不影响线索留存。
 */

const net = require('node:net');
const tls = require('node:tls');
const os = require('node:os');
const { all, get, run, log, now, getSetting, setSetting } = require('./db');
const { encrypt, decrypt } = require('./crypto');

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const MAIL_CONFIG_KEY = 'mail_config_enc';

function defaultConfig() {
  return {
    mode: 'off',
    from: '',
    ccEmail: getSetting('lead_cc_email', ''),
    webhookUrl: '',
    webhookHeaders: {},
    smtp: { host: '', port: 465, secure: true, user: '', pass: '' },
    resend: { apiKey: '', from: '' }
  };
}

function loadConfig() {
  const raw = getSetting(MAIL_CONFIG_KEY, '');
  if (!raw) return defaultConfig();
  try {
    const cfg = JSON.parse(decrypt(raw));
    return { ...defaultConfig(), ...cfg, smtp: { ...defaultConfig().smtp, ...(cfg.smtp || {}) }, resend: { ...defaultConfig().resend, ...(cfg.resend || {}) } };
  } catch { return defaultConfig(); }
}

function saveConfig(patch = {}) {
  const mode = ['off', 'webhook', 'resend', 'smtp'].includes(patch.mode) ? patch.mode : 'off';
  const cur = loadConfig();
  const cfg = {
    mode,
    from: String(patch.from ?? cur.from ?? '').trim(),
    ccEmail: String(patch.ccEmail ?? cur.ccEmail ?? '').trim(),
    webhookUrl: String(patch.webhookUrl ?? cur.webhookUrl ?? '').trim(),
    webhookHeaders: patch.webhookHeaders && typeof patch.webhookHeaders === 'object' ? patch.webhookHeaders : cur.webhookHeaders,
    smtp: { ...cur.smtp, ...(patch.smtp || {}) },
    resend: { ...cur.resend, ...(patch.resend || {}) }
  };
  if (cfg.webhookUrl && !/^https?:\/\//i.test(cfg.webhookUrl)) throw new Error('Webhook 地址必须是完整 http(s) URL');
  if (mode === 'smtp' && !String(cfg.smtp.host || '').trim()) throw new Error('SMTP 模式必须填写主机地址');
  if (mode === 'resend' && !String(cfg.resend.apiKey || '').trim()) throw new Error('Resend 模式必须填写 API Key');
  setSetting(MAIL_CONFIG_KEY, encrypt(JSON.stringify(cfg)));
  if (cfg.ccEmail) setSetting('lead_cc_email', cfg.ccEmail);
  return configStatus();
}

function configStatus() {
  const c = loadConfig();
  return {
    mode: c.mode,
    from: c.from || c.resend.from || c.smtp.user || '',
    ccEmail: c.ccEmail,
    webhookUrl: c.webhookUrl ? c.webhookUrl.slice(0, 48) + (c.webhookUrl.length > 48 ? '…' : '') : '',
    smtpHost: c.smtp.host,
    smtpPort: c.smtp.port,
    smtpSecure: c.smtp.secure,
    smtpUser: c.smtp.user,
    configured: c.mode !== 'off'
  };
}

/** 每站默认 sales@<domain>，可在站点配置中覆盖 */
function resolveLeadEmail(siteId) {
  const site = get('SELECT id, domain, config_json, lead_email FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  let cfg = {};
  try { cfg = JSON.parse(site.config_json || '{}'); } catch {}
  const custom = String(site.lead_email || cfg.leadEmail || cfg.contact?.salesEmail || '').trim();
  return custom || `sales@${site.domain}`;
}

function buildMessage(lead) {
  const domain = lead.domain || '';
  const subject = `[${domain}] New B2B inquiry${lead.company ? ` · ${lead.company}` : ''}`;
  const lines = [
    `Site: ${domain}`,
    `Page: ${lead.page_path || '/'}`,
    `Company: ${lead.company || '-'}`,
    `Name: ${lead.name || '-'}`,
    `Email: ${lead.email || '-'}`,
    `Phone: ${lead.phone || '-'}`,
    `Message: ${lead.message || '-'}`,
    `Received: ${lead.created_at || now()}`,
    `Lead ID: ${lead.id}`
  ];
  const text = lines.join('\n');
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const html = `<h2>New B2B inquiry · ${esc(domain)}</h2><table cellpadding="6" cellspacing="0" border="0">` +
    lines.map((l) => { const i = l.indexOf(': '); return `<tr><td><b>${esc(i >= 0 ? l.slice(0, i) : l)}</b></td><td>${esc(i >= 0 ? l.slice(i + 2) : '')}</td></tr>`; }).join('') +
    `</table>`;
  return { subject, text, html };
}

async function sendWebhook(cfg, msg, to, cc) {
  const headers = { 'Content-Type': 'application/json', ...(cfg.webhookHeaders || {}) };
  const res = await fetch(cfg.webhookUrl, {
    method: 'POST', headers,
    body: JSON.stringify({ to, cc, from: cfg.from, subject: msg.subject, text: msg.text, html: msg.html })
  });
  if (!res.ok) throw new Error(`邮件 Webhook 返回 HTTP ${res.status}`);
}

async function sendResend(cfg, msg, to, cc) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.resend.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: cfg.resend.from || cfg.from,
      to: [to],
      ...(cc ? { cc: [cc] } : {}),
      subject: msg.subject,
      text: msg.text,
      html: msg.html
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Resend 发送失败: ${data.message || `HTTP ${res.status}`}`);
}

/** 最小 SMTP 客户端：支持 465 隐式 TLS 与 587 STARTTLS + AUTH LOGIN，无第三方依赖 */
function sendSmtp(cfg, msg, to, cc) {
  const s = cfg.smtp;
  const port = Number(s.port) || (s.secure ? 465 : 587);
  const from = cfg.from || s.user;
  if (!from) throw new Error('SMTP 模式必须填写发件人邮箱');
  const recipients = [to, cc].filter(Boolean);
  const boundary = `----sitecluster${Date.now().toString(36)}`;
  const body = [
    `From: ${from}`, `To: ${to}`, ...(cc ? [`Cc: ${cc}`] : []),
    `Subject: =?UTF-8?B?${Buffer.from(msg.subject, 'utf8').toString('base64')}?=`,
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(msg.text, 'utf8').toString('base64'),
    `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(msg.html, 'utf8').toString('base64'),
    `--${boundary}--`, '.'
  ].join('\r\n');

  return new Promise((resolve, reject) => {
    let socket = s.secure ? tls.connect({ host: s.host, port, servername: s.host }) : net.connect({ host: s.host, port });
    let buffer = '';
    let phase = 'connect';
    let upgraded = false;
    let finished = false;
    const timer = setTimeout(() => finish(new Error('SMTP 连接或发送超时')), 20000);
    const write = (line) => socket.write(line + '\r\n');
    function finish(err) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
      err ? reject(err) : resolve();
    }
    function onData(chunk) {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) >= 0 && !finished) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const code = Number(line.slice(0, 3));
        if (code >= 400) return finish(new Error(`SMTP ${code}: ${line.slice(4)}`));
        if (phase === 'connect') { write(`EHLO ${os.hostname()}`); phase = 'ehlo'; }
        else if (phase === 'ehlo') {
          if (!s.secure && !upgraded && /STARTTLS/i.test(line)) {
            upgraded = true;
            const plain = socket;
            plain.removeListener('data', onData);
            plain.removeListener('error', finish);
            socket = tls.connect({ socket: plain, servername: s.host });
            socket.on('data', onData);
            socket.on('error', finish);
            write(`EHLO ${os.hostname()}`);
            phase = 'ehlo_tls';
          } else if (phase !== 'ehlo_tls' && s.user) {
            write('AUTH LOGIN'); phase = 'auth_user';
          } else {
            write(`MAIL FROM:<${from}>`); phase = 'mail_from';
          }
        } else if (phase === 'ehlo_tls') {
          if (s.user) { write('AUTH LOGIN'); phase = 'auth_user'; }
          else { write(`MAIL FROM:<${from}>`); phase = 'mail_from'; }
        } else if (phase === 'auth_user') { write(Buffer.from(String(s.user)).toString('base64')); phase = 'auth_pass'; }
        else if (phase === 'auth_pass') { write(Buffer.from(String(s.pass || '')).toString('base64')); phase = 'mail_from_ack'; }
        else if (phase === 'mail_from_ack' || phase === 'mail_from') {
          write(`RCPT TO:<${recipients.shift()}>`); phase = 'rcpt';
        } else if (phase === 'rcpt') {
          if (recipients.length) write(`RCPT TO:<${recipients.shift()}>`);
          else { write('DATA'); phase = 'data'; }
        } else if (phase === 'data') { write(body); phase = 'done'; }
        else if (phase === 'done') finish(null);
      }
    }
    socket.on('data', onData);
    socket.on('error', finish);
  });
}

/** 幂等投递通知；测试或人工触发可传 force=true */
async function notifyLead(lead, { force = false } = {}) {
  if (!lead || !lead.id) return { skipped: true, reason: 'no_lead' };
  if (!force && get('SELECT id FROM lead_notifications WHERE lead_id=?', [lead.id])) {
    return { skipped: true, reason: 'already_notified' };
  }
  const cfg = loadConfig();
  const to = resolveLeadEmail(lead.site_id);
  const cc = cfg.ccEmail || '';
  const msg = buildMessage(lead);
  let status = 'skipped';
  let error = '';
  if (cfg.mode === 'off') error = '未配置邮件通道，线索已保存在统一收件箱';
  else {
    try {
      if (cfg.mode === 'webhook') await sendWebhook(cfg, msg, to, cc);
      else if (cfg.mode === 'resend') await sendResend(cfg, msg, to, cc);
      else if (cfg.mode === 'smtp') await sendSmtp(cfg, msg, to, cc);
      status = 'sent';
    } catch (err) { status = 'failed'; error = err.message || '投递失败'; }
  }
  const id = uid('mail');
  run(`INSERT INTO lead_notifications (id, lead_id, site_id, to_email, cc_email, mode, status, error, sent_at)
       VALUES (?,?,?,?,?,?,?,?,?)`, [id, lead.id, lead.site_id, to, cc, cfg.mode, status, error, now()]);
  if (status === 'sent' || status === 'failed') {
    log({ level: status === 'sent' ? 'success' : 'warn', scope: 'lead', targetId: lead.id,
      action: 'lead.mail', message: `线索通知 ${status === 'sent' ? '已投递' : '投递失败'} → ${to}${cc ? ` (抄送 ${cc})` : ''}${error ? `: ${error}` : ''}` });
  }
  return { id, to, cc, mode: cfg.mode, status, error };
}

function listNotifications(limit = 60) {
  return all(`SELECT n.*, s.domain FROM lead_notifications n LEFT JOIN sites s ON s.id=n.site_id ORDER BY n.sent_at DESC LIMIT ?`, [Math.min(300, Number(limit) || 60)]);
}

/** 后台测试投递：验证指定域名的 sales 邮箱与抄送通道是否打通 */
async function sendTestEmail(siteId) {
  const site = get('SELECT id, domain FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const cfg = loadConfig();
  if (cfg.mode === 'off') throw new Error('请先在后台配置邮件通道（Webhook / Resend / SMTP）');
  const to = resolveLeadEmail(siteId);
  const cc = cfg.ccEmail || '';
  const msg = {
    subject: `[${site.domain}] Mail channel test`,
    text: `This is a delivery test from SiteCluster for ${site.domain}.\nTarget inbox: ${to}\nCC: ${cc || '-'}`,
    html: `<p>This is a delivery test from SiteCluster for <b>${site.domain}</b>.</p><p>Target inbox: ${to}<br>CC: ${cc || '-'}</p>`
  };
  if (cfg.mode === 'webhook') await sendWebhook(cfg, msg, to, cc);
  else if (cfg.mode === 'resend') await sendResend(cfg, msg, to, cc);
  else if (cfg.mode === 'smtp') await sendSmtp(cfg, msg, to, cc);
  log({ level: 'success', scope: 'lead', targetId: siteId, action: 'lead.mail.test', message: `测试邮件已投递 → ${to}${cc ? ` (抄送 ${cc})` : ''}` });
  return { ok: true, to, cc, mode: cfg.mode };
}

module.exports = {
  defaultConfig, loadConfig, saveConfig, configStatus, resolveLeadEmail,
  buildMessage, notifyLead, listNotifications, sendTestEmail, sendWebhook, sendResend, sendSmtp
};
