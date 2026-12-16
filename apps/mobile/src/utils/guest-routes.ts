const guestTabs = new Set(['index', 'discover', 'rentals', 'messages', 'profile']);

export function canVisitSignedOut(segments: readonly string[], isGuest: boolean) {
  const [group, route] = segments;
  if (group === 'auth') return true;
  if (!isGuest || segments.length > 2) return false;
  if (group === '(tabs)') return guestTabs.has(route ?? 'index');
  return group === 'asset' && route === '[id]';
}
