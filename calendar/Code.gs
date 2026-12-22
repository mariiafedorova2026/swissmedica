/**
 * Swiss Medica — free consultation slots for the quiz landing.
 *
 * Reads the doctors' Google Calendars (free/busy) and returns every free 60-minute slot.
 * A slot is free when at least one doctor has NOTHING in the calendar for the whole hour
 * (any event, including "N/A" blocks, makes that time unavailable).
 * Nothing is written anywhere: a slot stays visible until a doctor's calendar is filled.
 * The landing shows the slots in the visitor's own time zone and hides night hours there.
 *
 * Endpoint (deployed as a Web app):  GET  -> { ok, slotMinutes, slots: ["2026-12-18T09:00:00.000Z", ...], noAccess: [...] }
 * Needs the advanced service "Google Calendar API" (enabled in appsscript.json).
 */

var CONFIG = {
  doctors: [
    'doctor.akim@swissmedica21.com',
    'doctor@swissmedica21.com',
    'doctorkaren@swissmedica21.com',
    'doctor.nina@swissmedica21.com',
    'dr.saida@swissmedica21.com'
  ],
  slotMinutes: 60,     // one consultation
  daysAhead: 14,       // how far ahead slots are offered
  minLeadHours: 3,     // no slots sooner than 3 hours from now
  cacheSeconds: 300,   // calendars are re-read at most every 5 minutes
  // Managers' page (?view=doctors&key=...): who is free at which hour. Free/busy only, no event details.
  managerKey: 'sm-team-7Q4x'
};

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p.view === 'doctors') {
      if (p.key !== CONFIG.managerKey) return HtmlService.createHtmlOutput('Access denied');
      return doctors_(p.tz || 'Europe/Belgrade', p.at || '');
    }
    if (e && e.parameter && e.parameter.view) return view_(e.parameter.tz || 'Europe/Belgrade');
    return json_(slots_());
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function slots_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('slots');
  if (hit) return JSON.parse(hit);

  var now = new Date();
  var from = new Date(Math.ceil((now.getTime() + CONFIG.minLeadHours * 3600e3) / 3600e3) * 3600e3); // next full hour (UTC)
  var to = new Date(from.getTime() + CONFIG.daysAhead * 86400e3);

  var res = Calendar.Freebusy.query({
    timeMin: from.toISOString(), timeMax: to.toISOString(), timeZone: 'UTC',
    items: CONFIG.doctors.map(function (d) { return { id: d }; })
  });

  var busy = {}, noAccess = [];
  CONFIG.doctors.forEach(function (d) {
    var c = (res.calendars || {})[d] || {};
    if (c.errors && c.errors.length) { noAccess.push(d + ' (' + c.errors.map(function (e) { return e.reason; }).join(',') + ')'); return; }
    busy[d] = (c.busy || []).map(function (b) { return [new Date(b.start).getTime(), new Date(b.end).getTime()]; });
  });
  var readable = Object.keys(busy);

  var slots = [];
  var step = CONFIG.slotMinutes * 60e3;
  for (var t = from.getTime(); t + step <= to.getTime(); t += 3600e3) {
    var end = t + step;
    var anyFree = readable.some(function (d) {
      return !busy[d].some(function (b) { return b[0] < end && b[1] > t; });
    });
    if (anyFree) slots.push(new Date(t).toISOString());
  }

  var out = { ok: readable.length > 0, slotMinutes: CONFIG.slotMinutes, slots: slots, noAccess: noAccess, generated: now.toISOString() };
  cache.put('slots', JSON.stringify(out), CONFIG.cacheSeconds);
  return out;
}

/** ?view=1&tz=Europe/Istanbul — a simple page listing free slots by day, for checking by eye. */
function view_(tz) {
  var r = slots_();
  var byDay = {};
  r.slots.forEach(function (iso) {
    var d = new Date(iso);
    var day = Utilities.formatDate(d, tz, 'EEE d MMM');
    (byDay[day] = byDay[day] || []).push(Utilities.formatDate(d, tz, 'HH:mm'));
  });
  var html = '<meta name="viewport" content="width=device-width,initial-scale=1"><div style="font:15px/1.5 Arial,sans-serif;max-width:720px;margin:24px auto;padding:0 16px">'
    + '<h2 style="margin:0 0 4px">Free consultation slots</h2>'
    + '<p style="color:#666;margin:0 0 16px">Time zone: ' + tz + ' · ' + r.slots.length + ' free 60-min slots in the next ' + CONFIG.daysAhead + ' days'
    + (r.noAccess.length ? ' · <b style="color:#c00">No access: ' + r.noAccess.join(', ') + '</b>' : '') + '</p>'
    + Object.keys(byDay).map(function (day) {
        return '<div style="padding:8px 0;border-top:1px solid #eee"><b style="display:inline-block;width:110px">' + day + '</b>' + byDay[day].join(' &nbsp; ') + '</div>';
      }).join('')
    + '<p style="color:#999;margin-top:16px">Updated every 5 minutes. Add &tz=Europe/London (or any time zone) to the address to see another time zone.</p></div>';
  return HtmlService.createHtmlOutput(html).setTitle('SM free slots');
}

/** Free/busy per doctor for the next CONFIG.daysAhead days (cached). */
function busy_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('busy');
  if (hit) return JSON.parse(hit);
  var now = new Date();
  var from = new Date(Math.ceil(now.getTime() / 3600e3) * 3600e3);
  var to = new Date(from.getTime() + (CONFIG.daysAhead + 1) * 86400e3);
  var res = Calendar.Freebusy.query({
    timeMin: from.toISOString(), timeMax: to.toISOString(), timeZone: 'UTC',
    items: CONFIG.doctors.map(function (d) { return { id: d }; })
  });
  var busy = {}, noAccess = [];
  CONFIG.doctors.forEach(function (d) {
    var c = (res.calendars || {})[d] || {};
    if (c.errors && c.errors.length) { noAccess.push(d); return; }
    busy[d] = (c.busy || []).map(function (b) { return [new Date(b.start).getTime(), new Date(b.end).getTime()]; });
  });
  var out = { from: from.getTime(), to: to.getTime(), busy: busy, noAccess: noAccess, generated: now.toISOString() };
  cache.put('busy', JSON.stringify(out), CONFIG.cacheSeconds);
  return out;
}

function freeAt_(b, t) {
  var end = t + CONFIG.slotMinutes * 60e3;
  return Object.keys(b.busy).filter(function (d) {
    return !b.busy[d].some(function (x) { return x[0] < end && x[1] > t; });
  });
}

/** ?view=doctors&key=...&tz=Europe/Belgrade[&at=2026-12-25T12:00:00Z] — managers: which doctor is free at each hour. */
function doctors_(tz, at) {
  var b = busy_();
  var esc = function (x) { return String(x).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var head = '';
  if (at) {
    var t = new Date(at).getTime();
    if (!isNaN(t)) {
      var f = freeAt_(b, t);
      head = '<div style="padding:14px 16px;border-radius:10px;margin:0 0 18px;background:' + (f.length ? '#EAF7EF' : '#FDECEC') + '">'
        + '<b>' + esc(Utilities.formatDate(new Date(t), tz, 'EEE d MMM, HH:mm')) + '</b> (' + esc(tz) + ')<br>'
        + (f.length ? 'Free: <b>' + esc(f.join(', ')) + '</b>' : '<b style="color:#c00">No doctor is free at this time any more</b>') + '</div>';
    }
  }
  var days = {}, order = [];
  for (var t2 = b.from; t2 + CONFIG.slotMinutes * 60e3 <= b.to; t2 += 3600e3) {
    var free = freeAt_(b, t2);
    if (!free.length) continue;
    var day = Utilities.formatDate(new Date(t2), tz, 'EEE d MMM');
    if (!days[day]) { days[day] = []; order.push(day); }
    days[day].push('<tr><td style="padding:4px 14px 4px 0;white-space:nowrap">' + Utilities.formatDate(new Date(t2), tz, 'HH:mm') + '</td><td style="padding:4px 0">' + esc(free.join(', ')) + '</td></tr>');
  }
  var html = '<meta name="viewport" content="width=device-width,initial-scale=1"><div style="font:15px/1.45 Arial,sans-serif;max-width:720px;margin:24px auto;padding:0 16px">'
    + '<h2 style="margin:0 0 4px">Which doctor is free</h2>'
    + '<p style="color:#666;margin:0 0 16px">Time zone: ' + esc(tz) + ' · 60-min slots · updated every 5 minutes'
    + (b.noAccess.length ? ' · <b style="color:#c00">No access to: ' + esc(b.noAccess.join(', ')) + '</b>' : '') + '</p>'
    + head
    + order.map(function (d) { return '<h3 style="margin:18px 0 6px;padding-top:10px;border-top:1px solid #eee">' + d + '</h3><table style="border-collapse:collapse">' + days[d].join('') + '</table>'; }).join('')
    + '</div>';
  return HtmlService.createHtmlOutput(html).setTitle('SM doctors free/busy');
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Run from the editor to check access: the log shows calendars without access and the first free slots. */
function testSlots() {
  CacheService.getScriptCache().remove('slots');
  var r = slots_();
  Logger.log('No access: ' + (r.noAccess.join('; ') || 'none'));
  Logger.log(r.slots.length + ' free slots. First: ' + r.slots.slice(0, 10).join(', '));
}
