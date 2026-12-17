/**
 * Swiss Medica — free consultation slots for the quiz landing.
 *
 * Reads the doctors' Google Calendars (free/busy) and returns the free slots.
 * A slot is free when at least one doctor has NOTHING in the calendar for the whole slot
 * (any event, including "N/A" blocks, makes that time unavailable).
 * When a visitor confirms a slot, the landing calls ?action=hold and the slot is written
 * to the "Bookings" tab, so the same slot is not offered twice.
 *
 * Endpoints (deployed as a Web app):
 *   GET ?action=slots            -> { ok, tz, slotMinutes, slots: ["2026-12-18T09:00:00.000Z", ...] }
 *   GET ?action=hold&start=ISO&condition=Autism&ref=xyz -> { ok, held }
 */

var CONFIG = {
  doctors: [
    'doctor.akim@swissmedica21.com',
    'doctor@swissmedica21.com',
    'doctorkaren@swissmedica21.com',
    'doctor.nina@swissmedica21.com',
    'dr.saida@swissmedica21.com'
  ],
  timeZone: 'Europe/Belgrade',   // clinic time zone: working hours below are in this zone
  workStartHour: 9,              // first slot starts at 09:00
  workEndHour: 18,               // last slot must END by 18:00
  slotMinutes: 60,               // length of one consultation
  stepMinutes: 60,               // slots start every 60 minutes
  workDays: [1, 2, 3, 4, 5],     // Mon..Fri (0 = Sunday)
  daysAhead: 14,                 // how far ahead slots are offered
  minLeadHours: 3,               // no slots sooner than 3 hours from now
  bookingsSpreadsheetId: '1Y6z5sB4A0qaerGr_63jw0okbmNau4q-i8gWA4t0MRNA',
  bookingsSheetName: 'Bookings',
  cacheSeconds: 300
};

function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.action === 'hold') return json_(hold_(p));
    return json_(slots_());
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

/* ---------- slots ---------- */

function slots_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('slots');
  if (hit) return JSON.parse(hit);

  var now = new Date();
  var from = new Date(now.getTime() + CONFIG.minLeadHours * 3600e3);
  var to = new Date(now.getTime() + (CONFIG.daysAhead + 1) * 86400e3);

  var busyByDoctor = busy_(from, to);            // { email: [[startMs, endMs], ...] }
  var holds = holdsCount_();                      // { isoStart: count }
  var candidates = candidateSlots_(from, to);     // [Date]

  var free = [];
  candidates.forEach(function (start) {
    var end = start.getTime() + CONFIG.slotMinutes * 60e3;
    var freeDoctors = CONFIG.doctors.filter(function (d) {
      return !(busyByDoctor[d] || []).some(function (b) { return b[0] < end && b[1] > start.getTime(); });
    }).length;
    var held = holds[start.toISOString()] || 0;
    if (freeDoctors - held > 0) free.push(start.toISOString());
  });

  var out = { ok: true, tz: CONFIG.timeZone, slotMinutes: CONFIG.slotMinutes, slots: free, generated: now.toISOString() };
  cache.put('slots', JSON.stringify(out), CONFIG.cacheSeconds);
  return out;
}

function candidateSlots_(from, to) {
  var out = [];
  var tz = CONFIG.timeZone;
  var day = new Date(from.getTime());
  for (var i = 0; i <= CONFIG.daysAhead + 1; i++) {
    var ymd = Utilities.formatDate(day, tz, 'yyyy-MM-dd');
    var dow = Number(Utilities.formatDate(day, tz, 'u')) % 7; // u: 1=Mon..7=Sun
    if (CONFIG.workDays.indexOf(dow) >= 0) {
      for (var m = CONFIG.workStartHour * 60; m + CONFIG.slotMinutes <= CONFIG.workEndHour * 60; m += CONFIG.stepMinutes) {
        var hh = ('0' + Math.floor(m / 60)).slice(-2), mm = ('0' + (m % 60)).slice(-2);
        var start = zoned_(ymd + ' ' + hh + ':' + mm, tz);
        if (start >= from && start < to) out.push(start);
      }
    }
    day = new Date(day.getTime() + 86400e3);
  }
  return out;
}

/** "2026-12-18 09:00" in a given time zone -> Date */
function zoned_(local, tz) {
  var guess = new Date(local.replace(' ', 'T') + ':00Z');
  var shown = Utilities.formatDate(guess, tz, 'yyyy-MM-dd HH:mm');
  var diff = new Date(shown.replace(' ', 'T') + ':00Z').getTime() - guess.getTime();
  return new Date(guess.getTime() - diff);
}

/** Busy intervals for every doctor. Uses the Calendar API (Freebusy); falls back to CalendarApp. */
function busy_(from, to) {
  var out = {};
  try {
    var res = Calendar.Freebusy.query({
      timeMin: from.toISOString(), timeMax: to.toISOString(), timeZone: 'UTC',
      items: CONFIG.doctors.map(function (d) { return { id: d }; })
    });
    CONFIG.doctors.forEach(function (d) {
      var c = res.calendars[d] || {};
      if (c.errors && c.errors.length) throw new Error('No access to calendar ' + d + ': ' + JSON.stringify(c.errors));
      out[d] = (c.busy || []).map(function (b) { return [new Date(b.start).getTime(), new Date(b.end).getTime()]; });
    });
    return out;
  } catch (err) {
    Logger.log('Freebusy failed, falling back to CalendarApp: ' + err);
  }
  CONFIG.doctors.forEach(function (d) {
    var cal = CalendarApp.getCalendarById(d);
    if (!cal) throw new Error('No access to calendar ' + d);
    out[d] = cal.getEvents(from, to).map(function (ev) {
      return [ev.getStartTime().getTime(), ev.getEndTime().getTime()];
    });
  });
  return out;
}

/* ---------- holds ---------- */

function sheet_() {
  var ss = SpreadsheetApp.openById(CONFIG.bookingsSpreadsheetId);
  var sh = ss.getSheetByName(CONFIG.bookingsSheetName);
  if (!sh) {
    sh = ss.insertSheet(CONFIG.bookingsSheetName);
    sh.appendRow(['Created (UTC)', 'Slot start (UTC)', 'Slot start (clinic time)', 'Condition', 'Ref']);
  }
  return sh;
}

function holdsCount_() {
  var rows = sheet_().getDataRange().getValues().slice(1);
  var out = {};
  rows.forEach(function (r) {
    var iso = r[1] instanceof Date ? r[1].toISOString() : String(r[1]);
    out[iso] = (out[iso] || 0) + 1;
  });
  return out;
}

function hold_(p) {
  var start = new Date(p.start);
  if (isNaN(start)) return { ok: false, error: 'bad start' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    CacheService.getScriptCache().remove('slots');
    var free = slots_().slots.indexOf(start.toISOString()) >= 0;
    if (!free) return { ok: true, held: false };
    sheet_().appendRow([
      new Date().toISOString(),
      start.toISOString(),
      Utilities.formatDate(start, CONFIG.timeZone, 'yyyy-MM-dd HH:mm'),
      String(p.condition || '').slice(0, 80),
      String(p.ref || '').slice(0, 80)
    ]);
    CacheService.getScriptCache().remove('slots');
    return { ok: true, held: true };
  } finally {
    lock.releaseLock();
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Run this once from the editor to check access: View > Logs shows the first free slots. */
function testSlots() {
  CacheService.getScriptCache().remove('slots');
  var r = slots_();
  Logger.log(r.slots.length + ' free slots. First: ' + r.slots.slice(0, 10).join(', '));
}
