/** Top-level sections: drive the side nav, page header and document title. */
export const SECTIONS = [
  {
    matches: ['/explore', '/practice'],
    to: '/explore',
    icon: 'dashboard',
    title: 'CAGED',
    description: 'See every major and minor scale through the five CAGED shapes, then test your recall.',
    tabs: [
      { to: '/explore', label: 'Explore' },
      { to: '/practice', label: 'Practice' },
    ],
  },
  {
    matches: ['/rhythm'],
    to: '/rhythm',
    icon: 'speed',
    title: 'Rhythm',
    description: 'Lock your picking hand to the click with live timing feedback.',
  },
  {
    matches: ['/play'],
    to: '/play',
    icon: 'music_note',
    title: 'Play',
    description: 'Play freely and watch your guitar drive visuals or write tab as you go.',
    tabs: [
      { to: '/play/visualizer', label: 'Visualizer' },
      { to: '/play/tab', label: 'Infinite Tab' },
    ],
  },
  {
    matches: ['/tabs'],
    to: '/tabs',
    icon: 'library_music',
    title: 'Tabs',
    description: 'Paste a tab and play it note by note: the cursor waits for you and marks every slip.',
  },
  {
    matches: ['/legato'],
    to: '/legato',
    icon: 'gesture',
    title: 'Legato',
    description: 'Build fretting-hand strength with hammer-on and pull-off drills that check you did not pick.',
  },
  {
    matches: ['/blues'],
    to: '/blues',
    icon: 'queue_music',
    title: 'Blues Coach',
    description: 'Jam over a 12-bar backing track, tighten your strumming and target the chord tones.',
  },
];

export const findSection = (pathname) =>
  SECTIONS.find((s) => s.matches.some((m) => pathname === m || pathname.startsWith(`${m}/`))) || SECTIONS[0];
