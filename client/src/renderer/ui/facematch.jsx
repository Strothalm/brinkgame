// Facematch: duels between two pictures, everybody votes on their own, the moderator shows the common Elo ranking.
import { useEffect, useRef, useState } from 'preact/hooks';
import { S, isMod, errorText, toast } from '../store.js';
import * as act from '../actions.js';
import { fmImageUrl } from '../net.js';
import { shrinkImage, nextPair, imageFrom } from '../facematch.js';
import { Btn, Icon } from './common.jsx';

const Pic = ({ id, name }) => <img src={fmImageUrl(id)} alt={name} loading="lazy" decoding="async" draggable={false} />;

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

// ---------- lobby: people and start ----------

export function FacematchSetup() {
  const fm = S.fm;
  const mod = isMod();
  const people = fm?.people ?? [];
  const [name, setName] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef(null);

  const choose = (f, note = '') => {
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return f ? URL.createObjectURL(f) : '';
    });
    setFile(f);
    setMsg(note);
  };
  useEffect(() => () => preview && URL.revokeObjectURL(preview), []);

  // a picture can be pasted (Ctrl+V) or dropped anywhere on the page while the moderator sets up
  useEffect(() => {
    if (!mod) return undefined;
    const onPaste = (e) => {
      if (e.target?.tagName === 'INPUT' && e.target.type === 'text') return; // plain text goes into the name field
      const f = imageFrom(e.clipboardData);
      if (!f) return;
      e.preventDefault();
      choose(f, 'Bild aus der Zwischenablage eingefügt.');
      if (!name.trim()) nameRef.current?.focus();
    };
    const onOver = (e) => e.preventDefault();
    const onDrop = (e) => {
      const f = imageFrom(e.dataTransfer);
      if (!f) return;
      e.preventDefault();
      choose(f, 'Bild abgelegt.');
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [mod, name]);

  const add = async (e) => {
    e.preventDefault();
    const who = name.trim();
    if (!who) {
      setMsg('Gib zuerst einen Namen ein.');
      nameRef.current?.focus();
      return;
    }
    if (!file) {
      setMsg(`Wähle ein Bild für ${who} aus.`);
      return;
    }
    setBusy(true);
    setMsg('Lade hoch …');
    const data = await shrinkImage(file);
    if (!data) {
      setMsg('Das Bild konnte nicht gelesen werden oder ist zu groß.');
      setBusy(false);
      return;
    }
    const res = await act.fm.add(who, data);
    if (res.ok) {
      setName('');
      choose(null, `${who} ist dabei.`);
      nameRef.current?.focus();
    } else setMsg(errorText(res.error));
    setBusy(false);
  };

  const duels = Math.min(12, (people.length * (people.length - 1)) / 2);
  const startNote = people.length < 2 ? 'Mindestens 2 Teilnehmer nötig.' : `${people.length} Teilnehmer, ${duels} Duelle pro Person.`;

  return (
    <>
      <header class="panel-head"><h2>Facematch</h2><span class="muted">{people.length ? `${people.length} Teilnehmer` : ''}</span></header>
      <div class="panel-body scroll fm-setup">
        <p class="muted">
          {mod
            ? 'Trage Teilnehmer mit Name und Bild ein. Danach stimmt jeder in Duellen für sich ab, wer von zwei Gesichtern vorn liegt. Am Ende zeigst du die gemeinsame Elo-Wertung mit Podest.'
            : 'Der Moderator trägt gleich die Teilnehmer ein. Danach stimmt jeder in Duellen für sich ab, wer von zwei Bildern vorn liegt. Das Ergebnis kommt am Ende für alle zusammen.'}
        </p>
        {mod && (
          <form class="fm-form" onSubmit={add}>
            <label class="fm-pick" title="Bild auswählen">
              {preview ? <img src={preview} alt="Vorschau" /> : <span>Bild wählen, ablegen oder mit Strg+V einfügen</span>}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Bild auswählen" onChange={(e) => choose(e.currentTarget.files?.[0] ?? null)} />
            </label>
            <div class="fm-fields">
              <label class="label" for="fm-name">Name</label>
              <input id="fm-name" ref={nameRef} type="text" value={name} maxLength={40} autocomplete="off" placeholder="z. B. Anna" onInput={(e) => setName(e.currentTarget.value)} />
              <div class="btnrow"><Btn kind="primary" type="submit" icon="plus" disabled={busy}>Hinzufügen</Btn></div>
              <p class="fm-msg" role="status">{msg}</p>
            </div>
          </form>
        )}
        {!people.length && <p class="muted">Noch niemand dabei. Für eine Runde braucht ihr mindestens zwei Teilnehmer.</p>}
        <ul class="fm-gallery">
          {people.map((p) => (
            <li key={p.id} class="fm-person">
              <div class="fm-pic"><Pic id={p.id} name={p.name} /></div>
              <strong>{p.name}</strong>
              {mod && <RemoveButton id={p.id} />}
            </li>
          ))}
        </ul>
        <p class="fine muted">Lade nur Bilder hoch, bei denen die abgebildeten Personen einverstanden sind. Namen und Bilder sehen alle Mitspieler und liegen nur auf dem Server dieser Lobby.</p>
      </div>
      <footer class="panel-foot">
        <div class="start-note">{mod ? startNote : 'Der Moderator startet die Abstimmung.'}</div>
        {mod && <Btn kind="primary" size="lg" icon="play" disabled={people.length < 2} onClick={act.fm.start}>Abstimmung starten</Btn>}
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
    <button type="button" class={`fm-card ${cls} ${pick ? (pick === p.id ? 'win' : 'lose') : ''}`} aria-label={`${p.name} wählen`} disabled={!!pick} onClick={() => vote(p.id)}>
      <span class="fm-key" aria-hidden="true">{key}</span>
      <div class="fm-face"><Pic id={p.id} name={p.name} /></div>
      <div class="fm-name">{p.name}</div>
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
  const nameOf = (id) => rk.find((p) => p.id === id)?.name ?? '?';
  return (
    <div class="fm-results">
      <div class="fm-podium">
        {rk.slice(0, 3).map((p, i) => (
          <div key={p.id} class={`fm-pod p${i + 1}`}>
            <div class="fm-rank">Platz {i + 1}</div>
            <div class="fm-face"><Pic id={p.id} name={p.name} /></div>
            <div class={i ? 'fm-name' : 'fm-big'}>{p.name}</div>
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
              <div class="fm-mini"><Pic id={p.id} name={p.name} /></div>
              <span class="fm-who">{p.name}</span>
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
