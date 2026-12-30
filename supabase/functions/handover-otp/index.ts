// Supabase Edge Function: authenticated handover OTP sending and verification.
// Secrets: BREVO_API_KEY (or RESEND_API_KEY), OTP_PEPPER, FROM_EMAIL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

async function hash(text: string) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');
}

async function validatePendingDeviceItems(
  db: ReturnType<typeof createClient>,
  handover: { id: string; type: string; handover_scope?: string | null }
): Promise<Response | null> {
  if (handover.handover_scope !== 'device') return null;

  const { data: pendingItems, error: itemsErr } = await db
    .from('device_handover_items')
    .select('id,device_id')
    .eq('handover_id', handover.id)
    .eq('status', 'pending');
  if (itemsErr) throw itemsErr;

  if (!pendingItems || pendingItems.length === 0) {
    return json({ error: 'No undisputed pending devices remain in this handover' }, 409);
  }

  const deviceIds = pendingItems
    .map((item: { id: string; device_id: string }) => item.device_id)
    .filter(Boolean);

  const { data: devs, error: devsErr } = await db
    .from('devices')
    .select('id,custody_location,status')
    .in('id', deviceIds);
  if (devsErr) throw devsErr;

  const eligible = (devs || []).filter(
    (d: { id: string; custody_location?: string | null; status?: string | null }) => {
      const st = String(d.status || '').toLowerCase();
      if (['sold', 'scrapped'].includes(st)) return false;
      if (handover.type === 'SHOP_TO_WORKSHOP') return d.custody_location === 'owner_main';
      if (handover.type === 'SHOP_TO_OWNER') return d.custody_location === 'workshop' && st === 'ready_for_sale';
      return false;
    }
  );

  if (eligible.length === 0) {
    return json({ error: 'No eligible undisputed pending devices remain for handover' }, 409);
  }
  return null;
}

async function resolveUserEmail(db: ReturnType<typeof createClient>, userId: string): Promise<string> {
  const { data: prof } = await db
    .from('profiles')
    .select('email,is_active')
    .eq('id', userId)
    .maybeSingle();

  if (!prof?.is_active) return '';
  if (prof.email) return prof.email;

  const { data: authUserRes } = await db.auth.admin.getUserById(userId);
  return authUserRes?.user?.email || '';
}

function parseSenderAddress(fromEmail: string): { name: string; email: string } {
  const match = fromEmail.match(/^(.*?)<([^>]+)>$/);
  if (match) {
    return { name: match[1].trim() || 'Phone Hub', email: match[2].trim() };
  }
  return { name: 'Phone Hub', email: fromEmail.trim() };
}

async function sendEmail(params: {
  brevoKey: string;
  resendKey: string;
  fromEmail: string;
  toEmail: string;
  subject: string;
  html: string;
}): Promise<Response> {
  if (params.brevoKey) {
    return fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': params.brevoKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: parseSenderAddress(params.fromEmail),
        to: [{ email: params.toEmail }],
        subject: params.subject,
        htmlContent: params.html,
      }),
    });
  }

  return fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: params.fromEmail,
      to: [params.toEmail],
      subject: params.subject,
      html: params.html,
    }),
  });
}

async function notifySenderShopHandover(
  db: ReturnType<typeof createClient>,
  mailCreds: { brevoKey: string; resendKey: string },
  fromEmail: string,
  handover: { id: string; type: string; handover_scope?: string | null; from_user: string; handover_code: string },
  receiverEmail: string,
  stage: 'otp_sent' | 'otp_verified'
) {
  if (handover.handover_scope !== 'device' || !handover.from_user || handover.from_user === '') return;

  try {
    const senderEmail = await resolveUserEmail(db, handover.from_user);
    if (!senderEmail) return;

    const { count } = await db
      .from('device_handover_items')
      .select('id', { count: 'exact', head: true })
      .eq('handover_id', handover.id)
      .eq('status', 'pending');

    const directionLabel =
      handover.type === 'SHOP_TO_WORKSHOP' ? 'Owner → Workshop Manager' : 'Workshop Manager → Owner Return';
    const maskedReceiver = receiverEmail
      ? receiverEmail.replace(/^(.{2}).*(@.*)$/, '$1***$2')
      : 'recipient';

    const statusLine =
      stage === 'otp_sent'
        ? `Verification OTP has been sent to <strong>${maskedReceiver}</strong> for <strong>${count ?? 0}</strong> shop phone(s).`
        : `<strong>${maskedReceiver}</strong> has verified the Email OTP for <strong>${count ?? 0}</strong> shop phone(s).`;

    const subject =
      stage === 'otp_sent'
        ? `Phone Hub — OTP requested for ${handover.handover_code}`
        : `Phone Hub — Handover OTP verified for ${handover.handover_code}`;

    const html = `<div style="font-family:Arial,sans-serif;max-width:480px"><h2>Phone Hub</h2><p>Batch <strong>${handover.handover_code}</strong> (${directionLabel})</p><p>${statusLine}</p><p style="color:#64748b;font-size:12px">For security, the 6-digit OTP code is sent only to the receiving party's email.</p></div>`;

    await sendEmail({
      brevoKey: mailCreds.brevoKey,
      resendKey: mailCreds.resendKey,
      fromEmail,
      toEmail: senderEmail,
      subject,
      html,
    });
  } catch (err) {
    console.warn('Sender notification skipped:', err);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const pepper = Deno.env.get('OTP_PEPPER')!;
    const brevoKey = Deno.env.get('BREVO_API_KEY') || '';
    const resendKey = Deno.env.get('RESEND_API_KEY') || '';
    const from = Deno.env.get('FROM_EMAIL')!;

    if (!pepper || (!brevoKey && !resendKey) || !from) {
      throw new Error('Missing OTP/email secrets');
    }
    const mailCreds = { brevoKey, resendKey };

    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Login required' }, 401);

    const userClient = createClient(url, anon, {
      global: { headers: { Authorization: 'Bearer ' + token } },
    });
    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: 'Invalid session' }, 401);

    const db = createClient(url, service);
    const { data: actor } = await db
      .from('profiles')
      .select('id,role,is_active')
      .eq('id', user.id)
      .single();
    if (!actor?.is_active) return json({ error: 'Account disabled' }, 403);

    const body = await req.json();
    const action = String(body.action || '');

    if (action === 'device_action_send') {
      const deviceId = String(body.device_id || '');
      const actionType = String(body.action_type || 'EDIT').toUpperCase();
      const brandModel = String(body.brand_model || 'Phone');
      const imei = String(body.imei || '—');
      const phbCode = String(body.phb_code || '—');
      if (!deviceId) return json({ error: 'Device ID is required' }, 400);

      const requestedTargetEmail = String(body.target_email || '').trim();
      let targetLabel =
        String(body.target_label || '').trim() ||
        (actionType === 'CUSTOMER_TO_WORKSHOP' ? 'Manager' : 'Owner');
      let targetEmail = requestedTargetEmail;

      if (!targetEmail) {
        const targetRoles =
          actionType === 'CUSTOMER_TO_WORKSHOP'
            ? ['workshop_manager', 'manager']
            : ['owner', 'owner_admin'];
        const { data: roleProfiles } = await db
          .from('profiles')
          .select('email, role, is_active')
          .in('role', targetRoles)
          .neq('is_active', false)
          .limit(5);
        const found = (roleProfiles || []).find((p: any) => p.email && String(p.email).includes('@'));
        if (found?.email) {
          targetEmail = String(found.email).trim();
        }
      }

      if (!targetEmail) {
        return json({ error: `No active ${targetLabel} email found in Staff Management.` }, 400);
      }

      const code = Array.from(crypto.getRandomValues(new Uint32Array(1)))[0] % 1_000_000;
      const otp = code.toString().padStart(6, '0');
      const exp = Date.now() + 5 * 60_000;
      const sig = await hash(`${deviceId}:${actionType}:${otp}:${exp}:${pepper}`);
      const otpToken = `${exp}.${sig}`;

      const changes: Array<{ field: string; before: string; after: string }> = Array.isArray(body.changes)
        ? body.changes
        : [];
      const changesHtml =
        changes.length > 0
          ? `<table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:12.5px">
              <thead><tr style="background:#f1f5f9"><th style="border:1px solid #cbd5e1;padding:6px;text-align:left">Field</th><th style="border:1px solid #cbd5e1;padding:6px;text-align:left">Before</th><th style="border:1px solid #cbd5e1;padding:6px;text-align:left">After</th></tr></thead>
              <tbody>${changes
                .map(
                  (c) =>
                    `<tr><td style="border:1px solid #cbd5e1;padding:6px"><strong>${c.field}</strong></td><td style="border:1px solid #cbd5e1;padding:6px;color:#b91c1c">${c.before || '—'}</td><td style="border:1px solid #cbd5e1;padding:6px;color:#15803d"><strong>${c.after || '—'}</strong></td></tr>`
                )
                .join('')}</tbody>
            </table>`
          : '';

      const html = `<div style="font-family:Arial,sans-serif;max-width:500px">
        <h2>Phone Hub — ${targetLabel} Approval OTP</h2>
        <p><strong>Action Requested:</strong> ${actionType === 'CUSTOMER_TO_OWNER' ? 'RETURN TO OWNER' : `${actionType} PHONE`}</p>
        <p><strong>Requested By:</strong> ${user.email || actor.id}</p>
        <p><strong>Phone:</strong> ${brandModel}</p>
        <p><strong>IMEI:</strong> ${imei} &nbsp;|&nbsp; <strong>Code:</strong> ${phbCode}</p>
        ${changesHtml}
        <div style="font-size:32px;letter-spacing:7px;font-weight:bold;margin:14px 0">${otp}</div>
        <p style="color:#64748b;font-size:12px">Valid for 5 minutes. Share this OTP only if you approve this ${actionType === 'CUSTOMER_TO_OWNER' ? 'return to owner handover' : actionType.toLowerCase()}.</p>
      </div>`;

      const sent = await sendEmail({
        brevoKey,
        resendKey,
        fromEmail: from,
        toEmail: targetEmail,
        subject: `Phone Hub — ${actionType === 'CUSTOMER_TO_OWNER' ? 'Return to Owner' : actionType} OTP (${phbCode})`,
        html,
      });
      if (!sent.ok) {
        throw new Error('OTP email delivery failed; check email provider credentials');
      }
      return json({
        otpToken,
        message: `Approval OTP sent to ${targetLabel} email: ` + targetEmail.replace(/^(.{2}).*(@.*)$/, '$1***$2'),
      });
    }

    if (action === 'device_action_verify') {
      const deviceId = String(body.device_id || '');
      const actionType = String(body.action_type || 'EDIT').toUpperCase();
      const otp = String(body.otp || '').trim();
      const otpToken = String(body.otp_token || '');
      const [expStr, expectedSig] = otpToken.split('.');
      const exp = Number(expStr || 0);
      if (!exp || Date.now() > exp) return json({ error: 'OTP expired. Please request a new OTP.' }, 400);
      const actualSig = await hash(`${deviceId}:${actionType}:${otp}:${exp}:${pepper}`);
      if (actualSig !== expectedSig) return json({ error: 'Invalid OTP code' }, 400);

      if (actionType === 'DELETE') {
        const { error: delErr } = await db.from('devices').delete().eq('id', deviceId);
        if (delErr) return json({ error: delErr.message }, 400);
      }

      return json({ verified: true });
    }

    const id = String(body.handover_id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Invalid handover ID' }, 400);

    const { data: handover } = await db
      .from('handovers')
      .select('id,type,handover_scope,status,from_user,to_user,handover_code')
      .eq('id', id)
      .single();
    if (!handover) return json({ error: 'Handover not found' }, 404);

    if (action === 'send') {
      if (![handover.from_user, handover.to_user].includes(user.id)) {
        return json({ error: 'Only participating users can request OTP' }, 403);
      }
      if (!['pending', 'otp_sent'].includes(handover.status)) {
        return json({ error: 'Handover not pending' }, 409);
      }
      const deviceCheckErr = await validatePendingDeviceItems(db, handover);
      if (deviceCheckErr) return deviceCheckErr;

      const since = new Date(Date.now() - 15 * 60_000).toISOString();
      const { data: recent } = await db
        .from('otp_challenges')
        .select('created_at')
        .eq('handover_id', id)
        .gte('created_at', since)
        .order('created_at', { ascending: false });

      if ((recent || []).length >= 3) {
        return json({ error: 'Too many OTP requests. Retry later.' }, 429);
      }
      if (recent?.length && Date.now() - Date.parse(recent[0].created_at) < 60_000) {
        return json({ error: 'Please wait one minute before resending' }, 429);
      }

      const otpTargetUserId = handover.from_user || handover.to_user;

      const { data: receiver } = await db
        .from('profiles')
        .select('email,is_active')
        .eq('id', otpTargetUserId)
        .single();

      let receiverEmail = receiver?.email || '';
      if (!receiverEmail) {
        const { data: authUserRes } = await db.auth.admin.getUserById(otpTargetUserId);
        receiverEmail = authUserRes?.user?.email || '';
      }

      if (!receiver?.is_active || !receiverEmail) {
        return json({ error: 'Receiver email not available' }, 400);
      }

      const code = Array.from(crypto.getRandomValues(new Uint32Array(1)))[0] % 1_000_000;
      const otp = code.toString().padStart(6, '0');
      const code_hash = await hash(`${id}:${otp}:${pepper}`);
      const expires_at = new Date(Date.now() + 5 * 60_000).toISOString();

      const { data: challenge, error: saveError } = await db
        .from('otp_challenges')
        .insert({ handover_id: id, to_user: handover.to_user, code_hash, expires_at })
        .select('id')
        .single();
      if (saveError) throw saveError;

      const html = `<div style="font-family:Arial,sans-serif;max-width:440px"><h2>Phone Hub</h2><p>Your OTP for ${handover.handover_code} (${handover.type}) is:</p><div style="font-size:32px;letter-spacing:7px;font-weight:bold">${otp}</div><p>Valid for 5 minutes. Do not share this code.</p></div>`;
      const sent = await sendEmail({
        brevoKey,
        resendKey,
        fromEmail: from,
        toEmail: receiverEmail,
        subject: `Phone Hub — handover OTP ${handover.handover_code}`,
        html,
      });

      if (!sent.ok) {
        const errText = await sent.text().catch(() => '');
        console.error('OTP email delivery failed:', sent.status, errText);
        await db.from('otp_challenges').delete().eq('id', challenge.id);
        throw new Error('OTP email delivery failed; check email provider credentials and quota');
      }

      const { error: sentStatusErr } = await db
        .from('handovers')
        .update({ status: 'otp_sent' })
        .eq('id', id);
      if (sentStatusErr) throw sentStatusErr;
      return json({
        message:
          'OTP sent to registered recipient email (masked): ' +
          receiverEmail.replace(/^(.{2}).*(@.*)$/, '$1***$2'),
      });
    }

    if (action === 'verify') {
      if (user.id !== handover.to_user) {
        return json({ error: 'Only the designated receiver may verify' }, 403);
      }
      if (!['pending', 'otp_sent'].includes(handover.status)) {
        return json({ error: 'No pending OTP challenge' }, 409);
      }
      const deviceVerifyErr = await validatePendingDeviceItems(db, handover);
      if (deviceVerifyErr) return deviceVerifyErr;

      const code = String(body.code || '');
      if (!/^\d{6}$/.test(code)) {
        return json({ error: 'Enter the six-digit code' }, 400);
      }

      const { data: challenge } = await db
        .from('otp_challenges')
        .select('*')
        .eq('handover_id', id)
        .eq('to_user', user.id)
        .is('consumed_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!challenge || Date.parse(challenge.expires_at) <= Date.now()) {
        return json({ error: 'OTP expired; request a new code' }, 400);
      }
      if (challenge.attempts >= 5) {
        return json({ error: 'Attempt limit exceeded' }, 429);
      }

      const match = (await hash(`${id}:${code}:${pepper}`)) === challenge.code_hash;
      const { error: attemptError } = await db
        .from('otp_challenges')
        .update({
          attempts: challenge.attempts + 1,
          ...(match ? { verified_at: new Date().toISOString() } : {}),
        })
        .eq('id', challenge.id)
        .eq('attempts', challenge.attempts);
      if (attemptError) throw attemptError;

      if (!match) return json({ error: 'Incorrect OTP' }, 400);

      const { error: hError } = await db
        .from('handovers')
        .update({ status: 'otp_verified', verified_at: new Date().toISOString() })
        .eq('id', id)
        .in('status', ['pending', 'otp_sent']);
      if (hError) throw hError;

      return json({
        message:
          handover.handover_scope === 'device'
            ? 'OTP verified. Choose Complete handover to transfer device custody.'
            : 'OTP verified. Reopen the handover to finalize stock transfer.',
      });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error('handover-otp', e);
    const msg =
      e instanceof Error
        ? e.message
        : typeof e === 'object' && e !== null && 'message' in e
          ? String((e as { message: unknown }).message)
          : JSON.stringify(e);
    return json({ error: msg || 'Unexpected server error' }, 500);
  }
});
