// The view from a bot's own eyes. No DOM and no Three.js in this file.

// actor = { x, z, facing, height, screen?, turn? }: facing in radians as the floor keeps it, 0 looks along +z.
// The eye is at the actor's place. The look point is ahead and a little down, so a desk or a table is in the picture.
// `reach` is how far away the look point is.
// With `screen` ({ x, y, z }: the monitor of the desk the actor works at) the actor is at its computer: it leans
// in (three tenths of the way, or `lean`), comes down to the screen's own height, and looks at the
// screen itself: seen level, the screen is a rectangle and can be read. `turn` turns its head from there, in radians.
export function povPose(actor) {
  const { x, z, facing = 0, height = 1.8, screen = null, turn = 0 } = actor; const LEAN = Math.min(0.6, Math.max(0, Number(actor.lean ?? 0.3) || 0));
  const away = screen ? Math.hypot(screen.x - x, screen.z - z) : 0;
  if (away > 0.05) {
    const ex = x + (screen.x - x) * LEAN; const ez = z + (screen.z - z) * LEAN; const reach = away * (1 - LEAN);
    const dir = Math.atan2(screen.x - x, screen.z - z) + turn;
    return { eye: [ex, Math.min(0.9 * height, screen.y), ez], look: [ex + reach * Math.sin(dir), screen.y, ez + reach * Math.cos(dir)], reach };
  }
  const eye = [x, 0.9 * height, z];
  return { eye, look: [x + 6 * Math.sin(facing), eye[1] - 0.25 * height, z + 6 * Math.cos(facing)], reach: 6 };
}

// state = { of: id | null }: whose view is held.
export function povState(state, event) {
  switch (event?.type) {
    case 'click': return { of: event.id ?? null };
    case 'escape': case 'view': return { of: null };
    case 'gone': return state.of === event.id ? { of: null } : state;
    default: return state;
  }
}
