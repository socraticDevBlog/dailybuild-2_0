/**
 * Alerts tab + alert banner + desktop notifications.
 * Provider-agnostic: renders NormalizedAlert[] from whichever regional
 * provider the active location routed to.
 */

const $ = (id) => document.getElementById(id);
const SEVERITY_ORDER = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };

export function renderAlerts(alerts, providerLabel) {
  $('alerts-provider-label').textContent = providerLabel ? `— ${providerLabel}` : '';
  const list = $('alerts-list');
  list.innerHTML = '';

  const sorted = [...alerts].sort((a, b) =>
    (SEVERITY_ORDER[a.severity] ?? 4) - (SEVERITY_ORDER[b.severity] ?? 4));

  if (!sorted.length) {
    list.innerHTML = '<p class="muted">No active alerts for this location.</p>';
  }
  for (const a of sorted) {
    const div = document.createElement('div');
    div.className = `alert-item sev-${a.severity}`;
    const expires = a.expires ? new Date(a.expires).toLocaleString() : 'unknown';
    div.innerHTML =
      `<h4></h4>` +
      `<div class="alert-meta"></div>` +
      `<div class="alert-desc"></div>`;
    div.querySelector('h4').textContent = a.event;
    div.querySelector('.alert-meta').textContent =
      `${a.severity} • ${a.areaDesc || 'Area not specified'} • Expires: ${expires} • ${a.senderName}`;
    div.querySelector('.alert-desc').textContent = [a.headline, a.description, a.instruction]
      .filter(Boolean).join('\n\n');
    list.appendChild(div);
  }
  updateBanner(sorted);
  return sorted;
}

function updateBanner(alerts) {
  const banner = $('alert-banner');
  const count = $('alerts-count');
  if (alerts.length) {
    banner.hidden = false;
    banner.textContent = `⚠ ${alerts.length} active alert${alerts.length > 1 ? 's' : ''}: ${alerts[0].event}${alerts.length > 1 ? ` (+${alerts.length - 1} more)` : ''} — click for details`;
    count.hidden = false;
    count.textContent = alerts.length;
  } else {
    banner.hidden = true;
    count.hidden = true;
  }
}

/** Fire desktop notifications for alerts not seen before (dedupe by id). */
export function notifyNewAlerts(alerts, seenIds, enabled) {
  if (!enabled || !('Notification' in window)) return;
  const fresh = alerts.filter((a) => !seenIds.has(a.id));
  if (!fresh.length) return;
  const show = () => fresh.forEach((a) => {
    new Notification(`${a.event} — ${a.areaDesc}`, { body: a.headline ?? '' });
    seenIds.add(a.id);
  });
  if (Notification.permission === 'granted') show();
  else if (Notification.permission !== 'denied') {
    Notification.requestPermission().then((p) => { if (p === 'granted') show(); });
  }
}
