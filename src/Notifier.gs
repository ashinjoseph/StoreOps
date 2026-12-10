// ============================================================
//  Notifier.gs — WhatsApp Cloud API sends + internal event log
// ============================================================
//  Two paths:
//    sendOp / sendTemplate / sendWhatsApp — real WhatsApp messages through
//      approved templates (shift open, shift close, shopping list). Never
//      throw; return { sent, reason, results } so callers can say why.
//    notify — internal events, written to AuditLog only; sends nothing.
//
//  notify, from anywhere:
//    Notifier.notify('shift.opened', { staffId, sessionId, openingFloat });
//    Notifier.notify('shift.closed', { staffId, sessionId, variance });
//    Notifier.notify('payment.recorded', { staffId, amount });
//
//  Event payloads should be small (a few fields). Don't include sensitive
//  data like full payment items.
// ============================================================

const Notifier = (() => {

  function configValue_(key, defaultValue) {
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sh = ss.getSheetByName(SHEETS.CONFIG);
      if (!sh) return defaultValue;
      const data = sh.getRange(3, 1, sh.getLastRow() - 2, 2).getValues();
      const row = data.find(r => r[0] === key);
      return row && row[1] !== '' ? row[1] : defaultValue;
    } catch (e) {
      return defaultValue;
    }
  }

  function isEnabled_() {
    const raw = configValue_('notifier_enabled', 'false');
    return raw === true || String(raw).toLowerCase() === 'true';
  }

  /**
   * Format a short human-readable summary for each event type.
   * Keep it under 200 chars so it fits in any messaging medium.
   */
  function summarize_(event, payload) {
    payload = payload || {};
    switch (event) {
      case 'shift.opened':
        return `🟢 ${payload.staffName || payload.staffId} opened ${payload.company} shift` +
               (payload.openingFloat != null ? ` (float $${payload.openingFloat})` : '');
      case 'shift.closed':
        const v = Number(payload.variance) || 0;
        const vstr = v === 0 ? '$0 variance' :
                     v > 0 ? `+$${v.toFixed(2)} over` :
                     `-$${Math.abs(v).toFixed(2)} short`;
        // Reserve only when the close actually carried one — a vape shift
        // passes null, and appending "reserve $0" would read as an empty pot.
        let lottoStr = '';
        if (payload.lottoReserveCounted != null) {
          lottoStr = `, lotto reserve $${Number(payload.lottoReserveCounted).toFixed(2)}`;
          const moved = Number(payload.lottoTopupFromTill) || 0;
          if (moved > 0.01) lottoStr += ` (+$${moved.toFixed(2)} from till)`;
        }
        // The takings the cashier is now carrying. Guarded like the reserve:
        // a close that took nothing out says nothing, rather than "$0 in hand".
        let handStr = '';
        const inHand = Number(payload.cashInHand) || 0;
        if (payload.cashInHand != null && inHand > 0.01) {
          handStr = `, $${inHand.toFixed(2)} in hand`;
        }
        return `🔴 ${payload.staffName || payload.staffId} closed ${payload.company} shift, ${vstr}${lottoStr}${handStr}`;
      case 'payment.recorded':
        return `💰 Paid $${(payload.amount || 0).toFixed(2)} to ${payload.staffName || payload.staffId}`;
      case 'commission.computed':
        return `🎯 Commission run: ${payload.bonusesCreated || 0} bonus(es), ` +
               `$${(payload.totalAmount || 0).toFixed(2)} total`;
      default:
        return `Event: ${event}`;
    }
  }

  /**
   * Dispatch an event. Always logs to audit_log; sends to external
   * channels only if notifier_enabled=true.
   */
  function notify_(event, payload) {
    payload = payload || {};

    // Always log to audit
    AuditLog.write({
      actorId: payload.actorId || 'SYSTEM',
      action: 'notify.' + event,
      targetType: payload.targetType || 'notification',
      targetId: payload.targetId || '',
      details: summarize_(event, payload),
    });

    if (!isEnabled_()) return { dispatched: false, reason: 'disabled' };

    // Future: route to WhatsApp Cloud API
    // const url = configValue_('whatsapp_api_url', '');
    // const token = configValue_('whatsapp_api_token', '');
    // const target = configValue_('whatsapp_target_number', '');
    // if (url && token && target) {
    //   try {
    //     UrlFetchApp.fetch(url, {
    //       method: 'post',
    //       headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    //       payload: JSON.stringify({
    //         messaging_product: 'whatsapp',
    //         to: target,
    //         type: 'text',
    //         text: { body: summarize_(event, payload) }
    //       }),
    //       muteHttpExceptions: true,
    //     });
    //     return { dispatched: true, channel: 'whatsapp' };
    //   } catch (e) {
    //     console.log('Notifier WhatsApp failed: ' + e.message);
    //     return { dispatched: false, error: e.message };
    //   }
    // }

    return { dispatched: false, reason: 'no_channel_configured' };
  }

  /**
   * Sanitize a value for a WhatsApp template body PARAMETER. Meta rejects
   * newlines, tabs, and 4+ consecutive spaces inside a parameter at send
   * time, so collapse to a single line of plain spaces. (We previously used
   * U+2028 to fake line breaks, but WhatsApp renders it as a stray glyph, so
   * callers must format multi-item content on one line.)
   */
  function flattenForTemplate_(text) {
    return String(text || '')
      .replace(/[*_]/g, '')        // strip *bold*/_italic_ (shows literally in a param)
      .replace(/[\r\n\t]+/g, ' ')  // newlines/tabs -> space (forbidden inside a param)
      .replace(/ {2,}/g, ' ')      // collapse runs of spaces (avoids Meta's 4+ space rule)
      .trim();
  }

  // whatsapp_target_number may hold several numbers (comma / semicolon /
  // space separated). The Cloud API sends to one recipient per request.
  function recipients_() {
    const raw = configValue_('whatsapp_target_number', '');
    return String(raw || '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
  }

  /**
   * The useful sentence out of a Meta error body.
   *
   * `error_data.details` is the only field that names BOTH counts — e.g.
   * "body: number of localizable_params (11) does not match the expected number
   * of params (13)" — which is what identifies a template mismatch outright. A
   * flat 200-character slice of the raw JSON cut it off mid-word, leaving the
   * failure visible but still unidentifiable.
   */
  function apiError_(body) {
    try {
      const e = (JSON.parse(body) || {}).error || {};
      const parts = [];
      if (e.message) parts.push(e.message);
      if (e.error_data && e.error_data.details) parts.push(e.error_data.details);
      if (parts.length) return parts.join(' — ').slice(0, 400);
    } catch (err) { /* not JSON, or a shape we don't know — fall through */ }
    return String(body || '').slice(0, 400);
  }

  // Shared send loop. buildPayload(to) returns the Cloud API JSON body for
  // one recipient; we POST to each. Never throws — returns
  // { sent, sentCount, total, results } (or a { sent:false, reason } guard).
  function dispatch_(buildPayload) {
    // Frozen after the move (app_read_only, ADR-0044): no message leaves, from any path.
    if (Util.readOnly()) return { sent: false, reason: 'read_only' };
    if (!isEnabled_()) return { sent: false, reason: 'disabled' };
    const url = configValue_('whatsapp_api_url', '');
    const token = configValue_('whatsapp_api_token', '');
    if (!url || !token) return { sent: false, reason: 'not_configured' };
    const recipients = recipients_();
    if (recipients.length === 0) return { sent: false, reason: 'not_configured' };

    let sentCount = 0;
    const results = [];
    recipients.forEach(to => {
      try {
        const resp = UrlFetchApp.fetch(url, {
          method: 'post',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          payload: JSON.stringify(buildPayload(to)),
          muteHttpExceptions: true,
        });
        const code = resp.getResponseCode();
        if (code >= 200 && code < 300) { sentCount++; results.push({ to: to, sent: true }); }
        else results.push({ to: to, sent: false, reason: 'http_' + code, detail: apiError_(resp.getContentText()) });
      } catch (e) {
        results.push({ to: to, sent: false, reason: 'exception', detail: e.message });
      }
    });

    return { sent: sentCount > 0, sentCount: sentCount, total: recipients.length, results: results };
  }

  /**
   * Send a free-form message. If whatsapp_template_name (generic) is set,
   * wraps the whole body into {{1}} of that template (flattened so it
   * survives Meta's param validation); otherwise sends plain text (works
   * inside the 24h customer-service window). Best-effort, never throws.
   */
  function sendWhatsApp_(body) {
    const templateName = configValue_('whatsapp_template_name', '');
    const lang = configValue_('whatsapp_template_lang', 'en') || 'en';
    return dispatch_(to => {
      if (templateName) {
        return {
          messaging_product: 'whatsapp', to: to, type: 'template',
          template: {
            name: templateName, language: { code: lang },
            components: [{ type: 'body', parameters: [{ type: 'text', text: flattenForTemplate_(body) }] }],
          },
        };
      }
      return { messaging_product: 'whatsapp', to: to, type: 'text', text: { body: String(body || '') } };
    });
  }

  /**
   * Send an approved template with an ordered list of body parameters. The
   * template's STATIC text holds the layout / line breaks; each param is a
   * single value. Params are sanitized (markdown stripped, line breaks →
   * U+2028, runs of spaces → U+00A0) so Meta accepts them; an empty param
   * becomes '—' so the API never rejects the message. Best-effort.
   */
  function sendTemplate_(templateName, params) {
    if (!templateName) return { sent: false, reason: 'no_template' };
    const lang = configValue_('whatsapp_template_lang', 'en') || 'en';
    const parameters = (params || []).map(p => {
      const t = flattenForTemplate_(p);
      return { type: 'text', text: t === '' ? '—' : t };
    });
    return dispatch_(to => ({
      messaging_product: 'whatsapp', to: to, type: 'template',
      template: {
        name: templateName, language: { code: lang },
        components: parameters.length ? [{ type: 'body', parameters: parameters }] : [],
      },
    }));
  }

  /**
   * Operation-aware send. Looks up whatsapp_template_<opKey>; if that's set,
   * sends the per-operation template with `params`. Otherwise falls back to
   * sendWhatsApp_(plain) — which uses the generic template if configured,
   * else plain text. Lets each event have its own well-formatted template
   * while degrading gracefully when templates aren't configured.
   */
  function sendOp_(opKey, params, plain) {
    const name = configValue_('whatsapp_template_' + opKey, '');
    if (name) return sendTemplate_(name, params);
    return sendWhatsApp_(plain);
  }

  /**
   * What would stop a WhatsApp message arriving, checked in order, without
   * sending one. The last check asks Meta about the phone number with the
   * configured token — a GET, so an expired or revoked token, or a wrong
   * phone number ID, is named in Meta's own words. Never returns the token.
   *
   * Returns { ok, checks: [{ name, label, ok, detail, fix }] }.
   */
  function diagnose_() {
    const checks = [];
    const add = (name, label, ok, detail, fix) =>
      checks.push({ name: name, label: label, ok: !!ok, detail: detail || '', fix: ok ? '' : (fix || '') });

    // Frozen first: while it is, nothing below matters and Meta is not asked.
    const frozen = Util.readOnly();
    if (frozen) {
      add('read_only', 'This copy is frozen (read-only since the move)', false,
          'app_read_only is TRUE: StoreOps has moved, and this copy sends no message',
          'Nothing to fix here. Only if you are going back to this copy: set app_read_only to FALSE in the config tab.');
    }

    const enabled = isEnabled_();
    add('enabled', 'Notifications switched on', enabled,
        enabled ? 'notifier_enabled is TRUE' : 'notifier_enabled is not TRUE — nothing is sent',
        'Set notifier_enabled to TRUE in the config tab.');

    const url = String(configValue_('whatsapp_api_url', '') || '').trim();
    const m = /^(https:\/\/graph\.facebook\.com\/v[\d.]+\/)(\d+)\/messages\/?$/.exec(url);
    add('url', 'API URL', !!m,
        m ? 'phone number ID ' + m[2] : (url ? 'not a …/<phone number ID>/messages URL' : 'whatsapp_api_url is blank'),
        'Set whatsapp_api_url to https://graph.facebook.com/v21.0/<PHONE_NUMBER_ID>/messages (Meta → WhatsApp → API Setup).');

    const token = String(configValue_('whatsapp_api_token', '') || '').trim();
    add('token', 'Access token', !!token, token ? 'set' : 'whatsapp_api_token is blank',
        'Paste a permanent System User token into whatsapp_api_token.');

    const to = recipients_();
    add('recipients', 'Recipients', to.length > 0,
        to.length ? to.length + ' number' + (to.length === 1 ? '' : 's') : 'whatsapp_target_number is blank',
        'Put one or more numbers (E.164, no +) in whatsapp_target_number.');

    const ops = ['shift_open', 'shift_close', 'shift_close_cstore', 'shift_close_vape', 'shopping_list'];
    const set = ops.filter(op => configValue_('whatsapp_template_' + op, ''));
    const unset = ops.filter(op => set.indexOf(op) === -1);
    add('templates', 'Templates', set.length > 0,
        (set.length ? 'set: ' + set.map(op => op + '=' + configValue_('whatsapp_template_' + op, '')).join(', ') : 'none set') +
        (unset.length ? ' · not set: ' + unset.join(', ') + ' (those send plain text, which Meta only delivers inside a 24h chat window)' : ''),
        'Set whatsapp_template_<op> to the approved template name for each message.');

    if (m && token && !frozen) {
      try {
        const resp = UrlFetchApp.fetch(m[1] + m[2] + '?fields=verified_name,display_phone_number,quality_rating', {
          method: 'get', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true,
        });
        const code = resp.getResponseCode();
        if (code >= 200 && code < 300) {
          let info = {};
          try { info = JSON.parse(resp.getContentText()) || {}; } catch (e) {}
          add('meta', 'Meta accepts the token and number', true,
              [info.verified_name, info.display_phone_number, info.quality_rating && ('quality ' + info.quality_rating)]
                .filter(Boolean).join(' · ') || 'HTTP ' + code);
        } else {
          add('meta', 'Meta accepts the token and number', false,
              'HTTP ' + code + ' — ' + apiError_(resp.getContentText()),
              code === 401 || /token/i.test(resp.getContentText())
                ? 'The access token has expired or been revoked. Generate a permanent System User token in Meta Business Settings and paste it into whatsapp_api_token.'
                : 'Check the phone number ID in whatsapp_api_url and that the token has whatsapp_business_messaging permission.');
        }
      } catch (e) {
        add('meta', 'Meta accepts the token and number', false, 'request failed: ' + e.message,
            'Retry; if it persists, check the script has permission to make external requests.');
      }
    }

    return { ok: checks.every(c => c.ok), checks: checks };
  }

  return {
    diagnose: diagnose_,
    notify: notify_,
    sendWhatsApp: sendWhatsApp_,
    sendTemplate: sendTemplate_,
    sendOp: sendOp_,
  };
})();
