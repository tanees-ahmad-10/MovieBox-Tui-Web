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
  return <main className="appShell">
    <header className="topbar">
      <a className="brand" href="/"><span className="brandMark"><Clapperboard size={21}/></span><span>moviebox<span className="brandDot">.</span></span></a>
      <nav className="mainNav"><a className="navActive" href="#home">Home</a><a href="#browse">Discover</a><a href="#results">Movies & Series</a></nav>
      <div className="topActions"><span className="engineStatus"><i/> ENGINE ONLINE</span><a className="githubLink" href="https://github.com/tanees-ahmad-10/MovieBox-Tui-Web">GitHub ↗</a></div>
    </header>

    <section className="heroStage" id="home">
      <div className="heroBackdrop"><div className="heroGlow"/></div>
      <div className="heroContent">
        <div className="heroEyebrow"><Sparkles size={14}/> YOUR PERSONAL CINEMA</div>
        <h1>Stories worth<br/><em>staying in for.</em></h1>
        <p>Discover movies, binge-worthy series, and hidden gems from your connected MovieBox sources.</p>
        <form className="searchBar" onSubmit={search}>
          <Search size={20}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="What do you want to watch?" aria-label="Search movies and series"/>
          {query&&<button type="button" className="clear" onClick={()=>{setQuery('');setMessage('');setResults([])}}><X size={17}/></button>}
          <select className="providerSelect" value={provider} onChange={e=>setProvider(e.target.value)} aria-label="Search provider"><option value="moviebox">MovieBox</option><option value="fourkhdhub">4KHDHub</option><option value="dramachi">Dramachi</option><option value="bdix_circleftp">CircleFTP</option><option value="bdix_dhakaflix">DhakaFlix</option></select>
          <button className="submit" disabled={!query.trim()||busy}>{busy?<LoaderCircle className="spin"/>:<>Explore <ArrowRight size={16}/></>}</button>
        </form>
        <div className="heroFootnote"><span><ShieldCheck size={13}/> Connected to the MovieBox engine</span><span>Choose a source · Search · Discover</span></div>
        {message&&<div className={failed?'error':'notice'}>{message}</div>}
      </div>
      <div className="heroBottomFade"/>
      <div className="heroSideNote">A BETTER WAY TO FIND YOUR NEXT WATCH</div>
    </section>

    <div className="contentWrap" id="browse">
      {results.length > 0 ? <section className="catalogSection" id="results">
        <div className="sectionHead"><div><div className="kicker">PICK UP WHERE CURIOSITY LEADS</div><h2>Search results <span>{results.length}</span></h2></div><small>{checked.length} source checked</small></div>
        <div className="resultGrid">{results.map((item,i)=><button className="resultCard" key={item.title + i} onClick={()=>openTitle(item)}>
          <div className="poster">{item.poster_url?<img src={item.poster_url} alt="" loading="lazy"/>:<div className="posterFallback"><Film size={30}/></div>}<span>{item.media_type.toLowerCase() === 'series' ? 'SERIES' : 'MOVIE'}</span><div className="posterHover"><i><Play size={20} fill="currentColor"/></i><small>VIEW DETAILS</small></div></div>
          <div className="resultInfo"><strong>{item.title}</strong><small>{item.year || 'Year unknown'} <b>·</b> {item.media_type.toLowerCase() === 'series' ? 'Series' : 'Movie'}</small></div>
        </button>)}</div>
      </section> : <section className="welcomeShelf">
        <div className="shelfHeading"><div><div className="kicker">MADE FOR MOVIE NIGHTS</div><h2>What are you in the mood for?</h2></div><span className="shelfCount">01 / DISCOVER</span></div>
        <div className="moodTiles"><div className="moodTile moodOne"><span>01</span><strong>Big-screen<br/>adventures</strong><small>Movies that move you</small><Film/></div><div className="moodTile moodTwo"><span>02</span><strong>One more<br/>episode</strong><small>Series worth the marathon</small><Play/></div><div className="moodTile moodThree"><span>03</span><strong>Find your<br/>next favourite</strong><small>Search across your sources</small><Sparkles/></div></div>
        <div className="emptyPrompt"><div className="emptyIcon"><Search size={18}/></div><div><strong>Your next favourite is one search away.</strong><p>Search a title above to see live results from your selected provider.</p></div><span>LET'S GO <ArrowRight size={14}/></span></div>
      </section>}

      {(detailBusy || active) && <section className="detailPanel"><button className="backButton" onClick={()=>{setActive(null);setStreams([])}}><ChevronLeft size={15}/> Back to results</button>
        {detailBusy ? <div className="loadingState"><LoaderCircle className="spin"/> Loading media details…</div> : active && <div className="detailLayout"><div className="detailPoster">{active.poster_url && <img src={active.poster_url} alt=""/>}</div><div className="detailContent"><div className="kicker">MEDIA DETAILS · {activeSource ? providerLabel(activeSource.provider) : 'SOURCE'}</div><h2>{active.title}</h2><div className="meta">{active.year || 'Release year unavailable'} {active.duration && ' · ' + active.duration} {active.imdb_rating && <span><Star size={13}/> {active.imdb_rating}</span>}</div>{active.tagline && <p className="tagline">{active.tagline}</p>}<p className="description">{active.description || 'No description supplied by this provider.'}</p>{active.genres?.length>0&&<div className="chips">{active.genres.map(g=><span key={g}>{g}</span>)}</div>}{active.dubs?.length>0&&<p className="muted">Audio options: {active.dubs.map(d=>d.label || d.language).join(', ')}</p>}
          {active.seasons?.length>0 && <div className="episodePicker"><label>Season <select value={season} onChange={e=>{const s=Number(e.target.value);setSeason(s);const first=active.seasons.find(x=>x.number===s)?.episodes?.[0];if(first){setEpisode(first.number);if(activeSource)loadStreams(activeSource,s,first.number)}}}>{active.seasons.map(s=><option key={s.number} value={s.number}>{s.number}</option>)}</select></label><label>Episode <select value={episode} onChange={e=>{const ep=Number(e.target.value);setEpisode(ep);if(activeSource)loadStreams(activeSource,season,ep)}}>{(chosenSeason?.episodes||[]).map(ep=><option key={ep.number} value={ep.number}>{ep.number}{ep.title?' · '+ep.title:''}</option>)}</select></label></div>}
          <div className="releaseHead"><strong>Available releases</strong><small>{streamBusy?'Discovering…':streams.length+' found'}</small></div>{streamBusy?<div className="loadingState"><LoaderCircle className="spin"/> Discovering releases…</div>:streams.length>0?<div className="releaseList">{streams.map(s=><div className="release" key={s.index}><div><strong>{s.quality || 'Quality unknown'}</strong><small>{s.filename}</small><small>{s.language || 'Audio unknown'} · {s.codec || 'Codec unknown'} · {prettySize(s.size_bytes)}</small></div><span>{s.sources.join(', ') || 'Source discovered'}</span><button className="playRelease" onClick={()=>playRelease(s)} disabled={playbackBusy}>{playbackBusy?<LoaderCircle className="spin" size={15}/>:<Play size={15}/>} Play</button></div>)}</div>:<p className="muted">Choose an episode or wait for release discovery.</p>}
          {playbackNotice && <div className="playerNotice"><Play size={16}/><span>{playbackNotice}</span></div>}{playbackUrl && <div className="browserPlayer"><video controls playsInline preload="metadata" src={playbackUrl} onCanPlay={() => setPlaybackNotice('Stream is ready to play.')} onPlaying={() => setPlaybackNotice('Playing through the secure MovieBox proxy.')} onError={() => setPlaybackNotice('Playback failed. The source may require an unsupported format or the provider may have rejected the request. Try another release.')}>Your browser does not support this video format.</video></div>}
        </div></div>}
      </section>}
    </div>
    <footer className="siteFooter"><a className="brand footerBrand" href="/"><span className="brandMark"><Clapperboard size={17}/></span><span>moviebox<span className="brandDot">.</span></span></a><small><ShieldCheck size={13}/> Use only media sources and content you are authorized to access.</small><label>DISCOVER SOMETHING GREAT.</label></footer>
  </main>;
}
