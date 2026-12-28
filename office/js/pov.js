// The view from a bot's own eyes. No DOM and no Three.js in this file.

// actor = { x, z, facing, height }: facing in radians as the floor keeps it, 0 looks along +z.
// The eye is at the actor's place. The look point is ahead and a little down, so a desk or a table is in the picture.
export function povPose(actor) {
  const { x, z, facing = 0, height = 1.8 } = actor;
  const eye = [x, 0.9 * height, z];
  return { eye, look: [x + 6 * Math.sin(facing), eye[1] - 0.25 * height, z + 6 * Math.cos(facing)] };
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
