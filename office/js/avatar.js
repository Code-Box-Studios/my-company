// A bot's small portrait for the lists and the panel: its colours, the shape of its head and its face, from the
// same look the floor draws. Built with elements and classes only; nothing of it comes from outside.
import { lookOf } from './looks.js';

export function avatar(actor, size = 40) {
  const look = lookOf(actor); const person = look.outfit === 'suit'; const rabbit = look.outfit === 'fur';
  const el = document.createElement('span'); el.className = 'av'; el.setAttribute('aria-hidden', 'true');
  el.style.setProperty('--c', look.colour); el.style.setProperty('--a', person ? '#e9b996' : rabbit ? look.colour : look.accent); el.style.setProperty('--s', `${size}px`);
  if (rabbit) el.style.setProperty('--c', look.accent);
  const top = document.createElement('span'); top.className = `tp ${look.top}`;
  const head = document.createElement('span'); head.className = `hd ${look.head}`;
  const face = document.createElement('span'); face.className = `fc ${look.face}${person || rabbit ? ' bare' : ''}`;
  face.append(document.createElement('i'), document.createElement('i')); head.append(face); el.append(top, head);
  return el;
}
