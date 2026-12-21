/**
 * Safe DOM helpers — dynamic text must always go through textContent,
 * never innerHTML, because values originate from external APIs.
 */

/** Create a muted note paragraph with the message set via textContent. */
export function mutedNote(text) {
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent = String(text ?? '');
  return p;
}
