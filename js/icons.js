// Line icons for the toolbar, drawn on a 24x24 grid.
const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  road: svg('<path d="M8 3 4 21M16 3l4 18"/><path d="M12 4v3M12 11v3M12 18v3"/>'),
  bridge: svg('<path d="M2 16h20M5 16V8M19 16V8"/><path d="M2 11c1.5-.4 2.5-1.6 3-3 1.5 4 12.5 4 14 0 .5 1.4 1.5 2.6 3 3"/><path d="M9.5 16v-5.3M14.5 16v-5.3"/>'),
  tunnel: svg('<path d="M3 20v-7a9 9 0 0 1 18 0v7"/><path d="M8 20v-6a4 4 0 0 1 8 0v6"/><path d="M2 20h20"/>'),
  flyover: svg('<path d="M2 9.5c4-4 16-4 20 0M2 14c4-4 16-4 20 0"/><path d="M7 12.2V20M17 12.2V20M4.5 20h5M14.5 20h5"/>'),
  roundabout: svg('<path d="M18.5 9.5A7 7 0 0 0 6.2 8"/><path d="M5.5 14.5A7 7 0 0 0 17.8 16"/><path d="M6.5 3.8 6 8.2l4.4.4M17.5 20.2l.5-4.4-4.4-.4"/>'),
  light: svg('<rect x="7.5" y="2.5" width="9" height="19" rx="3"/><circle cx="12" cy="7" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="17" r="1.3"/>'),
  erase: svg('<path d="m8.5 20-5-5a1.5 1.5 0 0 1 0-2.1l9.4-9.4a1.5 1.5 0 0 1 2.1 0l5.5 5.5a1.5 1.5 0 0 1 0 2.1L11.6 20Z"/><path d="m8 8.4 7.6 7.6M8.5 20H21"/>'),
  undo: svg('<path d="M8.5 4 3.5 9l5 5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H9"/>'),
  pause: svg('<path d="M8 5v14M16 5v14" stroke-width="3"/>'),
  play: svg('<path d="M8 5.5v13l10-6.5Z" fill="currentColor"/>'),
  fast: svg('<path d="M4 6v12l8-6ZM13 6v12l8-6Z" fill="currentColor"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  parcel: svg('<path d="M3.5 6.5h17v13a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5Z" fill="currentColor" stroke="none"/><path d="M12 6.5v6" stroke="var(--panel)" stroke-width="3" stroke-linecap="butt"/><path d="M4 5.5 6 3h12l2 2.5" />'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
};
