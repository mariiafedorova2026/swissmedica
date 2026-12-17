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
  cacheSeconds: 300    // calendars are re-read at most every 5 minutes
};

function doGet() {
  try {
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
