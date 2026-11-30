import { useEffect, useRef, useState } from 'preact/hooks';
import { S, isMod, isOut, member, entity, entityOfPlayer, openModal } from '../store.js';
import * as act from '../actions.js';
import { imageSrc } from '../packs.js';
import { audioUrl } from '../net.js';
import { Avatar, Btn, Icon, TimerBar, fmtScore, useCountdown, Seg } from './common.jsx';
import { CamTile, keyLabel } from './cams.jsx';
import { AnticheatPanel } from './anticheat.jsx';

const entName = (id) => entity(id)?.name ?? 'Unbekannt';

function textSize(text, hasImage) {
  const n = (text ?? '').length;
  if (hasImage) return 'sz-s';
  if (n < 60) return 'sz-xl';
  if (n < 120) return 'sz-l';
  if (n < 220) return 'sz-m';
  return 'sz-s';
}

// ---------- board ----------

function Board() {
  const g = S.game;
  const mod = isMod();
  const mayPick = g.phase === 'board' && !g.paused && (mod || (S.you.role === 'player' && S.you.entity === g.chooser));
  const chooser = entity(g.chooser);
  const mine = S.you.entity === g.chooser && S.you.role === 'player';
  return (
    <div class="board-wrap">
      <div class={`turn-banner ${mine ? 'mine' : ''}`}>
        <span class="round-tag">Runde {g.round + 1}{g.roundCount > 1 ? ` von ${g.roundCount}` : ''}</span>
        {g.lives && <span class="round-tag elim-tag">Runde {g.elim.round}: Frage {Math.min(g.elim.perRound, (g.elim.asked[g.chooser] ?? 0) + 1)} von {g.elim.perRound} für jeden</span>}
        {g.elim && !g.lives && <span class="round-tag elim-tag" title="Danach scheidet der Letzte aus">{g.elim.left === 1 ? 'Nach dieser Frage fliegt jemand' : `Noch ${g.elim.left} Fragen bis zum Rauswurf`}</span>}
        {S.you.role === 'player' && isOut(S.you.entity) && <strong class="out-note">Du bist ausgeschieden und schaust zu.</strong>}
        {chooser ? (
          mine ? <strong>{g.answerMode === 'chooser' ? 'Ihr seid dran: Wählt ein Feld und beantwortet es.' : 'Du bist dran: Wähle ein Feld.'}</strong> : <span><strong style={{ color: chooser.color }}>{chooser.name}</strong> {g.answerMode === 'chooser' ? 'wählt ein Feld und beantwortet es.' : 'wählt das nächste Feld.'}</span>
        ) : (
          <span>Der Moderator wählt das nächste Feld.</span>
        )}
      </div>
      <div class={`board ${mayPick ? 'pickable' : ''}`} style={{ '--cols': g.board.length, '--rows': g.board[0].clues.length }}>
        {g.board.map((cat, ci) => (
          <div class="board-cat" key={`h${ci}`} style={{ gridColumn: ci + 1 }}>
            <span class="cat-title">{cat.title}</span>
            {cat.pack && cat.pack !== cat.title && <span class="cat-pack">{cat.pack}</span>}
          </div>
        ))}
        {g.board.map((cat, ci) => cat.clues.map((k, ri) => {
          const winner = k.used && k.result && k.result !== 'none' ? entity(k.result) : null;
          return (
            <button
              type="button"
              key={`${ci}-${ri}`}
              class={`tile ${k.used ? 'used' : ''} ${mod && k.dd && !k.used ? 'dd-hint' : ''}`}
              style={{ gridColumn: ci + 1, gridRow: ri + 2, '--i': ci + ri, '--w': winner?.color }}
              disabled={k.used || !mayPick}
              onClick={() => act.game('pick', { c: ci, r: ri })}
              aria-label={`${cat.title} für ${k.value}`}
            >
              {k.used ? (winner ? <span class="tile-won" title={winner.name} /> : <span class="tile-none" />) : <span class="tile-val">{k.value}</span>}
              {mod && k.dd && !k.used && <span class="tile-dd" title="Risiko-Feld (nur du siehst das)"><Icon name="bolt" size={13} /></span>}
            </button>
          );
        }))}
      </div>
    </div>
  );
}

// ---------- clue ----------

function BuzzArea() {
  const g = S.game;
  const cur = g.cur;
  const role = S.you.role;
  const [, force] = useState(0);
  const early = S.buzzEarly && Date.now() - S.buzzEarly < 600;
  useEffect(() => {
    if (!early) return undefined;
    const id = setTimeout(() => force((x) => x + 1), 620);
    return () => clearTimeout(id);
  }, [S.buzzEarly]);

  if (g.phase === 'answering' || g.phase === 'dd_answer') {
    const who = member(cur.answerers[0]);
    const ent = who ? entityOfPlayer(who.id) : null;
    const me = who?.id === S.conn.id;
    const mates = g.phase === 'dd_answer' ? cur.answerers.slice(1).map(member).filter(Boolean) : [];
    if (cur.teamAnswer) {
      // the team that picked the clue answers it together
      const answerEnt = entity(cur.answerEnt);
      const members = cur.answerers.map(member).filter(Boolean);
      const mineTeam = S.you.entity === cur.answerEnt && S.you.role === 'player';
      return (
        <div class={`answering ${mineTeam ? 'me' : ''}`}>
          <div class="answering-cams">{members.map((m) => <CamTile key={m.id} m={m} big={members.length === 1} />)}</div>
          <div class="answering-text">
            <span class="label">{answerEnt?.kind === 'team' ? 'Das Team antwortet' : 'Antwort'}</span>
            <strong>{mineTeam ? (answerEnt?.kind === 'team' ? 'Ihr antwortet!' : 'Du antwortest!') : `${answerEnt?.name ?? '…'} antwortet`}</strong>
            {answerEnt?.kind === 'team' && <span class="muted">{members.map((m) => m.name).join(', ')}</span>}
            <AnswerClock deadline={cur.answerDeadline} />
          </div>
        </div>
      );
    }
    return (
      <div class={`answering ${me ? 'me' : ''}`}>
        {who && <CamTile m={who} big />}
        <div class="answering-text">
          <span class="label">{g.phase === 'dd_answer' ? `Risiko · Einsatz ${fmtScore(cur.wager)}` : cur.attempts.length && g.answerMode === 'chooser' ? 'Geklaut' : 'Gebuzzert'}</span>
          <strong>{me ? 'Du antwortest!' : `${who?.name ?? '…'} antwortet`}</strong>
          {ent?.kind === 'team' && <span class="muted">für {ent.name}{mates.length ? ` · mit ${mates.map((m) => m.name).join(', ')}` : ''}</span>}
          <AnswerClock deadline={cur.answerDeadline} />
        </div>
      </div>
    );
  }

  if (g.phase === 'clue' && cur.turnEnt) {
    const turn = entity(cur.turnEnt);
    const mineTurn = role === 'player' && S.you.entity === cur.turnEnt;
    return (
      <div class="buzz-area">
        <p class={`stage-note turn ${mineTurn ? 'mine' : ''}`}>
          {isMod()
            ? `${turn?.name ?? 'Das Team'} antwortet gleich. Lies die Frage vor und gib dann die Antwort frei.`
            : mineTurn
              ? (turn?.kind === 'team' ? 'Ihr antwortet gleich. Hört gut zu.' : 'Du antwortest gleich. Hör gut zu.')
              : `${turn?.name ?? 'Das Team'} antwortet gleich. Der Moderator liest vor.`}
        </p>
      </div>
    );
  }

  if (g.phase === 'clue') {
    return (
      <div class="buzz-area">
        {role === 'player' ? (
          <button type="button" class={`buzzer closed ${early ? 'early' : ''}`} onClick={act.buzz}>
            <span class="buzzer-main">{early ? 'Zu früh!' : 'Gleich …'}</span>
            <span class="buzzer-sub">{early ? 'Kurz gesperrt' : 'Der Moderator liest vor'}</span>
          </button>
        ) : (
          <p class="stage-note">{isMod() ? 'Lies die Frage vor und gib dann die Buzzer frei.' : 'Der Moderator liest vor.'}</p>
        )}
      </div>
    );
  }

  if (g.phase === 'buzz_open') {
    const locked = role === 'player' && (cur.lockedEnt.includes(S.you.entity) || cur.lockedPl.includes(S.you.id));
    return (
      <div class="buzz-area">
        <TimerBar deadline={g.deadline} total={S.lobby.settings.buzzTime} paused={g.paused} />
        {role === 'player' ? (
          locked ? (
            <div class="buzzer locked"><span class="buzzer-main">Gesperrt</span><span class="buzzer-sub">{g.answerMode === 'chooser' && cur.attempts.some((a) => a.ent === S.you.entity) ? 'Ihr hattet eure Antwort' : 'Für diese Frage bist du raus'}</span></div>
          ) : (
            <button type="button" class="buzzer open" onClick={act.buzz}>
              <span class="buzzer-main">{g.answerMode === 'chooser' ? 'KLAUEN' : 'BUZZER'}</span>
              <span class="buzzer-sub">{keyLabel(S.settings.keys.buzz)} oder klicken</span>
            </button>
          )
        ) : (
          <p class="stage-note live"><span class="pulse" />{g.answerMode === 'chooser' ? 'Die anderen dürfen klauen' : 'Buzzer sind offen'}</p>
        )}
        {cur.attempts.length > 0 && <p class="attempts">Schon falsch: {cur.attempts.map((a) => entity(a.ent)?.name ?? member(a.id)?.name ?? '?').join(', ')}</p>}
      </div>
    );
  }
  return null;
}

function AnswerClock({ deadline }) {
  const { left, active } = useCountdown(deadline, S.lobby.settings.answerTime);
  if (!active) return null;
  return <span class={`answer-clock ${left < 3 ? 'low' : ''}`}>{Math.ceil(left)} s</span>;
}

function WagerBox({ max, onSubmit, min = 100, label }) {
  const [v, setV] = useState(String(Math.min(max, Math.max(min, 500))));
  const n = Math.min(max, Math.max(min, Math.round(Number(v)) || min));
  return (
    <div class="wager">
      <span class="label">{label}</span>
      <div class="wager-row">
        <input type="number" min={min} max={max} step="100" value={v} onInput={(e) => setV(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Enter' && onSubmit(n)} autoFocus />
        <Btn kind="primary" onClick={() => onSubmit(n)}>Setzen</Btn>
      </div>
      <div class="wager-quick">
        {[...new Set([min, Math.round(max / 4 / 100) * 100, Math.round(max / 2 / 100) * 100, max])].filter((x) => x >= min && x <= max).map((x) => (
          <button type="button" key={x} onClick={() => setV(String(x))}>{x === max ? `Alles (${fmtScore(x)})` : fmtScore(x)}</button>
        ))}
      </div>
    </div>
  );
}

function DailyDouble() {
  const g = S.game;
  const cur = g.cur;
  const ent = entity(cur.ddEnt);
  const captain = ent?.captainId === S.conn.id && S.you.role === 'player';
  const mine = S.you.entity === cur.ddEnt;
  return (
    <div class="dd">
      <div class="dd-splash"><Icon name="bolt" size={34} /><span>Risiko!</span></div>
      <p class="dd-who"><strong style={{ color: ent?.color }}>{ent?.name}</strong> spielt dieses Feld allein und setzt bis zu {fmtScore(cur.wagerMax)} Punkte.</p>
      <p class="muted">{cur.category} · {cur.value}</p>
      {captain || isMod() ? (
        <WagerBox max={cur.wagerMax} label={isMod() && !captain ? `Einsatz für ${ent?.name} eintragen` : 'Dein Einsatz'} onSubmit={(amount) => act.game('wager', { amount })} />
      ) : (
        <p class="stage-note"><span class="pulse" />{mine ? `Euer Kapitän ${member(ent?.captainId)?.name ?? ''} setzt.` : 'Der Einsatz wird gewählt …'}</p>
      )}
    </div>
  );
}

/** Plays the clip of a song question for everyone as soon as the clue opens. */
function Sound({ snd }) {
  const ref = useRef(null);
  const [st, setSt] = useState('loading'); // loading | playing | ended | blocked | error
  const src = audioUrl(snd);
  const play = () => {
    const a = ref.current;
    if (!a) return;
    a.volume = Math.min(1, Math.max(0, (S.settings.musicVolume ?? 70) / 100));
    setSt('loading');
    a.currentTime = 0;
    const p = a.play();
    if (p?.catch) p.catch((e) => setSt(e?.name === 'NotAllowedError' ? 'blocked' : 'error'));
  };
  useEffect(play, [src]);
  const text = { loading: 'Ton wird geladen …', playing: 'Hört genau hin', ended: 'Ausschnitt zu Ende', blocked: 'Der Browser wartet auf einen Klick', error: 'Ton nicht verfügbar. Der Moderator kann die Frage zurücklegen.' }[st];
  return (
    <div class={`snd snd-${st}`}>
      <audio ref={ref} src={src} preload="auto" onPlaying={() => setSt('playing')} onEnded={() => setSt('ended')} onError={() => setSt('error')} />
      <span class="snd-bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      <span class="snd-text">{text}</span>
      <Btn size="sm" onClick={play}>{st === 'blocked' ? 'Abspielen' : 'Nochmal hören'}</Btn>
    </div>
  );
}

/** Typed answers: whoever may answer types it, the moderator reads it and judges. */
function TypedAnswer() {
  const g = S.game;
  const cur = g.cur;
  const me = S.you;
  const mayAnswer = me.role === 'player' && cur.answerers.includes(me.id);
  const [text, setText] = useState('');
  const send = (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    act.game('answer', { text: t });
  };
  const sent = cur.typed?.text;
  if (mayAnswer) {
    return (
      <form class="typed" onSubmit={send}>
        <label class="label" for="typed-answer">{entity(cur.answerEnt)?.members?.length > 1 ? 'Eure Antwort' : 'Deine Antwort'}</label>
        <div class="typed-row">
          <input id="typed-answer" value={text} maxLength={200} autoFocus autoComplete="off" placeholder="Antwort eintippen" onInput={(e) => setText(e.currentTarget.value)} />
          <Btn kind="primary" type="submit" disabled={!text.trim()}>{sent ? 'Ändern' : 'Abschicken'}</Btn>
        </div>
        {sent && <small class="muted">Abgeschickt: „{sent}“. Der Moderator bewertet gleich.</small>}
      </form>
    );
  }
  return (
    <p class="typed-status">
      {isMod() && sent ? <>Getippt: <strong>{sent}</strong></> : cur.typedSent ? 'Die Antwort ist eingegangen.' : 'Die Antwort wird getippt …'}
    </p>
  );
}

function Clue() {
  const g = S.game;
  const cur = g.cur;
  if (g.phase === 'dd_wager') return <div class="clue-stage"><DailyDouble /></div>;
  const reveal = g.phase === 'reveal';
  const winner = reveal && cur.winnerEnt ? entity(cur.winnerEnt) : null;
  const winnerPlayer = cur.winner ? member(cur.winner) : null;
  const lastWrong = reveal && !winner && cur.attempts.length ? cur.attempts[cur.attempts.length - 1] : null;
  return (
    <div class={`clue-stage phase-${g.phase}`}>
      <header class="clue-head">
        <span class="clue-cat">{cur.category}</span>
        <span class="clue-val">{cur.dd ? <><Icon name="bolt" size={16} /> {fmtScore(cur.wager)}</> : cur.value}</span>
      </header>
      <div class={`clue-card ${textSize(cur.q, !!cur.img)}`}>
        {cur.img && <img class="clue-img" src={imageSrc(cur.img)} alt="" />}
        {cur.snd && <Sound snd={cur.snd} />}
        {cur.q && <p class="clue-text">{cur.q}</p>}
        {S.lobby.settings.typedAnswers && (g.phase === 'answering' || g.phase === 'dd_answer') && <TypedAnswer key={`${cur.c}-${cur.r}-${cur.attempts.length}`} />}
        {reveal && cur.attempts.some((a) => a.text) && (
          <ul class="attempt-list">
            {cur.attempts.filter((a) => a.text).map((a, i) => <li key={i} class={a.correct ? 'ok' : 'bad'}><strong>{entName(a.ent)}</strong> tippte „{a.text}“ <span>{a.correct ? '✓' : '✗'}</span></li>)}
          </ul>
        )}
        {reveal && (
          <div class="clue-answer">
            <span class="label">Antwort</span>
            <strong>{cur.a}</strong>
          </div>
        )}
        {reveal && cur.lifeLost && <p class="life-lost">{entName(cur.lifeLost)} verliert ein Leben <span class="hearts-one">♥</span></p>}
      </div>
      {reveal ? (
        <div class={`result ${winner ? 'good' : 'none'}`}>
          {winner ? (
            <>
              <Icon name="check" size={22} />
              <span><strong style={{ color: winner.color }}>{winnerPlayer && winner.kind === 'team' ? `${winnerPlayer.name} (${winner.name})` : winner.name}</strong> holt {fmtScore(cur.dd ? cur.wager : cur.value)} Punkte.</span>
            </>
          ) : (
            <>
              <Icon name="x" size={22} />
              <span>{lastWrong && cur.dd ? `${entName(lastWrong.ent)} verliert ${fmtScore(cur.wager)} Punkte.` : 'Niemand holt die Punkte.'}</span>
            </>
          )}
        </div>
      ) : (
        <BuzzArea />
      )}
    </div>
  );
}

// ---------- round end, final, end ----------

/** Hearts for the lives style, empty ones greyed out. */
function Hearts({ ent }) {
  const g = S.game;
  if (!g.lives) return null;
  const left = g.lives[ent] ?? 0;
  const max = Math.max(S.lobby.settings.lives ?? 2, left);
  return <span class="hearts" aria-label={`${left} Leben`}>{Array.from({ length: max }, (_, i) => <i key={i} class={i < left ? 'on' : ''}>♥</i>)}</span>;
}

/** All teams and players, best first. With "Der Dümmste fliegt" the ones who left come last, latest exit first. */
function rankedEntities() {
  const g = S.game;
  const all = S.lobby.entities.map((e) => ({ e, score: g.scores[e.id] ?? 0, out: isOut(e.id) }));
  const byScore = (a, b) => b.score - a.score;
  const lives = (x) => g.lives?.[x.e.id] ?? 0;
  const staying = all.filter((x) => !x.out).sort((a, b) => (g.lives ? lives(b) - lives(a) : 0) || byScore(a, b));
  const orderOut = (id) => g.elim.out.indexOf(id);
  const left = all.filter((x) => x.out).sort((a, b) => orderOut(b.e.id) - orderOut(a.e.id));
  return [...staying, ...left];
}

function Ranking({ final }) {
  const g = S.game;
  const list = rankedEntities();
  let rank = 0;
  let prev = null;
  return (
    <ol class={`ranking ${final ? 'final' : ''}`}>
      {list.map(({ e, score, out }, i) => {
        // whoever is still in the game ranks by points, those who left follow, the last one out first
        const key = out ? `out${i}` : score;
        if (key !== prev) rank = i + 1;
        prev = key;
        return (
          <li key={e.id} class={`rank-${rank} ${S.you.entity === e.id ? 'mine' : ''} ${out ? 'out' : ''}`} style={{ '--c': e.color, '--i': i }}>
            <span class="rank-no">{rank}</span>
            <span class="rank-name">
              <strong>{e.name}</strong>
              {e.kind === 'team' && <small>{e.members.map((id) => member(id)?.name).filter(Boolean).join(', ')}</small>}
            </span>
            {!out && <Hearts ent={e.id} />}
            {out && <span class="rank-out">raus</span>}
            <span class={`rank-score ${score < 0 ? 'neg' : ''}`}>{fmtScore(score)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Vote() {
  const g = S.game;
  const v = g.vote;
  const myEnt = S.you.role === 'player' ? S.you.entity : null;
  const canVote = !!myEnt && !isOut(myEnt) && v.eligible.includes(S.you.id);
  const options = S.lobby.entities.filter((e) => !isOut(e.id) && e.id !== myEnt);
  const tally = (ent) => {
    const mine = v.log.filter((x) => x.ent === ent);
    return { right: mine.filter((x) => x.correct).length, all: mine.length };
  };
  return (
    <div class="interlude vote">
      <span class="label">Runde {g.elim.round} ist vorbei</span>
      <h2>Wer war der Dümmste?</h2>
      <p class="muted">
        {canVote
          ? `Stimme für einen anderen. Wer die meisten Stimmen hat, verliert ein Leben.${v.mine ? ' Du kannst deine Stimme noch ändern.' : ''}`
          : isMod() ? 'Die Spieler stimmen ab. Wenn alle fertig sind, wertest du aus.' : 'Die Spieler stimmen gerade ab.'}
      </p>
      <ul class="vote-list">
        {options.map((e) => {
          const t = tally(e.id);
          return (
            <li key={e.id}>
              <button type="button" class={`vote-opt ${v.mine === e.id ? 'on' : ''}`} style={{ '--c': e.color }} disabled={!canVote} aria-pressed={v.mine === e.id} onClick={() => act.game('vote', { ent: e.id })}>
                <strong>{e.name}</strong>
                <small>{t.right} von {t.all} richtig</small>
                <Hearts ent={e.id} />
              </button>
            </li>
          );
        })}
        {!options.length && <li class="muted">Es gibt niemanden, für den du stimmen kannst.</li>}
      </ul>
      <p class="muted">{v.voted.length} von {v.eligible.length} haben abgestimmt.</p>
      {!!v.log.length && (
        <details class="vote-log">
          <summary>Die Fragen dieser Runde</summary>
          <ol>
            {v.log.map((x, i) => (
              <li key={i} class={x.correct ? 'ok' : 'bad'}>
                <span class="who">{entName(x.ent)}</span> <span class="what">{x.q}</span>
                <span class="ans">Antwort: {x.a}{x.text ? ` · gegeben: ${x.text}` : ''}</span>
                <span class="mark">{x.correct ? '✓' : '✗'}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function Elim() {
  const g = S.game;
  const last = g.elim.last;
  const victim = last?.victim ? entity(last.victim) : null;
  const tie = (last?.tie ?? []).map((id) => entity(id)?.name).filter(Boolean);
  const left = S.lobby.entities.filter((e) => !isOut(e.id)).length;
  const livesStyle = g.elim.style !== 'points';
  const nameList = (ids) => (ids ?? []).map((id) => entity(id)?.name).filter(Boolean).join(' und ');
  if (last?.style === 'vote') {
    const rows = Object.entries(last.counts ?? {}).sort((a, b) => b[1] - a[1]);
    const votersOf = (ent) => Object.entries(last.cast ?? {}).filter(([, e]) => e === ent).map(([pid]) => member(pid)?.name).filter(Boolean).join(', ');
    return (
      <div class="interlude elim">
        <span class="label">Abstimmung nach Runde {last.round}</span>
        <h2>{last.losers.length ? `${nameList(last.losers)} ${last.losers.length > 1 ? 'verlieren' : 'verliert'} ein Leben` : 'Keine Stimmen, niemand verliert ein Leben'}</h2>
        {last.draw && <p class="muted">Gleich viele Stimmen und gleich viele Punkte, deshalb trifft es alle.</p>}
        {!!rows.length && (
          <ul class="vote-result">
            {rows.map(([ent, n]) => (
              <li key={ent} class={last.losers.includes(ent) ? 'lost' : ''} style={{ '--c': entity(ent)?.color }}>
                <strong>{entity(ent)?.name}</strong>
                <span>{n} {n === 1 ? 'Stimme' : 'Stimmen'}</span>
                <small>{votersOf(ent)}</small>
              </li>
            ))}
          </ul>
        )}
        {!!last.out?.length && <p class="out-note">{nameList(last.out)} {last.out.length > 1 ? 'sind' : 'ist'} raus.</p>}
        <Ranking />
        {!isMod() && <p class="stage-note"><span class="pulse" />Der Moderator macht gleich weiter.</p>}
      </div>
    );
  }
  return (
    <div class="interlude elim">
      {livesStyle && last?.out?.length ? (
        <>
          <span class="label">Keine Leben mehr</span>
          <h2>{last.out.map((id) => entity(id)?.name).filter(Boolean).join(' und ')} {last.out.length > 1 ? 'sind' : 'ist'} raus</h2>
          <p class="muted">{left > 1 ? `Es bleiben ${left}.` : 'Es bleibt nur noch einer.'}</p>
        </>
      ) : livesStyle ? (
        <>
          <span class="label">Runde {last?.round} geschafft</span>
          <h2>Jeder hatte seine {g.elim.perRound} Fragen</h2>
          <p class="muted">Gleich geht es mit Runde {(last?.round ?? 0) + 1} weiter, wieder der Reihe nach.</p>
        </>
      ) : victim ? (
        <>
          <span class="label">Der Dümmste fliegt</span>
          <h2 style={{ color: victim.color }}>{victim.name} scheidet aus</h2>
          {victim.kind === 'team' && <p class="muted">{victim.members.map((id) => member(id)?.name).filter(Boolean).join(', ')}</p>}
          <p class="muted">{fmtScore(g.scores[victim.id] ?? 0)} Punkte. {left > 1 ? `Es bleiben ${left}.` : 'Es bleibt nur noch einer.'}</p>
        </>
      ) : (
        <>
          <span class="label">Gleichstand</span>
          <h2>Diesmal fliegt niemand</h2>
          <p class="muted">{tie.join(' und ')} sind gleich schlecht. Nach der nächsten Frage wird noch einmal entschieden.</p>
        </>
      )}
      <Ranking />
      {!isMod() && <p class="stage-note"><span class="pulse" />Der Moderator macht gleich weiter.</p>}
    </div>
  );
}

function RoundEnd() {
  const g = S.game;
  const last = g.round + 1 >= g.roundCount;
  return (
    <div class="interlude">
      <span class="label">Runde {g.round + 1} ist vorbei</span>
      <h2>{last ? (g.hasFinal ? 'Gleich kommt das Finale' : 'Das war die letzte Runde') : 'Zwischenstand'}</h2>
      <Ranking />
      {!isMod() && <p class="stage-note"><span class="pulse" />Der Moderator macht gleich weiter.</p>}
    </div>
  );
}

function FinalStage() {
  const g = S.game;
  const f = g.fin;
  const mod = isMod();
  const myEnt = S.you.role === 'player' ? S.you.entity : null;
  const eligible = myEnt && f.eligible.includes(myEnt);
  const [answer, setAnswer] = useState('');
  const [sent, setSent] = useState(false);

  if (g.phase === 'final_wager') {
    const done = f.myWager !== null;
    return (
      <div class="clue-stage final">
        <header class="clue-head"><span class="clue-cat">Finale</span><span class="clue-val">{f.wagered.length}/{f.eligible.length} gesetzt</span></header>
        <div class="clue-card sz-l">
          <span class="label">Kategorie</span>
          <p class="clue-text">{f.category}</p>
        </div>
        {eligible ? (
          done ? (
            <p class="stage-note">Dein Einsatz: <strong>{fmtScore(f.myWager)}</strong>. Du kannst ihn noch ändern, bis der Moderator die Frage zeigt.</p>
          ) : null
        ) : (
          <p class="stage-note"><span class="pulse" />Die Spieler setzen geheim.</p>
        )}
        {eligible && <WagerBox min={0} max={f.max[myEnt]} label={entity(myEnt)?.kind === 'team' ? 'Einsatz eures Teams (geheim)' : 'Dein geheimer Einsatz'} onSubmit={(amount) => act.game('finalWager', { amount })} />}
      </div>
    );
  }

  if (g.phase === 'final_clue') {
    const submitted = f.myAnswer !== null;
    return (
      <div class="clue-stage final">
        <header class="clue-head"><span class="clue-cat">Finale · {f.category}</span><span class="clue-val">{f.answered.length}/{f.eligible.length} abgegeben</span></header>
        <div class={`clue-card ${textSize(f.q, !!f.img)}`}>
          {f.img && <img class="clue-img" src={imageSrc(f.img)} alt="" />}
          <p class="clue-text">{f.q}</p>
        </div>
        <TimerBar deadline={g.deadline} total={S.lobby.settings.finalTime} paused={g.paused} />
        {eligible ? (
          <div class="final-answer">
            <span class="label">Antwort eintippen, nicht laut sagen!</span>
            <div class="wager-row">
              <input
                value={answer}
                maxLength={200}
                placeholder={submitted ? f.myAnswer : 'Deine Antwort'}
                onInput={(e) => {
                  setAnswer(e.currentTarget.value);
                  setSent(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && answer.trim()) {
                    act.game('finalAnswer', { text: answer.trim() });
                    setSent(true);
                  }
                }}
                autoFocus
              />
              <Btn
                kind="primary"
                disabled={!answer.trim()}
                onClick={() => {
                  act.game('finalAnswer', { text: answer.trim() });
                  setSent(true);
                }}
              >
                {submitted ? 'Ändern' : 'Abgeben'}
              </Btn>
            </div>
            {submitted && <small class="muted">{sent ? 'Abgegeben' : 'Zuletzt abgegeben'}: „{f.myAnswer}“</small>}
          </div>
        ) : (
          <p class="stage-note"><span class="pulse" />Die Spieler tippen ihre Antwort.</p>
        )}
      </div>
    );
  }

  // final_reveal
  const cur = f.current;
  const ent = cur ? entity(cur.ent) : null;
  return (
    <div class="clue-stage final">
      <header class="clue-head"><span class="clue-cat">Finale · {f.category}</span><span class="clue-val">{f.idx}/{f.order.length}</span></header>
      <div class="clue-card sz-s"><p class="clue-text">{f.q}</p></div>
      <div class="final-reveal">
        {f.order.map((id, i) => {
          const res = f.results[id];
          const e = entity(id);
          const active = i === f.idx;
          return (
            <div key={id} class={`final-row ${res ? (res.correct ? 'good' : 'bad') : ''} ${active ? 'active' : ''}`} style={{ '--c': e?.color }}>
              <strong>{e?.name ?? '?'}</strong>
              <span class="final-ans">{res ? (res.answer || 'keine Antwort') : active ? (cur.answer || 'keine Antwort') : '…'}</span>
              <span class="final-delta">{res ? `${res.correct ? '+' : '−'}${fmtScore(res.wager)}` : ''}</span>
            </div>
          );
        })}
      </div>
      {!mod && ent && <p class="stage-note"><span class="pulse" />Der Moderator bewertet die Antwort von {ent.name}.</p>}
    </div>
  );
}

function Ended() {
  const g = S.game;
  const stats = Object.entries(g.stats).map(([id, st]) => ({ m: member(id), ...st })).filter((x) => x.m);
  const best = stats.slice().sort((a, b) => b.correct - a.correct)[0];
  const fastest = stats.slice().sort((a, b) => b.buzzes - a.buzzes)[0];
  return (
    <div class="interlude ended">
      <span class="label">Endstand</span>
      <h2>{(() => {
        const lifeOf = (id) => (g.lives ? g.lives[id] ?? 0 : 0);
        const top = S.lobby.entities.filter((e) => !isOut(e.id)).map((e) => ({ e, s: g.scores[e.id] ?? 0, l: lifeOf(e.id) })).sort((a, b) => b.l - a.l || b.s - a.s);
        if (!top.length) return 'Spiel beendet';
        const tie = top.filter((x) => x.s === top[0].s && x.l === top[0].l);
        if (g.elim && top.length === 1) return `${top[0].e.name} bleibt übrig und gewinnt`;
        return tie.length > 1 ? 'Unentschieden an der Spitze' : `${top[0].e.name} gewinnt`;
      })()}</h2>
      <Ranking final />
      <div class="awards">
        {best && best.correct > 0 && <div class="award"><span class="label">Meiste richtige Antworten</span><strong>{best.m.name}</strong><small>{best.correct} richtig, {best.wrong} falsch</small></div>}
        {fastest && fastest.buzzes > 0 && <div class="award"><span class="label">Schnellster Finger</span><strong>{fastest.m.name}</strong><small>{fastest.buzzes}-mal zuerst gebuzzert</small></div>}
        {g.fin?.a && <div class="award"><span class="label">Antwort im Finale</span><strong>{g.fin.a}</strong></div>}
      </div>
      {!isMod() && <p class="stage-note">Der Moderator kann eine neue Runde starten.</p>}
    </div>
  );
}

export function Stage() {
  const g = S.game;
  let content;
  if (g.phase === 'board') content = <Board />;
  else if (g.phase === 'round_end') content = <RoundEnd />;
  else if (g.phase === 'elim') content = <Elim />;
  else if (g.phase === 'vote') content = <Vote />;
  else if (g.phase === 'ended') content = <Ended />;
  else if (g.phase.startsWith('final')) content = <FinalStage />;
  else content = <Clue />;
  return (
    <div class="stage">
      {content}
      {g.paused && (
        <div class="paused"><Icon name="pause" size={30} /><strong>Pause</strong><span>{member(S.lobby.modId)?.connected ? 'Der Moderator hat das Spiel angehalten.' : 'Der Moderator ist getrennt. Es geht weiter, sobald er zurück ist.'}</span></div>
      )}
    </div>
  );
}

// ---------- moderator panel ----------

function Scores() {
  const g = S.game;
  const [step, setStep] = useState(100);
  return (
    <div class="mod-scores">
      <div class="toolbar">
        <span class="label">Schrittweite</span>
        <Seg value={step} onChange={setStep} options={[100, 200, 500, 1000].map((n) => ({ value: n, label: String(n) }))} />
      </div>
      <ul>
        {S.lobby.entities.map((e) => (
          <li key={e.id} style={{ '--c': e.color }}>
            <span class="team-dot" />
            <span class="grow">{e.name}{isOut(e.id) ? ' (raus)' : ''}</span>
            {g.lives && !isOut(e.id) && (
              <span class="lives-adjust">
                <Btn size="sm" icon="minus" onClick={() => act.game('adjustLives', { ent: e.id, delta: -1 })} aria-label="Ein Leben abziehen" />
                <Hearts ent={e.id} />
                <Btn size="sm" icon="plus" onClick={() => act.game('adjustLives', { ent: e.id, delta: 1 })} aria-label="Ein Leben geben" />
              </span>
            )}
            <Btn size="sm" icon="minus" onClick={() => act.game('adjust', { ent: e.id, delta: -step })} aria-label="Punkte abziehen" />
            <span class={`mono ${(g.scores[e.id] ?? 0) < 0 ? 'neg' : ''}`}>{fmtScore(g.scores[e.id] ?? 0)}</span>
            <Btn size="sm" icon="plus" onClick={() => act.game('adjust', { ent: e.id, delta: step })} aria-label="Punkte geben" />
            <Btn size="sm" kind={g.chooser === e.id ? 'primary' : 'ghost'} disabled={isOut(e.id)} onClick={() => act.game('setChooser', { ent: e.id })} title="Darf als Nächstes wählen">wählt</Btn>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ModControls() {
  const g = S.game;
  const cur = g.cur;
  const f = g.fin;

  useEffect(() => {
    const onKey = (ev) => {
      const el = ev.target;
      if (ev.repeat || S.modal || (el instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      const p = S.game?.phase;
      if (!p) return;
      const k = ev.code;
      if ((p === 'answering' || p === 'dd_answer') && k === 'KeyR') act.game('judge', { correct: true });
      else if ((p === 'answering' || p === 'dd_answer') && k === 'KeyF') act.game('judge', { correct: false });
      else if (p === 'final_reveal' && k === 'KeyR') act.game('finalJudge', { correct: true });
      else if (p === 'final_reveal' && k === 'KeyF') act.game('finalJudge', { correct: false });
      else if (p === 'clue' && k === 'KeyB') act.game('openBuzz');
      else if ((p === 'reveal' || p === 'round_end' || p === 'elim') && (k === 'KeyN' || k === 'Enter')) act.game('next');
      else if (p === 'vote' && (k === 'KeyN' || k === 'Enter')) act.game('closeVote');
      else if ((p === 'clue' || p === 'buzz_open' || p === 'answering' || p === 'dd_answer') && k === 'KeyA') act.game('reveal');
      else return;
      ev.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const answerBox = (a, note) => (
    <div class="mod-answer">
      <span class="label">Richtige Antwort</span>
      <strong>{a}</strong>
      {note && <small>{note}</small>}
    </div>
  );

  if (g.phase === 'board') {
    return (
      <div class="mod-now">
        <p class="mod-hint">Wartet auf die Auswahl. Du kannst auch selbst ein Feld anklicken.</p>
        <Btn icon="right" onClick={() => act.game('endRound')}>Runde vorzeitig beenden</Btn>
      </div>
    );
  }
  if (g.phase === 'round_end') {
    const last = g.round + 1 >= g.roundCount;
    return (
      <div class="mod-now">
        <Btn kind="primary" size="lg" icon="right" onClick={() => act.game('next')}>{last ? (g.hasFinal ? 'Finale starten' : 'Endstand zeigen') : `Runde ${g.round + 2} starten`}<kbd>N</kbd></Btn>
      </div>
    );
  }
  if (g.phase === 'vote') {
    const v = g.vote;
    return (
      <div class="mod-now">
        <p class="mod-hint live"><span class="pulse" />{v.voted.length} von {v.eligible.length} haben abgestimmt.</p>
        <Btn kind="primary" size="lg" icon="check" onClick={() => act.game('closeVote')}>Abstimmung auswerten<kbd>N</kbd></Btn>
        <small class="muted">Wer noch nicht abgestimmt hat, zählt nicht mit.</small>
      </div>
    );
  }
  if (g.phase === 'elim') {
    const lastElim = g.elim.last;
    const v = lastElim?.victim ? entName(lastElim.victim) : null;
    const text = g.elim.style !== 'points'
      ? (lastElim?.style === 'vote' ? (lastElim.losers?.length ? `${lastElim.losers.map(entName).join(' und ')} verliert ein Leben.` : 'Niemand hat Stimmen bekommen.') + (lastElim.out?.length ? ` ${lastElim.out.map(entName).join(' und ')} ist raus.` : '') : lastElim?.out?.length ? `${lastElim.out.map(entName).join(' und ')} hat keine Leben mehr und ist raus.` : `Runde ${lastElim?.round} ist geschafft.`)
      : (v ? `${v} scheidet aus.` : 'Gleichstand: diesmal fliegt niemand.');
    return (
      <div class="mod-now">
        <p class="mod-hint">{text}</p>
        <Btn kind="primary" size="lg" icon="right" onClick={() => act.game('next')}>Weiter<kbd>N</kbd></Btn>
      </div>
    );
  }
  if (g.phase === 'ended') {
    return (
      <div class="mod-now">
        {S.lobby.settings.anticheat && <Btn icon="shield" onClick={() => openModal({ type: 'aclog' })}>Anti-Cheat-Protokoll ansehen</Btn>}
        <Btn kind="primary" size="lg" icon="refresh" onClick={act.backToLobby}>Zurück zur Lobby</Btn>
      </div>
    );
  }
  if (g.phase === 'final_wager') {
    return (
      <div class="mod-now">
        {answerBox(f.a, f.note)}
        <p class="mod-hint">Frage: {f.q}</p>
        <ul class="mod-list">
          {f.eligible.map((id) => <li key={id}><span class="grow">{entName(id)}</span><span class="mono">{id in f.wagers ? fmtScore(f.wagers[id]) : 'setzt noch …'}</span></li>)}
        </ul>
        <Btn kind="primary" size="lg" icon="right" onClick={() => act.game('finalAdvance')}>Frage zeigen</Btn>
        <small class="muted">Wer bis dahin nichts gesetzt hat, spielt mit Einsatz 0.</small>
      </div>
    );
  }
  if (g.phase === 'final_clue') {
    return (
      <div class="mod-now">
        {answerBox(f.a, f.note)}
        <ul class="mod-list">
          {f.eligible.map((id) => <li key={id}><span class="grow">{entName(id)}</span><span>{f.answers[id] ?? <em class="muted">tippt …</em>}</span></li>)}
        </ul>
        <Btn kind="primary" size="lg" icon="right" onClick={() => act.game('finalAdvance')}>Antworten auflösen</Btn>
      </div>
    );
  }
  if (g.phase === 'final_reveal') {
    const c = f.current;
    return (
      <div class="mod-now">
        {answerBox(f.a, f.note)}
        {c && (
          <>
            <div class="mod-who"><span class="label">Antwort von {entName(c.ent)} · Einsatz {fmtScore(f.wagers[c.ent] ?? 0)}</span><strong>{c.answer || 'keine Antwort'}</strong></div>
            <div class="judge">
              <Btn kind="good" size="lg" icon="check" onClick={() => act.game('finalJudge', { correct: true })}>Richtig<kbd>R</kbd></Btn>
              <Btn kind="bad" size="lg" icon="x" onClick={() => act.game('finalJudge', { correct: false })}>Falsch<kbd>F</kbd></Btn>
            </div>
          </>
        )}
      </div>
    );
  }

  // clue phases
  const who = cur.answerers?.[0] ? member(cur.answerers[0]) : null;
  return (
    <div class="mod-now">
      {answerBox(cur.a, cur.note)}
      {g.phase === 'dd_wager' && <p class="mod-hint">Risiko-Feld: {entName(cur.ddEnt)} setzt gerade. Frage: {cur.q || '(Bild)'}</p>}
      {g.phase === 'clue' && cur.turnEnt && <p class="mod-hint">{entName(cur.turnEnt)} hat das Feld gewählt und antwortet.</p>}
      {g.phase === 'clue' && <Btn kind="primary" size="lg" icon="bolt" onClick={() => act.game('openBuzz')}>{cur.turnEnt ? 'Antwort freigeben' : 'Buzzer freigeben'}<kbd>B</kbd></Btn>}
      {g.phase === 'buzz_open' && <p class="mod-hint live"><span class="pulse" />{g.answerMode === 'chooser' ? 'Die anderen dürfen klauen' : 'Buzzer offen'}{cur.attempts.length ? ` · schon falsch: ${cur.attempts.map((a) => entity(a.ent)?.name ?? member(a.id)?.name).join(', ')}` : ''}</p>}
      {(g.phase === 'answering' || g.phase === 'dd_answer') && (
        <>
          <div class="mod-who">
            <span class="label">{g.phase === 'dd_answer' ? `Risiko · Einsatz ${fmtScore(cur.wager)}` : cur.teamAnswer ? 'Das wählende Team antwortet' : 'Antwortet jetzt'}</span>
            <strong>{cur.teamAnswer ? entName(cur.answerEnt) : who?.name ?? entName(cur.ddEnt)}</strong>
            {S.lobby.settings.typedAnswers && <div class="mod-typed"><span class="label">Getippte Antwort</span><strong>{cur.typed?.text ?? 'noch nichts abgeschickt'}</strong></div>}
            {cur.teamAnswer && cur.answerers.length > 1 && <small class="muted">{cur.answerers.map((id) => member(id)?.name).filter(Boolean).join(', ')}</small>}
            {cur.buzzOrder.length > 1 && <small class="muted">Danach: {cur.buzzOrder.slice(1).map((b) => `${member(b.id)?.name} +${b.d} ms`).join(', ')}</small>}
          </div>
          <div class="judge">
            <Btn kind="good" size="lg" icon="check" onClick={() => act.game('judge', { correct: true })}>Richtig<kbd>R</kbd></Btn>
            <Btn kind="bad" size="lg" icon="x" onClick={() => act.game('judge', { correct: false })}>Falsch<kbd>F</kbd></Btn>
          </div>
        </>
      )}
      {g.phase === 'reveal' && <Btn kind="primary" size="lg" icon="right" onClick={() => act.game('next')}>Weiter<kbd>N</kbd></Btn>}
      {g.phase !== 'reveal' && (
        <div class="btnrow">
          <Btn icon="eye" onClick={() => act.game('reveal')} title="Antwort zeigen, niemand bekommt Punkte">Auflösen</Btn>
          <Btn icon="undo" onClick={() => act.game('unpick')} title="Frage zurück aufs Board legen">Zurücklegen</Btn>
        </div>
      )}
    </div>
  );
}

export function ModPanel() {
  const [tab, setTab] = useState('control');
  const g = S.game;
  const ac = S.lobby.settings.anticheat;
  useEffect(() => {
    if (tab === 'ac' && S.ac.unseen) {
      S.ac.unseen = 0;
    }
  });
  const tabs = [{ value: 'control', label: 'Steuerung' }, { value: 'scores', label: 'Punkte' }];
  if (ac) tabs.push({ value: 'ac', label: `Anti-Cheat${S.ac.unseen && tab !== 'ac' ? ` (${S.ac.unseen})` : ''}` });
  return (
    <aside class="modpanel">
      <header class="panel-head tabs"><Seg value={tab} onChange={setTab} options={tabs} /></header>
      <div class="panel-body scroll">
        {tab === 'control' && <ModControls />}
        {tab === 'scores' && <Scores />}
        {tab === 'ac' && <AnticheatPanel />}
      </div>
      {g.phase !== 'ended' && (
        <footer class="panel-foot compact">
          <Btn icon="undo" disabled={!g.canUndo} onClick={() => act.game('undo')} title="Letzten Schritt zurücknehmen">Rückgängig</Btn>
          <Btn icon={g.paused ? 'play' : 'pause'} onClick={() => act.game('pause', { on: !g.paused })}>{g.paused ? 'Weiter' : 'Pause'}</Btn>
          <Btn icon="x" kind="danger ghost" onClick={() => openModal({ type: 'confirm', title: 'Spiel beenden?', text: 'Die Runde endet sofort und der aktuelle Stand wird zum Endstand.', yes: 'Beenden', action: () => act.game('end') })}>Beenden</Btn>
        </footer>
      )}
    </aside>
  );
}
