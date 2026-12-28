import { useState } from 'react';
import { ArrowRight, Clapperboard, Command, Download, Film, LoaderCircle, Play, Search, ShieldCheck, Sparkles, X, ChevronLeft, Star } from 'lucide-react';

type ProviderSource = { provider: string; value: string };
type SearchItem = { title: string; media_type: string; year?: string | null; poster_url?: string | null; season_count?: number | null; sources: ProviderSource[] };
type SearchPayload = { ok: boolean; results: SearchItem[]; providers_checked: string[]; providers_failed: string[]; message?: string };
type Episode = { season: number; number: number; title?: string | null; overview?: string | null };
type Season = { number: number; episodes: Episode[] };
type MediaDetails = { title: string; media_type: 'movie' | 'series'; year?: string | null; description?: string | null; tagline?: string | null; imdb_rating?: string | null; director?: string | null; stars?: string | null; poster_url?: string | null; duration?: string | null; genres: string[]; seasons: Season[]; dubs: { subject_id: string; language: string; label: string }[] };
type Stream = { index: number; filename: string; quality?: string | null; codec?: string | null; language?: string | null; size_bytes?: number | null; sources: string[] };
const providerLabel = (p: string) => ({ moviebox: 'MovieBox', fourkhdhub: '4KHDHub', dramachi: 'Dramachi', bdix_circleftp: 'CircleFTP', bdix_dhakaflix: 'DhakaFlix' } as Record<string,string>)[p] || p;
const prettySize = (n?: number | null) => n ? n > 1024 ** 3 ? (n / 1024 ** 3).toFixed(2) + ' GB' : (n / 1024 ** 2).toFixed(0) + ' MB' : 'Size unknown';

export default function App() {
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState('moviebox');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [results, setResults] = useState<SearchItem[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const [active, setActive] = useState<MediaDetails | null>(null);
  const [activeSource, setActiveSource] = useState<ProviderSource | null>(null);
  const [streams, setStreams] = useState<Stream[]>([]);
  const [detailBusy, setDetailBusy] = useState(false);
  const [streamBusy, setStreamBusy] = useState(false);
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [playbackBusy, setPlaybackBusy] = useState(false);
  const [playbackUrl, setPlaybackUrl] = useState('');
  const [playbackNotice, setPlaybackNotice] = useState('');

  async function search(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!query.trim()) return;
    setBusy(true); setMessage(''); setFailed(false); setResults([]); setActive(null); setStreams([]); setPlaybackUrl(''); setPlaybackNotice('');
    try {
      const r = await fetch('/api/search?q=' + encodeURIComponent(query.trim()) + '&provider=' + encodeURIComponent(provider));
      const d: SearchPayload = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.message || 'Search service unavailable');
      setResults(d.results || []); setChecked(d.providers_checked || []);
      setMessage(d.results?.length ? `Found ${d.results.length} matching titles.` : 'No titles found. Try another search.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not reach search service.');
      setFailed(true);
    } finally { setBusy(false); }
  }

  async function openTitle(item: SearchItem) {
    setDetailBusy(true); setStreamBusy(false); setActive(null); setStreams([]); setMessage('Checking available providers…');
    for (const source of item.sources) {
      try {
        const r = await fetch('/api/details?provider=' + encodeURIComponent(source.provider) + '&id=' + encodeURIComponent(source.value));
        const d = await r.json();
        if (r.ok && d?.title) {
          setActive(d as MediaDetails); setActiveSource(source);
          const firstSeason = d.seasons?.[0];
          const firstEpisode = firstSeason?.episodes?.[0];
          const s = firstEpisode?.season ?? firstSeason?.number ?? 0;
          const ep = firstEpisode?.number ?? 0;
          setSeason(s || 1); setEpisode(ep || 1);
          setMessage('Details loaded from ' + providerLabel(source.provider) + '.');
          setDetailBusy(false);
          if (String(d.media_type).toLowerCase() === 'movie' || !d.seasons?.length) await loadStreams(source, 0, 0);
          else if (s && ep) await loadStreams(source, s, ep);
          return;
        }
      } catch { /* automatically try the next provider */ }
    }
    setMessage('No provider returned usable details for this title. Try another result.');
    setFailed(true); setDetailBusy(false);
  }

  async function loadStreams(source: ProviderSource, s: number, ep: number) {
    setStreamBusy(true); setStreams([]); setPlaybackUrl(''); setPlaybackNotice('');
    try {
      const url = '/api/streams?provider=' + encodeURIComponent(source.provider) + '&id=' + encodeURIComponent(source.value) + '&season=' + s + '&episode=' + ep;
      const r = await fetch(url); const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.message || 'Stream discovery failed');
      setStreams(d.streams || []);
      setMessage(d.streams?.length ? `Discovered ${d.streams.length} release options.` : 'No playable releases were returned for this episode.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not discover streams.');
      setFailed(true);
    } finally { setStreamBusy(false); }
  }

  async function playRelease(stream: Stream) {
    if (!activeSource) return;
    setPlaybackBusy(true);
    setPlaybackUrl('');
    setPlaybackNotice('Preparing the selected release through the secure playback proxy…');
    try {
      const params = new URLSearchParams({
        provider: activeSource.provider,
        id: activeSource.value,
        index: String(stream.index),
        season: String(active?.media_type === 'series' ? season : 0),
        episode: String(active?.media_type === 'series' ? episode : 0),
      });
      setPlaybackUrl('/api/stream?' + params.toString());
      setPlaybackNotice('Opening ' + (stream.quality || 'selected') + ' through the secure playback proxy…');
    } finally {
      setPlaybackBusy(false);
    }
  }

  const chosenSeason = active?.seasons?.find(s => s.number === season);
  return <main className="shell">
    <header><a className="brand" href="/"><i><Clapperboard size={19}/></i>moviebox<span>.</span><b>WEB</b></a><div className="right"><label><i/> ENGINE CONNECTED VIA API</label><a href="https://github.com/tanees-ahmad-10/MovieBox-Tui-Web">GitHub ↗</a></div></header>
    <section className="hero"><div className="eyebrow"><Sparkles size={13}/> YOUR NEXT WATCH STARTS HERE</div><h1>Find something<br/><em>worth watching.</em></h1><p>Search real movie and TV catalogs through the MovieBox engine. Provider selection and fallback happen automatically.</p>
      <form onSubmit={search}><Search size={20}/><select className="providerSelect" value={provider} onChange={e=>setProvider(e.target.value)} aria-label="Search provider"><option value="moviebox">MovieBox</option><option value="fourkhdhub">4KHDHub</option><option value="dramachi">Dramachi</option><option value="bdix_circleftp">CircleFTP</option><option value="bdix_dhakaflix">DhakaFlix</option></select><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search movies, series, anime..." aria-label="Search"/>{query&&<button type="button" className="clear" onClick={()=>{setQuery('');setMessage('');setResults([])}}><X size={17}/></button>}<button className="submit" disabled={!query.trim()||busy}>{busy?<LoaderCircle className="spin"/>:<>Search <ArrowRight size={16}/></>}</button></form>
      {message&&<div className={failed?'error':'notice'}>{message}</div>}<small className="hint"><Command size={13}/> Search one provider at a time. Choose your source before searching.</small>
    </section>
    {results.length > 0 && <section className="resultsSection"><div className="sectionHead"><div><div className="kicker">LIVE ENGINE RESULTS</div><h2>Search results</h2></div><small>{checked.length} providers checked</small></div><div className="resultGrid">{results.map((item,i)=><button className="resultCard" key={item.title + i} onClick={()=>openTitle(item)}><div className="poster">{item.poster_url?<img src={item.poster_url} alt="" loading="lazy"/>:<Film size={30}/>}<span>{item.media_type.toLowerCase() === 'series' ? 'SERIES' : 'MOVIE'}</span></div><div className="resultInfo"><strong>{item.title}</strong><small>{item.year || 'Year unknown'} · {item.sources.length} source{item.sources.length===1?'':'s'}</small></div></button>)}</div></section>}
    {(detailBusy || active) && <section className="detailPanel"><button className="backButton" onClick={()=>{setActive(null);setStreams([])}}><ChevronLeft size={15}/> Back to results</button>
      {detailBusy ? <div className="loadingState"><LoaderCircle className="spin"/> Loading media details…</div> : active && <div className="detailLayout"><div className="detailPoster">{active.poster_url && <img src={active.poster_url} alt=""/>}</div><div className="detailContent"><div className="kicker">MEDIA DETAILS · {activeSource ? providerLabel(activeSource.provider) : 'AUTO'}</div><h2>{active.title}</h2><div className="meta">{active.year || 'Release year unavailable'} {active.duration && ' · ' + active.duration} {active.imdb_rating && <span><Star size={13}/> {active.imdb_rating}</span>}</div>{active.tagline && <p className="tagline">{active.tagline}</p>}<p className="description">{active.description || 'No description supplied by this provider.'}</p>{active.genres?.length>0&&<div className="chips">{active.genres.map(g=><span key={g}>{g}</span>)}</div>}{active.dubs?.length>0&&<p className="muted">Audio options: {active.dubs.map(d=>d.label || d.language).join(', ')}</p>}
        {active.seasons?.length>0 && <div className="episodePicker"><label>Season <select value={season} onChange={e=>{const s=Number(e.target.value);setSeason(s);const first=active.seasons.find(x=>x.number===s)?.episodes?.[0];if(first){setEpisode(first.number);if(activeSource)loadStreams(activeSource,s,first.number)}}}>{active.seasons.map(s=><option key={s.number} value={s.number}>{s.number}</option>)}</select></label><label>Episode <select value={episode} onChange={e=>{const ep=Number(e.target.value);setEpisode(ep);if(activeSource)loadStreams(activeSource,season,ep)}}>{(chosenSeason?.episodes||[]).map(ep=><option key={ep.number} value={ep.number}>{ep.number}{ep.title?' · '+ep.title:''}</option>)}</select></label></div>}
        <div className="releaseHead"><strong>Available releases</strong><small>{streamBusy?'Discovering…':streams.length+' found'}</small></div>{streamBusy?<div className="loadingState"><LoaderCircle className="spin"/> Discovering releases…</div>:streams.length>0?<div className="releaseList">{streams.map(s=><div className="release" key={s.index}><div><strong>{s.quality || 'Quality unknown'}</strong><small>{s.filename}</small><small>{s.language || 'Audio unknown'} · {s.codec || 'Codec unknown'} · {prettySize(s.size_bytes)}</small></div><span>{s.sources.join(', ') || 'Source discovered'}</span><button className="playRelease" onClick={()=>playRelease(s)} disabled={playbackBusy}>{playbackBusy?<LoaderCircle className="spin" size={15}/>:<Play size={15}/>} Play</button></div>)}</div>:<p className="muted">Choose an episode or wait for release discovery.</p>}
        {playbackNotice && <div className="playerNotice"><Play size={16}/><span>{playbackNotice}</span></div>}{playbackUrl && <div className="browserPlayer"><video controls playsInline preload="metadata" src={playbackUrl} onCanPlay={() => setPlaybackNotice('Stream is ready to play.')} onPlaying={() => setPlaybackNotice('Playing through the secure MovieBox proxy.')} onError={() => setPlaybackNotice('Playback failed. The source may require an unsupported format or the provider may have rejected the request. Try another release.')} >Your browser does not support this video format.</video></div>}
      </div></div>}
    </section>}
    <section className="workflow"><div className="kicker">AUTOMATIC SOURCE WORKFLOW</div><div className="steps"><div className="step active"><i>01</i><div><strong>Search</strong><small>Live providers</small></div></div><div className="line"/><div className="step"><i>02</i><div><strong>Resolve</strong><small>Automatic fallback</small></div></div><div className="line"/><div className="step"><i>03</i><div><strong>Customize</strong><small>Audio & subtitles</small></div></div><div className="line"/><div className="step"><i><Play size={12}/></i><div><strong>Play or save</strong><small>In browser</small></div></div></div></section>
    <section className="cards"><article><i className="play"><Play size={18} fill="currentColor"/></i><div><strong>Watch your way</strong><p>Automatic provider fallback and release discovery, with secure browser streaming with upstream request headers and range support.</p></div><label>PLAYER</label></article><article><i className="download"><Download size={18}/></i><div><strong>Keep it offline</strong><p>Download integration will use the engine's real release and download pipeline.</p></div><label>DOWNLOAD</label></article></section>
    {!results.length&&!active&&<section className="empty"><div className="art"><i><Film size={29}/></i><b>✦</b></div><strong>Your watchlist begins with a search</strong><p>Search results will appear here from the connected MovieBox-TUI providers.</p></section>}
    <footer><strong><Clapperboard size={14}/> moviebox<span>.</span></strong><small><ShieldCheck size={13}/> Use only media sources and content you are authorized to access.</small><label>WEB · ENGINE INTEGRATION</label></footer>
  </main>;
}
