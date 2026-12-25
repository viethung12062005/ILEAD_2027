import { APP_CLOSES, at, breakfastDays, dateLabel, DAYS, dayOf, presence, timeOf } from "../../../shared/conference.ts";
import type { Item } from "../../../shared/types.ts";
import { dayIndex, nowNext, phaseOf, span, START, useNow } from "../lib/time.ts";
import { expose, flag, useApp, variant, waiting } from "../lib/store.ts";
import { unreadOf, useChats } from "../lib/chat.ts";
import { pictureOf } from "../lib/photos.ts";
import { Icon, Link, Offline, Row, Scene, Section } from "../ui.tsx";
import { useEffect } from "react";
import { applyUpdate, useUpdateReady } from "../lib/release.ts";

function Now({ item, t, label }: { item: Item; t: number; label: string }) {
  const on = item.startsAt <= t, done = on ? (t - item.startsAt) / (item.endsAt - item.startsAt) : 0;
  return (
    <Link to={`/session/${item.id}`} className={`now ${on ? "on" : ""}`}>
      <span className="now-label">{label}{!on && dayOf(item.startsAt) === dayOf(t) && `, in ${span(item.startsAt - t)}`}</span>
      <span className="now-title">{item.title}</span>
      <span className="now-place"><Icon n="pin" size={18} />{item.place}</span>
      <span className="now-time">{dayOf(item.startsAt) !== dayOf(t) && `${dateLabel(item.startsAt)}, `}{timeOf(item.startsAt)} to {timeOf(item.endsAt)}{on && `, ${span(item.endsAt - t)} left`}</span>
      {on && <i className="now-line" style={{ transform: `scaleX(${done})` }} />}
      {item.change && <span className="changed">Changed: {item.change.reason}</span>}
    </Link>
  );
}

/* The newest photo of everybody, or an invitation to make the first one. */
function Glimpse({ t }: { t: number }) {
  const news = useApp().boot!.photos, l = news?.latest;
  if (!flag("photos") || !news) return null;
  return <Section title="Moments" end={l && <Link to="/photos" className="text-link">{news.fresh ? `${news.fresh > 99 ? "99+" : news.fresh} new` : "See all"}</Link>}>
    <div className="glimpse"><Link to={l ? "/photos" : "/photos/new"} className="glimpse-photo"><span className="woven" style={{ display: "block" }}><img src={l ? pictureOf(l.id) : "/art/lake-dawn.webp"} alt={l ? `Newest photo, by ${l.name}` : ""} /></span></Link>
      <div className="glimpse-text"><strong>{l ? l.caption || `A moment by ${l.name}` : "Your photo can be the first"}</strong><small>{l ? <>{l.caption && <>{l.name}, </>}{dayOf(l.at) === dayOf(t) ? timeOf(l.at) : dateLabel(l.at)}</> : "Everybody at ILEAD sees it here."}</small><Link to="/photos/new" className="take"><Icon n="camera" size={22} />Take a photo</Link></div></div></Section>;
}

/* My room and my Caravan, with the last line of each. */
function Chats({ t }: { t: number }) {
  const c = useChats(), b = useApp().boot!, list = (b.chats ?? []).flatMap((x) => { const g = b.groups.find((y) => y.id === x.group); return g ? [{ ...x, g }] : []; });
  if (!flag("chat") || !list.length) return null;
  return <Section title="Chats">{list.map(({ g, last, ...x }) => { const n = unreadOf(c, { ...x, last }); return <Link key={g.id} to={`/chat/${encodeURIComponent(g.id)}`} className={`row talk-row ${n ? "waits-me" : ""}`}>
    <i className={`talk-sign ${g.kind}`} aria-hidden="true"><Icon n={g.kind === "room" ? "key" : "today"} /></i>
    <span className="row-main"><span className="row-title">{g.name}</span><span className="row-sub">{last ? <>{last.mine ? "You" : last.name.split(" ").at(-1)}: {last.text}</> : g.kind === "room" ? "Say hello before you meet" : "Say hello to your Caravan"}</span></span>
    <span className="talk-end">{last && <time>{dayOf(last.at) === dayOf(t) ? timeOf(last.at) : dateLabel(last.at).split(" ").slice(0, 2).join(" ")}</time>}{n > 0 && <b className={`badge ${x.muted ? "calm" : ""}`}>{n > 99 ? "99+" : n}<span className="sr"> new</span></b>}</span></Link>; })}</Section>;
}

export function Today() {
  const s = useApp(), b = s.boot!, t = useNow(), phase = phaseOf(t), i = dayIndex(t), day = DAYS[i], { on, next } = nowNext(b.items, t);
  const unread = b.messages.filter((m) => m.unread).length, urgent = b.messages.find((m) => (m.ack ? !m.seen && !waiting(s, `seen:${m.id}`) : m.unread) && (m.urgent || m.ack)), first = b.person.name.split(" ").at(b.person.country ? 0 : -1);
  const [from, to] = presence(b.person), attended = b.person.kind === "night" ? [] : DAYS.filter((d) => d.date >= dayOf(from) && d.date <= dayOf(to));
  const ready = useUpdateReady(), gone = t > to && phase === "live";
  useEffect(() => { document.title = "Today · ILEAD 2027"; }, []);

  const todo: { to: string; title: string; sub: string }[] = [];
  const live = b.lives?.length ? b.lives : b.live ? [b.live] : [];
  if (live.length > 1) todo.push({ to: "/live", title: b.lives?.[0].ballot || "Vote now", sub: `${live.length} votes are open` });
  else if (live[0]) todo.push({ to: "/live", title: live[0].title, sub: live[0].kind === "poll" ? "Vote now" : live[0].kind === "questions" ? "Ask the stage" : "Raise your light with everybody" });
  for (const d of b.breakfast) if (d.state === "open" && !d.choice && !waiting(s, `breakfast:${d.day}`)) todo.push({ to: `/breakfast/${d.day}`, title: `Choose breakfast for ${dateLabel(at(d.day, "07:00"))}`, sub: `Open until ${timeOf(d.closesAt)}` });
  /* Asked when the last daytime session of the day ends, never before 17:00 so the API accepts it. Experiment X1 compares this with 45 minutes later. */
  const askFrom = (d: string) => Math.max(at(d, "17:00"), ...b.items.filter((x) => x.mine && (x.kind === "plenary" || x.kind === "track") && dayOf(x.startsAt) === d).map((x) => x.endsAt));
  const late = variant("X1") === "b" ? 45 * 60_000 : 0;
  if (flag("feedback")) for (const d of [...attended].reverse()) if (t >= askFrom(d.date) + (d.date === dayOf(t) ? late : 0) && t < at(d.date, "17:00") + 2 * 86_400_000 && !b.feedbackSent.includes(d.date) && !waiting(s, `feedback:${d.date}`)) todo.push({ to: `/feedback/${d.date}`, title: `How was ${d.date === dayOf(t) ? "today" : dateLabel(at(d.date, "12:00"))}?`, sub: "Three taps, seen by the OC without your name" });
  if (phase === "live" && dayOf(t) === dayOf(to) && b.person.kind !== "night") todo.unshift({ to: "/check-out", title: "Leave nothing behind", sub: "Your check-out steps" });

  /* Both versions count from the moment the question could appear, or the later one would lose the people who closed the app. */
  const asked = flag("feedback") && phase === "live" && attended.some((d) => d.date === dayOf(t)) && t >= askFrom(dayOf(t));
  useEffect(() => { if (asked) expose("X1"); }, [asked, i]);

  const rest = b.items.filter((x) => x.mine && dayOf(x.startsAt) === day.date && x.startsAt > (next?.startsAt ?? t));
  const nights = breakfastDays(b.person).length;
  return (
    <main className="page today">
      <Scene t={t}>
        <div className="scene-top"><p>{phase === "live" ? `Day ${i + 1}, ${dateLabel(t)}` : phase === "before" ? "27 to 31 January 2027" : "Thank you for walking with us"}</p>
          <Link to="/messages" className="icon-btn bell"><Icon n="bell" /><span className="sr">Messages{unread ? `, ${unread} new` : ""}</span>{unread > 0 && <b>{unread}</b>}</Link></div>
        <h1>{phase === "before" ? <>{span(START - t)} to go, {first}</> : phase === "after" ? "The road goes on" : day.theme}</h1>
      </Scene>
      <Offline />
      {urgent && <Link to="/messages" className="urgent"><strong>{urgent.title}</strong><span>{urgent.body}</span>{urgent.ack && <b>Open and confirm</b>}</Link>}
      {ready && <button className="update" onClick={applyUpdate}><span><strong>A new version is ready</strong>Takes a second. Nothing you wrote is lost.</span><b>Update</b></button>}
      {phase === "after" ? (
        <Section><p className="lead">Your pass and rooms are closed. My Weave stays here until {dateLabel(APP_CLOSES - 1)}, so save your picture before then.</p>
          <Row to="/weave" title="See My Weave" sub="Sessions, people and thoughts from five days" />
          <Row to="/photos/mine" title="Keep your moments" sub="One picture of each day, made from your photos" /><Row to="/photos/albums" title="Albums of the photo team" /></Section>
      ) : gone ? <Section><p className="lead">Your part of the conference has ended. Travel safely.</p><Row to="/weave" title="See My Weave" /></Section> : <>
        <div className="nows">
          {on && <Now item={on} t={t} label="Now" />}
          {next && <Now item={next} t={t} label={phase === "before" ? "First on the road" : "Next"} />}
          {!on && !next && <p className="lead">Nothing more is planned for you.</p>}
        </div>
        {todo.length > 0 && <Section title="For you now">{todo.map((x) => <Row key={x.to} {...x} mark />)}</Section>}
        <Chats t={t} />
        {phase === "live" && <Glimpse t={t} />}
        {phase === "before" ? (
          <Section title="Before you leave">
            <Row to="/guide/packing" title="What to pack" sub="Evenings at Tam Chúc are cold in January" />
            <Row to="/mine" title="Check your details" sub={`${b.person.committee}, ${nights ? `${nights} ${nights === 1 ? "night" : "nights"}` : "evening pass"}`} />
            <Row to="/guide/phone" title="Get your phone ready" sub="Add the app to your home screen and allow news" />
          </Section>
        ) : rest.length > 0 && <Section title="Later today" end={<Link to="/agenda" className="text-link">Full agenda</Link>}>
          <ol className="brief">{rest.map((x) => <li key={x.id}><Link to={`/session/${x.id}`}><time>{timeOf(x.startsAt)}</time><span>{x.title}<small>{x.place}</small></span></Link></li>)}</ol>
        </Section>}
        {b.changes.length > 0 && phase === "live" && <Section title="You said, we did">{b.changes.slice(0, 2).map((c) => <div className="said" key={c.at + c.said}><p>{c.said}</p><p>{c.did}</p></div>)}</Section>}
        {phase === "before" && <Glimpse t={t} />}
      </>}
      {(gone || phase === "after") && <Glimpse t={t} />}
    </main>
  );
}
