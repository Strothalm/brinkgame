import { useEffect, useReducer } from 'preact/hooks';

export const DEFAULT_SETTINGS = {
  theme: 'schlicht',
  bg: { id: 'wald-lichtung', dim: 45, blur: 0, custom: '' }, // 'none' = nur die Farbe des Designs, 'custom' = eigenes Bild
  sfx: true,
  sfxVolume: 60,
  musicVolume: 70, // Tonausschnitte bei "Wie heißt der Song?"
  audio: {
    input: 'default',
    output: 'default',
    inputGain: 100,
    master: 100,
    duck: 20, // Lautstärke der anderen in Prozent, während jemand antworten muss
    mode: 'open', // 'open' = dauerhaft offen, 'ptt' = Push-to-talk
    pttKey: 'KeyV',
    ns: true,
    ec: true,
    agc: true,
    userVol: {}, // Name -> Prozent
  },
  video: { device: '', mirror: true },
  keys: { buzz: 'Space' },
};

/** Global app state. Mutate, then call emit(). */
export const S = {
  ready: false,
  screen: 'home', // home | servers | browser | room | packs | settings
  modal: null,
  profile: { name: '' },
  settings: structuredClone(DEFAULT_SETTINGS),
  servers: [],
  conn: { status: 'off', server: null, info: null, ping: 0, error: '', id: null, ice: [] },
  lobbyList: [],
  lobby: null,
  game: null,
  fm: null, // Facematch: Teilnehmer, eigene Stimmen, Ergebnis (nur wenn die Lobby Facematch spielt)
  you: null,
  clockOffset: 0,
  ac: { live: {}, log: [], unseen: 0 },
  chat: [],
  toasts: [],
  voice: { ready: false, muted: false, deaf: false, cam: false, micError: '', camError: '', peers: {}, devices: { in: [], out: [], cam: [] } },
  desktop: typeof window !== 'undefined' && !!window.brink,
};

const listeners = new Set();
let scheduled = false;
let version = 0;

export function emit() {
  version++;
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    for (const l of listeners) l();
  });
}

/** Re-renders the calling component on every store change. Used once at the root. */
export function useStore() {
  const [, force] = useReducer((x) => x + 1, 0);
  const seen = version;
  useEffect(() => {
    listeners.add(force);
    // a change may have happened between the first render and this effect
    if (seen !== version) force();
    return () => listeners.delete(force);
  }, []);
  return S;
}

let toastId = 0;
export function toast(text, kind = 'info', ms = 3800) {
  const id = ++toastId;
  S.toasts = [...S.toasts.slice(-3), { id, text, kind }];
  emit();
  setTimeout(() => {
    S.toasts = S.toasts.filter((t) => t.id !== id);
    emit();
  }, ms);
}

export function go(screen) {
  S.screen = screen;
  S.modal = null;
  emit();
}

export function openModal(modal) {
  S.modal = modal;
  emit();
}

export function closeModal() {
  S.modal = null;
  emit();
}

/** Server time in ms, corrected by the offset measured from state messages. */
export function serverNow() {
  return Date.now() + S.clockOffset;
}

// ---------- derived helpers ----------

export function member(id) {
  return S.lobby?.members.find((m) => m.id === id) ?? null;
}

export function entity(id) {
  return S.lobby?.entities.find((e) => e.id === id) ?? null;
}

export function entityOfPlayer(pid) {
  return S.lobby?.entities.find((e) => e.members.includes(pid)) ?? null;
}

/** In "Der Dümmste fliegt": has this team or player left the game? */
export function isOut(entId) {
  const g = S.game;
  return !!g?.elim && !!entId && (g.elim.out.includes(entId) || !(entId in g.scores));
}

/** Is the lobby playing Facematch, and has the voting started (or is it over)? */
export function fmRunning() {
  return S.lobby?.settings.gameType === 'facematch' && !!S.fm && S.fm.phase !== 'setup';
}

export function isMod() {
  return S.you?.role === 'mod';
}

export const ERRORS = {
  auth: 'Falsches Server-Passwort.',
  version: 'Diese App-Version passt nicht zum Server. Bitte aktualisieren.',
  not_found: 'Keine Lobby mit diesem Code gefunden.',
  password: 'Falsches Lobby-Passwort.',
  full: 'Die Lobby ist voll.',
  server_full: 'Auf dem Server sind zu viele Lobbys offen.',
  forbidden: 'Das darf nur der Moderator.',
  in_game: 'Das geht nicht, während eine Runde läuft.',
  no_players: 'Es ist noch kein Spieler in der Lobby.',
  elim_min: 'Für „Der Dümmste fliegt“ braucht es mindestens zwei Spieler oder Teams.',
  eliminated: 'Du bist ausgeschieden.',
  no_lives: 'Hier gibt es keine Leben.',
  ac_pending: 'Noch nicht alle Spieler haben dem Anti-Cheat zugestimmt.',
  board_empty: 'Das Board ist leer. Wähle mindestens ein Paket.',
  board_shape: 'Das Board ist unvollständig.',
  board_clue: 'Im Board fehlt bei einer Frage Text oder Antwort.',
  board_invalid: 'Das Board konnte nicht geladen werden.',
  teams_closed: 'Teams sind gerade gesperrt.',
  too_many_teams: 'Mehr Teams gehen nicht.',
  not_chooser: 'Gerade wählt jemand anderes.',
  captain_only: 'Den Einsatz bestimmt der Teamkapitän.',
  timeout: 'Der Server antwortet nicht.',
  offline: 'Keine Verbindung zum Server.',
  nothing: 'Es gibt nichts zum Rückgängigmachen.',
  paused: 'Das Spiel ist pausiert.',
  is_mod: 'Der Moderator kann die Rolle nicht wechseln. Übergib zuerst die Moderation.',
  wrong_game: 'Das geht in dieser Spielart nicht.',
  too_few: 'Für Facematch braucht es mindestens zwei Teilnehmer.',
  image: 'Mit diesem Bild geht es nicht. Nimm ein JPG, PNG, GIF oder WebP.',
  image_big: 'Das Bild ist zu groß.',
  name: 'Gib zuerst einen Namen ein.',
  person: 'Diese Auswahl gibt es nicht (mehr).',
  storage: 'Auf dem Server ist kein Platz mehr für weitere Bilder.',
  value: 'Diese Einstellung gibt es nicht.',
  rate: 'Zu viele Anfragen auf einmal. Versuch es gleich noch einmal.',
  too_big: 'Die Nachricht ist zu groß.',
  done: 'Du hast schon alle Duelle abgestimmt.',
  dup: 'Dieses Duell hattest du schon.',
  phase: 'Das geht gerade nicht.',
  role: 'Das darfst du hier nicht.',
};

export function errorText(code) {
  return ERRORS[code] ?? `Das hat nicht geklappt (${code}).`;
}
