// The website at chamodshehanka.github.io/vibedj. The Go binary leaves this page out.
import type { Metadata } from 'next';
import { asset, SITE, version } from '../lib/site';
import { PromptDemo } from '../ui/PromptDemo';
import { Card, Code, Install, Keyboard, Nav, Tilt } from '../ui/site';
import './site.css';

const title = 'VibeDJ: a DJ console you can prompt';
export const metadata: Metadata = {
  title: 'VibeDJ: a 3D DJ console you can prompt',
  description: 'A 3D DJ console for your own music folder. Mix with the keyboard, or type a vibe and let Claude, Gemini, OpenAI or Ollama plan the move on the beat. Also an MCP server for AI agents.',
  icons: { icon: [{ url: asset('favicon.svg'), type: 'image/svg+xml' }, { url: asset('favicon.ico'), sizes: '48x48' }], apple: asset('brand/apple-touch-icon.png') },
  openGraph: { type: 'website', url: SITE, title, description: 'A 3D DJ console you can prompt. Your songs, your keyboard, any AI.', images: [{ url: SITE + 'brand/social.png', width: 1280, height: 640 }] },
  twitter: { card: 'summary_large_image' },
};

const SAID = ['slow sunset blend into B', 'loop the last bar, then let it go', 'drop on my go', 'warm it up over 64 beats', 'swap the basses halfway', 'thin out deck A, then hit the drop', 'cool down, no hard cuts', 'shorten the loop until it bursts'];
/** Bars for the drop picture: a quiet build, then the drop. */
const WAVE = Array.from({ length: 56 }, (_, i) => (i < 30 ? 14 + ((i * 37) % 17) + i * 0.5 : 62 + ((i * 53) % 38)));

export default function Home() {
  const said = SAID.map((t) => <span key={t}>{t}</span>);
  return (
    <>
      <Nav>
        <a className="logo" href={asset('')}><img src={asset('favicon.svg')} alt="" width={30} height={30} /><span><span>Vibe</span><b>DJ</b></span></a>
        <nav><a href="#prompt">Prompts</a><a href="#features">Features</a><a href="#keys">Keys</a><a href="#install">Install</a><a className="gh" href="https://github.com/chamodshehanka/vibedj">GitHub</a></nav>
      </Nav>
      <div className="lights" aria-hidden="true"><i /><i /><b /></div>
      <main className="wrap">
        <div className="hero">
          <a className="pill" href="#new"><b>{`v${version}`}</b> is out: watch every AI move as it happens</a>
          <h1>A DJ console you can <em>prompt</em></h1>
          <p className="lead">Two decks, a mixer and your own music folder, in 3D in your browser. Mix with the keyboard, or say what you want and an AI plays it on the beat.</p>
          <div className="cta">
            <a className="btn main" href="#install"><span>Install VibeDJ</span></a>
            <a className="btn" href={asset('app/')}>Try it in your browser</a>
          </div>
          <Tilt><img src={asset('console.jpg')} width={1440} height={900} alt="The VibeDJ console: two decks with waveforms, hot cue pads and jog wheels, a mixer in the middle, a prompt box below, and a panel on the right showing an AI's plan on a beat timeline" /></Tilt>
        </div>
      </main>

      <div className="belt" aria-hidden="true"><div>{said}{SAID.map((t) => <span key={t + 2}>{t}</span>)}</div></div>

      <div className="wrap">
        <section id="prompt">
          <h2>Say it. Watch it land on the beat.</h2>
          <p className="sub">The AI answers with a timed plan. You see each step before it plays, and you can stop it or grab a knob back at any moment.</p>
          <PromptDemo />
        </section>

        <section id="features">
          <h2>What it does</h2>
          <div className="bento">
            <Card className="w2" color="#4285F4"><h3>A stage screen that keeps time</h3><p>Lasers, a tunnel, a crystal and a city move on the beat, build up before a drop and burst on it. Sri Lankan scenes too: Lotus Tower and the Nine Arch Bridge, elephants and peacocks, surfers at sunset, and a sushi bar. Pick scenes and put up messages from the console. They use no AI tokens.</p><img className="full" src={asset('visuals.jpg')} width={1280} height={720} loading="lazy" alt="Four stage visuals: laser beams, a neon tunnel, a glowing crystal in a cloud of particles, and a city of coloured blocks" /></Card>
            <Card color="var(--a)"><h3>Finds the drop</h3><p>Tempo, first beat and drops are found while you keep mixing, then saved, so the next load is instant.</p><div className="wave" aria-hidden="true">{WAVE.map((h, i) => <i key={i} className={i < 30 ? '' : 'hot'} style={{ height: h + '%' }} />)}</div></Card>
            <Card color="#34A853"><h3>The crowd picks</h3><p>People scan a QR code to vote and send reactions. The winning vibe becomes the next move.</p><div className="votes" aria-hidden="true"><span style={{ width: '46%' }}>Hype it up</span><span style={{ width: '30%' }}>Keep it chill</span><span className="win" style={{ width: '88%' }}>Drop it!</span><span style={{ width: '38%' }}>Next song</span></div></Card>
            <Card className="w2" color="#c35ee8"><h3>Runs from the terminal too</h3><p>See both decks, search songs, type a vibe and open a crowd vote without leaving your shell.</p><img src={asset('terminal.png')} width={993} height={648} loading="lazy" alt="The terminal screen: deck A playing with its tempo and beats left, deck B paused, the crossfader, and a crowd vote with live bars" /></Card>
            <Card className="w2" color="#14b8a6"><h3>Autopilot plays the whole night</h3><p>Write the event as a set: dinner, first dance, dancing. Autopilot mixes it on the beat, fades when tempos don't match, matches loudness, and says why it picked each song. Rehearse it in minutes before the night. If the room goes quiet, it starts the next song or the backup within seconds. Touch any control to take over.</p><div className="votes" aria-hidden="true"><span className="win" style={{ width: '92%' }}>Dancing · DJ 2 - Night Run · mix in 0:24</span><span style={{ width: '70%' }}>Next: close tempo, same key</span><span style={{ width: '54%' }}>Then: a little faster, to build</span></div></Card>
            <Card color="#FF6D01"><h3>A remote for the host</h3><p>The host scans a private QR code and gets big buttons: pause the music for a speech, next song, start the first dance, volume. The audience's vote link can't reach them.</p></Card>
            <Card color="var(--b)"><h3>Your music folder</h3><p>MP3, M4A, AAC, WAV, FLAC, OGG, Opus and AIFF, in subfolders too. Song audio never leaves your computer.</p></Card>
            <Card color="#e8504f"><h3>Headphone cue</h3><p>Hear the next song before the room does, split left and right on one pair with a DJ splitter cable.</p></Card>
            <Card color="#FBBC04"><h3>Tracks from a prompt</h3><p>Make instrumentals with Google Lyria before your set, using <code>vibedj generate</code>, then mix them live.</p></Card>
          </div>
        </section>

        <section id="new">
          <h2>{`New in v${version}`}</h2>
          <ul className="news">
            <li><b>A panel for every move.</b> It shows the AI thinking, the plan on a beat timeline, and a playhead moving through it. Cancel, Go, Stop and Try again are one press away.</li>
            <li><b>Messages where you can see them.</b> Song loads, votes, errors and a lost connection appear beside the decks, never on top of them.</li>
            <li><b>Faster Gemini.</b> VibeDJ asks it for a quick answer, so newer models don't run past the time limit.</li>
            <li><b>Prompt history.</b> Press the up arrow in the prompt box for what you asked before. Drop a song file on the half of the console where you want it.</li>
          </ul>
          <p className="note">The full list is in the <a href="https://github.com/chamodshehanka/vibedj/blob/main/CHANGELOG.md">changelog</a>.</p>
        </section>

        <section id="keys">
          <h2>Play it like an instrument</h2>
          <p className="sub">Hold EQ, filter, volume and the crossfader together. Keys go by their position, so any layout works.</p>
          <Keyboard />
          <details><summary>All keys as a table</summary>
      <table><tbody>
      <tr><th></th><th>Deck A</th><th>Deck B</th></tr>
      <tr><td>Cue, Play</td><td><kbd>Z</kbd> <kbd>X</kbd></td><td><kbd>N</kbd> <kbd>M</kbd></td></tr>
      <tr><td>Sync, Loop</td><td><kbd>C</kbd> <kbd>V</kbd></td><td><kbd>,</kbd> <kbd>.</kbd></td></tr>
      <tr><td>Hot cues 1 to 4</td><td><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd></td><td><kbd>7</kbd> <kbd>8</kbd> <kbd>9</kbd> <kbd>0</kbd></td></tr>
      <tr><td>High, Mid, Low</td><td><kbd>Q</kbd><kbd>A</kbd> <kbd>W</kbd><kbd>S</kbd> <kbd>E</kbd><kbd>D</kbd></td><td><kbd>U</kbd><kbd>J</kbd> <kbd>I</kbd><kbd>K</kbd> <kbd>O</kbd><kbd>L</kbd></td></tr>
      <tr><td>Filter, Volume</td><td><kbd>R</kbd><kbd>F</kbd> <kbd>T</kbd><kbd>G</kbd></td><td><kbd>P</kbd><kbd>;</kbd> <kbd>Y</kbd><kbd>H</kbd></td></tr>
      <tr><td>Mixer</td><td colSpan={2}>Crossfader <kbd>←</kbd> <kbd>→</kbd>, <kbd>Space</kbd> Go, <kbd>Esc</kbd> stop, <kbd>Enter</kbd> auto mix, <kbd>Shift</kbd>+<kbd>Enter</kbd> autopilot, <kbd>B</kbd> prompt, <kbd>{"\\"}</kbd> library</td></tr>
      </tbody></table>
          </details>
        </section>

        <section id="install">
          <h2>Install</h2>
          <Install version={version} />
          <p className="note">VibeDJ plays the songs in your Music folder and opens the console at http://localhost:4242. Choose another folder, an AI and a theme with <code>vibedj setup</code>. If a Mac blocks a file you downloaded in the browser, run <code>xattr -d com.apple.quarantine ./vibedj</code> once. Songs from Apple Music, Spotify or YouTube won't play, because they are locked.</p>
          <h3>Already installed?</h3>
          <Code copy="vibedj update">vibedj update</Code>
          <p className="note">Quit the running VibeDJ first. Your settings stay. Every version is on the <a href="https://github.com/chamodshehanka/vibedj/releases">Releases page</a>.</p>
        </section>

      <section id="ai">
      <h2>Pick your AI</h2>
      <table><tbody>
      <tr><th>Provider</th><th>Set this before starting</th><th>Default model</th></tr>
      <tr><td>Claude</td><td><code>ANTHROPIC_API_KEY</code></td><td>claude-haiku-5-5</td></tr>
      <tr><td>Gemini</td><td><code>GEMINI_API_KEY</code></td><td>gemini-flash-latest</td></tr>
      <tr><td>OpenAI or compatible</td><td><code>OPENAI_API_KEY</code>, optionally <code>OPENAI_BASE_URL</code></td><td>gpt-5-mini</td></tr>
      <tr><td>Ollama</td><td>Nothing, just start Ollama</td><td>llama3.2</td></tr>
      </tbody></table>
      <p className="note">Keys are read from the environment and never saved. Song audio never leaves your computer: only a short text summary of the decks goes to the AI.</p>
      </section>
        <section id="mcp">
          <h2>Let an agent DJ</h2>
          <p className="sub">VibeDJ is also an MCP server. An agent can read the decks, search your songs and send a whole timed move in one call, so it spends few tokens. It can also run autopilot: start a set, queue a song of it, or move to the next section.</p>
          <Code copy="claude mcp add vibedj -- vibedj mcp"><span className="c"># Claude Code</span>{'\nclaude mcp add vibedj -- vibedj mcp'}</Code>
          <Code copy={'{ "mcpServers": { "vibedj": { "command": "vibedj", "args": ["mcp"] } } }'}><span className="c"># Claude Desktop, Antigravity (~/.gemini/config/mcp_config.json), Cursor (~/.cursor/mcp.json)</span>{'\n{ "mcpServers": { "vibedj": { "command": "vibedj", "args": ["mcp"] } } }'}</Code>
          <p className="note">Then ask: "Look at my library and play a 20 minute warm-up set, starting around 120 BPM."</p>
        </section>

        <footer>
          <span>MIT licensed. Made by <a href="https://github.com/chamodshehanka">Chamod Perera</a>.</span>
          <a href="https://github.com/chamodshehanka/vibedj">Source on GitHub</a>
        </footer>
      </div>
    </>
  );
}
