// Facematch: duels between two pictures, everybody votes on their own, the moderator shows the common Elo ranking.
import { useEffect, useRef, useState } from 'preact/hooks';
import { S, isMod, errorText, toast } from '../store.js';
import * as act from '../actions.js';
import { fmImageUrl } from '../net.js';
import { shrinkImage, nextPair, imagesFrom, label } from '../facematch.js';
import { Btn, Seg } from './common.jsx';

/** small = the preview for lists, otherwise the full picture */
const Pic = ({ id, name, small }) => <img src={fmImageUrl(id, small)} alt={name} loading="lazy" decoding="async" draggable={false} />;

/** A button that needs a second click within three seconds, for things that cannot be taken back. */
function useSure(action, labels) {
  const [armed, setArmed] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    label: armed ? labels.sure : labels.idle,
    click: () => {
      if (!armed) {
        setArmed(true);
        timer.current = setTimeout(() => setArmed(false), 3000);
        return;
      }
      clearTimeout(timer.current);
      setArmed(false);
      action();
    },
    armed,
  };
}

/** The name is optional: leave it empty and the picture is called "Bild <number>". Saved when the field is left or Enter is pressed. */
function NameField({ p, compact }) {
  const save = (e) => {
    const value = e.currentTarget.value.trim();
    if (value !== p.name) act.fm.rename(p.id, value);
  };
  return (
    <input
      key={`${p.id}:${p.name}`}
      class={`fm-name-in ${compact ? 'compact' : ''}`}
      type="text"
      defaultValue={p.name}
      maxLength={40}
      autocomplete="off"
      placeholder={`Bild ${p.no}`}
      aria-label={`Name für Bild ${p.no}`}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

// ---------- lobby: pictures and start ----------

const PER_PERSON = [0, 12, 25, 50, 100, 200];

export function FacematchSetup() {
  const fm = S.fm;
  const mod = isMod();
  const people = fm?.people ?? [];
  const [job, setJob] = useState(null); // { done, total } while pictures are being added
  const [note, setNote] = useState('');
  const [drag, setDrag] = useState(false);
  const busy = useRef(false);
  const latest = useRef(fm);
  latest.current = fm;

  /** Any number of pictures at once: made small in the browser, then sent four at a time. Names can be added afterwards. */
  const addFiles = async (list) => {
    const all = [...list];
    const files = all.filter((f) => f.type?.startsWith('image/'));
    if (!files.length) {
      setNote(all.length ? 'Das waren keine Bilder.' : '');
      return;
    }
    if (busy.current) {
      setNote('Es werden gerade noch Bilder hochgeladen. Warte kurz.');
      return;
    }
    const free = latest.current.max - latest.current.people.length;
    const take = files.slice(0, Math.max(0, free));
    const over = files.length - take.length;
    if (!take.length) {
      setNote(`Es sind schon ${latest.current.max} Bilder, mehr geht nicht.`);
      return;
    }
    busy.current = true;
    setNote('');
    let next = 0;
    let done = 0;
    let added = 0;
    let full = false;
    const failed = { unreadable: 0, other: 0 };
    setJob({ done: 0, total: take.length });
    const worker = async () => {
      while (next < take.length && !full) {
        const file = take[next++];
        const data = await shrinkImage(file);
        if (!data) failed.unreadable++;
        else {
          const res = await act.fm.add('', data.img, data.thumb);
          if (res.ok) added++;
          else if (res.error === 'full' || res.error === 'storage') full = true;
          else failed.other++;
        }
        done++;
        setJob({ done, total: take.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, take.length) }, worker));
    busy.current = false;
    setJob(null);
    const parts = [`${added} ${added === 1 ? 'Bild' : 'Bilder'} hinzugefügt`];
    if (full || over) parts.push(`${over + (full ? take.length - done : 0)} passten nicht mehr dazu (höchstens ${latest.current.max})`);
    if (failed.unreadable) parts.push(`${failed.unreadable} ließen sich nicht lesen`);
    if (failed.other) parts.push(`${failed.other} sind fehlgeschlagen`);
    setNote(`${parts.join(', ')}.`);
  };

  // pictures can be pasted (Ctrl+V) or dropped anywhere on the page while the moderator sets up
  useEffect(() => {
    if (!mod) return undefined;
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const onPaste = (e) => {
      const files = imagesFrom(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      addFiles(files);
    };
    const onEnter = (e) => {
      if (!hasFiles(e)) return;
      depth++;
      setDrag(true);
    };
    const onLeave = (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDrag(false);
    };
    const onOver = (e) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDrop = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDrag(false);
      addFiles(e.dataTransfer.files);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [mod]);

  const clearAll = useSure(act.fm.clear, { idle: 'Alle löschen', sure: 'Wirklich alle löschen?' });
  const startNote = people.length < 2 ? 'Mindestens 2 Bilder nötig.' : `${people.length} Bilder, ${fm.roundsIfStarted} Duelle pro Person.`;

  return (
    <>
      <header class="panel-head"><h2>Facematch</h2><span class="muted">{people.length ? `${people.length} von ${fm.max} Bildern` : ''}</span></header>
      <div class={`panel-body scroll fm-setup ${drag ? 'dragging' : ''}`}>
        <p class="muted">
          {mod
            ? 'Lege Bilder ab, auch viele auf einmal (bis zu 200). Danach stimmt jeder in Duellen für sich ab, wer von zwei Bildern vorn liegt. Am Ende zeigst du die gemeinsame Elo-Wertung mit Podest. Namen sind freiwillig und lassen sich jederzeit nachtragen, auch nach der Abstimmung.'
            : 'Der Moderator legt gleich die Bilder ab. Danach stimmt jeder in Duellen für sich ab, wer von zwei Bildern vorn liegt. Das Ergebnis kommt am Ende für alle zusammen.'}
        </p>
        {mod && (
          <>
            <label class="fm-drop" title="Bilder auswählen">
              <strong>Bilder hier ablegen</strong>
              <span>auch viele auf einmal · oder klicken zum Auswählen · oder mit Strg+V einfügen</span>
              <input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Bilder auswählen" onChange={(e) => { addFiles(e.currentTarget.files ?? []); e.currentTarget.value = ''; }} />
            </label>
            {job && (
              <div class="fm-job" role="status">
                <div class="fm-progress" aria-hidden="true"><i style={{ width: `${(100 * job.done) / job.total}%` }} /></div>
                <span>{job.done} von {job.total} Bildern hochgeladen …</span>
              </div>
            )}
            <p class="fm-msg" role="status">{note}</p>
            <div class="fm-config">
              <span class="label">Duelle pro Person</span>
              <Seg value={fm.perPerson} onChange={(n) => act.fm.config(n)} options={PER_PERSON.map((n) => ({ value: n, label: n === 0 ? 'Automatisch' : String(n) }))} />
              <small class="muted">{fm.perPerson === 0 ? 'Automatisch: ' : ''}{people.length >= 2 ? `${fm.roundsIfStarted} Duelle für jeden, der abstimmt (nie mehr, als es Paare gibt).` : 'Gilt, sobald mindestens zwei Bilder da sind.'}</small>
            </div>
          </>
        )}
        {!people.length && <p class="muted">Noch keine Bilder dabei. Für eine Runde braucht ihr mindestens zwei.</p>}
        {mod && people.length > 0 && <div class="fm-bulk"><button type="button" class={`fm-del ${clearAll.armed ? 'armed' : ''}`} onClick={clearAll.click}>{clearAll.label}</button></div>}
        <ul class="fm-gallery">
          {people.map((p) => (
            <li key={p.id} class="fm-person">
              <div class="fm-pic"><Pic id={p.id} name={label(p)} small />{mod && <span class="fm-no">{p.no}</span>}</div>
              {mod ? <NameField p={p} /> : <strong>{label(p)}</strong>}
              {mod && <RemoveButton id={p.id} />}
            </li>
          ))}
        </ul>
        <p class="fine muted">Lade nur Bilder hoch, bei denen die abgebildeten Personen einverstanden sind. Die Bilder sehen alle Mitspieler und liegen nur auf dem Server dieser Lobby.</p>
      </div>
      <footer class="panel-foot">
        <div class="start-note">{mod ? startNote : 'Der Moderator startet die Abstimmung.'}</div>
        {mod && <Btn kind="primary" size="lg" icon="play" disabled={people.length < 2 || !!job} onClick={act.fm.start}>Abstimmung starten</Btn>}
      </footer>
    </>
  );
}

function RemoveButton({ id }) {
  const sure = useSure(() => act.fm.remove(id), { idle: 'Löschen', sure: 'Sicher?' });
  return <button type="button" class={`fm-del ${sure.armed ? 'armed' : ''}`} onClick={sure.click}>{sure.label}</button>;
}

// ---------- voting ----------

function Voting() {
  const fm = S.fm;
  const canVote = S.you?.role === 'player' || isMod();
  const [ballot, setBallot] = useState(fm.mine);
  const [pair, setPair] = useState(() => (fm.mine.length >= fm.rounds ? null : nextPair(fm.people, fm.mine)));
  const [pick, setPick] = useState(null);
  const lock = useRef(false);

  // after a reload the server knows more than this page
  useEffect(() => {
    if (fm.mine.length > ballot.length) {
      setBallot(fm.mine);
      setPair(fm.mine.length >= fm.rounds ? null : nextPair(fm.people, fm.mine));
    }
  }, [fm.mine.length]);

  const finished = ballot.length >= fm.rounds;

  const vote = async (winId) => {
    if (lock.current || !pair || !canVote) return;
    lock.current = true;
    const [a, b] = pair;
    const w = a.id === winId ? a : b;
    const l = w === a ? b : a;
    setPick(w.id);
    const res = await act.fm.vote(w.id, l.id);
    if (!res.ok) {
      lock.current = false;
      setPick(null);
      if (res.error !== 'phase') toast(errorText(res.error), 'bad');
      return;
    }
    const next = [...ballot, { w: w.id, l: l.id }];
    setBallot(next);
    setTimeout(() => {
      setPick(null);
      setPair(next.length >= fm.rounds ? null : nextPair(fm.people, next));
      lock.current = false;
    }, 550);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (!pair || e.target?.tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') vote(pair[0].id);
      else if (e.key === 'ArrowRight') vote(pair[1].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!canVote) {
    return (
      <div class="fm-center">
        <h2>Die Abstimmung läuft</h2>
        <p class="muted">Du schaust zu. Das Ergebnis siehst du, sobald der Moderator es zeigt.</p>
      </div>
    );
  }
  if (finished || !pair) {
    return (
      <div class="fm-center">
        <h2>Fertig, danke!</h2>
        <p class="muted">Deine Stimmen sind abgegeben. Das Ergebnis erscheint hier, sobald der Moderator es zeigt.</p>
      </div>
    );
  }
  const side = (p, cls, key) => (
    <button type="button" class={`fm-card ${cls} ${pick ? (pick === p.id ? 'win' : 'lose') : ''}`} aria-label={`${label(p)} wählen`} disabled={!!pick} onClick={() => vote(p.id)}>
      <span class="fm-key" aria-hidden="true">{key}</span>
      <div class="fm-face"><Pic id={p.id} name={label(p)} /></div>
      {p.name && <div class="fm-name">{p.name}</div>}
      <div class="fm-pop" aria-hidden="true">{pick === p.id ? '✓' : ''}</div>
    </button>
  );
  return (
    <div class="fm-play">
      <div class="fm-progress" aria-hidden="true"><i style={{ width: `${(100 * ballot.length) / Math.max(fm.rounds, 1)}%` }} /></div>
      <p class="fm-hint">Duell {Math.min(ballot.length + 1, fm.rounds)} von {fm.rounds}</p>
      <div class="fm-duel" aria-live="polite">
        {side(pair[0], 'l', '←')}
        <div class="fm-vs">VS</div>
        {side(pair[1], 'r', '→')}
      </div>
      <p class="fm-hint">Tastatur: ← links wählen · → rechts wählen. Dein Ergebnis siehst du erst, wenn der Moderator die Auswertung zeigt.</p>
    </div>
  );
}

// ---------- result ----------

function Results() {
  const fm = S.fm;
  const res = fm.results;
  const rk = res.ranking;
  const max = Math.max(...rk.map((p) => p.r));
  const min = Math.min(...rk.map((p) => p.r));
  const nameOf = (id) => label(rk.find((p) => p.id === id));
  const mod = isMod();
  return (
    <div class="fm-results">
      <div class="fm-podium">
        {rk.slice(0, 3).map((p, i) => (
          <div key={p.id} class={`fm-pod p${i + 1}`}>
            <div class="fm-rank">Platz {i + 1}</div>
            <div class="fm-face"><Pic id={p.id} name={label(p)} /></div>
            <div class={i ? 'fm-name' : 'fm-big'}>{label(p)}</div>
            {mod && !p.name && <NameField p={p} compact />}
            <div class="fm-rank">Elo {p.r}</div>
          </div>
        ))}
      </div>
      <section>
        <h2>Gesamtwertung</h2>
        <div class="fm-board">
          {rk.map((p, i) => (
            <div key={p.id} class="fm-row">
              <span class="fm-rank">{i + 1}</span>
              <div class="fm-mini"><Pic id={p.id} name={label(p)} small /></div>
              <span class="fm-who">{mod && !p.name ? <NameField p={p} compact /> : label(p)}</span>
              <div class="fm-bar"><i style={{ width: `${max === min ? 50 : 12 + (88 * (p.r - min)) / (max - min)}%` }} /></div>
              <span class="fm-rt">{p.r}<span class="fm-wl">{p.w}S · {p.l}N</span></span>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2>Wer hat wen vorn?</h2>
        <ul class="fm-picks">
          {res.voters.map((v) => <li key={v.by}><b>{v.by === S.conn.id ? 'Du' : v.name}</b> → {nameOf(v.top)}</li>)}
          {!res.voters.length && <li>Keine Stimmen eingegangen.</li>}
        </ul>
        <p class="fm-hint">{res.total} Stimmen sind in die Wertung eingegangen.</p>
      </section>
    </div>
  );
}

// ---------- moderator bar ----------

function HostBar() {
  const fm = S.fm;
  const reveal = useSure(act.fm.reveal, { idle: 'Ergebnis zeigen', sure: 'Wirklich auswerten?' });
  const stop = useSure(act.fm.cancel, { idle: 'Abstimmung abbrechen', sure: 'Wirklich abbrechen?' });
  const again = useSure(act.fm.cancel, { idle: 'Neue Runde (Stimmen löschen)', sure: 'Wirklich alle Stimmen löschen?' });
  if (fm.phase === 'results') {
    return <div class="fm-host"><span>Die Teilnehmer bleiben, nur die Stimmen werden gelöscht.</span><Btn onClick={again.click}>{again.label}</Btn></div>;
  }
  const p = fm.progress ?? { done: 0, started: 0 };
  return (
    <div class="fm-host">
      <span><b>{p.done}</b> Stimmzettel fertig, {p.started} haben begonnen · {fm.rounds} Duelle pro Person</span>
      <span class="btnrow">
        <Btn kind="ghost" onClick={stop.click}>{stop.label}</Btn>
        <Btn kind="primary" icon="check" onClick={reveal.click}>{reveal.label}</Btn>
      </span>
    </div>
  );
}

export function FacematchStage() {
  const fm = S.fm;
  return (
    <div class="stage fm-stage">
      <div class="fm-body">{fm.phase === 'results' ? <Results /> : <Voting key={fm.startedAt} />}</div>
      {isMod() && <HostBar />}
    </div>
  );
}
