// The website at chamodshehanka.github.io/vibedj. The Go binary leaves this page out.
import type { Metadata } from 'next';
import { asset, SITE, version } from '../lib/site';
import './site.css';

const title = 'VibeDJ: a DJ console you can prompt';
export const metadata: Metadata = {
  title: 'VibeDJ: a 3D DJ console you can prompt',
  description: 'A 3D DJ console for your own music folder. Mix with the keyboard, or type a vibe and let Claude, Gemini, OpenAI or Ollama plan the move on the beat. Also an MCP server for AI agents.',
  icons: { icon: [{ url: asset('favicon.svg'), type: 'image/svg+xml' }, { url: asset('favicon.ico'), sizes: '48x48' }], apple: asset('brand/apple-touch-icon.png') },
  openGraph: { type: 'website', url: SITE, title, description: 'A 3D DJ console you can prompt. Your songs, your keyboard, any AI.', images: [{ url: SITE + 'brand/social.png', width: 1280, height: 640 }] },
  twitter: { card: 'summary_large_image' },
};

export default function Home() {
  return (
    <>
      <div className="wrap">
      <header>
      <a className="logo" href={asset("")}><img src={asset("favicon.svg")} alt="" width={34} height={34} /><span><span>Vibe</span><b>DJ</b></span></a>
      <nav><a href="#features">Features</a><a href="#install">Install</a><a href="#mcp">MCP</a><a className="gh" href="https://github.com/chamodshehanka/vibedj">GitHub</a></nav>
      </header>
      <div className="hero">
      <a className="pill" href="#new"><b>{`v${version}`}</b> is out: run your set from the terminal</a>
      <h1>A DJ console you can <em>prompt</em></h1>
      <p className="lead">Two decks, a mixer and your own music folder, in 3D in your browser. Mix with the keyboard, or type "slow sunset blend into B" and an AI plans the move and plays it on the beat.</p>
      <div className="cta">
      <a className="btn main" href="#install">{`Download v${version}`}</a>
      <a className="btn" href={asset("app/")}>Try the console in your browser</a>
      </div>
      <div className="shot"><img src={asset("console.jpg")} width={1280} height={800} alt="The VibeDJ console: two decks with waveforms, hot cue pads and jog wheels, a mixer in the middle, and a prompt box at the bottom" /></div>
      </div>
      <section id="features">
      <h2>What it does</h2>
      <div className="grid">
      <div className="card"><h3><span className="dot" style={{ background: "var(--a)" }}></span>Your music folder</h3><p>MP3, M4A, AAC, WAV, FLAC, OGG, Opus and AIFF, in subfolders too. Search the library and load onto either deck.</p></div>
      <div className="card"><h3><span className="dot" style={{ background: "var(--b)" }}></span>Prompt the vibe</h3><p>Describe the move in plain words. The AI sends a timed plan, and the console fires it on the beat, or waits for you to press Go.</p></div>
      <div className="card"><h3><span className="dot" style={{ background: "#3fc56b" }}></span>Any AI</h3><p>Claude, Gemini, OpenAI or any OpenAI-compatible service, or Ollama fully offline. About 2,000 tokens a prompt.</p></div>
      <div className="card"><h3><span className="dot" style={{ background: "#e4c23b" }}></span>Many keys at once</h3><p>Hold EQ, filter, volume and the crossfader together. Keys follow their physical position on any keyboard layout.</p></div>
      <div className="card"><h3><span className="dot" style={{ background: "#c35ee8" }}></span>Finds the drop</h3><p>BPM, first beat and drops are detected in the background while you keep mixing, then saved so the next load is instant.</p></div>
      <div className="card"><h3><span className="dot" style={{ background: "#e8504f" }}></span>Headphone cue</h3><p>Preview the next song before the crowd hears it, on a second output or split left and right on one pair.</p></div>
      <div className="card"><h3><span className="dot" style={{ background: "#4285F4" }}></span>Stage screen and themes</h3><p>A projector view that moves on the beat, with prompt tiles, messages and a countdown. DevFest themes built in, or bring your own logo.</p></div>
      <div className="card"><h3><span className="dot" style={{ background: "#34A853" }}></span>Crowd voting</h3><p>The audience scans a QR code, votes for the next vibe and sends emoji reactions. The winning vibe becomes one AI move.</p></div>
      <div className="card"><h3><span className="dot" style={{ background: "#FBBC04" }}></span>AI tracks with Lyria</h3><p>Make instrumental tracks from a prompt before your set with vibedj generate, then mix them live.</p></div>
      </div>
      </section>
      <section id="new">
      <h2>{`New in v${version}: a live terminal screen`}</h2>
      <div className="new">
      <figure><img src={asset("terminal.png")} width={993} height={648} loading="lazy" alt="The terminal screen: deck A playing with its tempo and beats left, deck B paused, the crossfader, a crowd vote with live bars, and the keys along the bottom" />
      <figcaption><b>Terminal screen.</b> See both decks, search and load songs, type a vibe, open a crowd vote and show its QR code, without leaving the terminal. Built with <a href="https://charm.land">Charm</a>.</figcaption></figure>
      <figure><img src={asset("visuals.jpg")} width={1280} height={720} loading="lazy" alt="Four stage visuals: laser beams, a neon tunnel, a glowing crystal in a cloud of particles, and a city of coloured blocks" />
      <figcaption><b>Stage visuals.</b> Press Stage screen in the console, drag the window to the projector and press F. Lasers, a tunnel, a crystal and a city move on the beat, build up before a drop and burst on it, with no AI tokens. Keys 1 to 4 pick one.</figcaption></figure>
      
      </div>
      <p className="note">Also new: <code>vibedj setup</code> chooses your music, AI and theme step by step, and VibeDJ now tells you when another version is still running. Updating from 0.4 or older? Quit the running VibeDJ first, then run <code>vibedj update</code>. See the <a href="https://github.com/chamodshehanka/vibedj/blob/main/CHANGELOG.md">changelog</a>.</p>
      </section>
      <section id="install">
      <h2>Install</h2>
      <div className="steps">
      <div>
      <h3>With Go</h3>
      <pre>{"go install github.com/chamodshehanka/vibedj/cmd/vibedj@latest\nvibedj --music ~/Music/DJ"}</pre>
      </div>
      <div>
      <h3>{`Or download v${version}`}</h3>
      <pre><span className="c">{"# macOS with an Intel chip; pick yours below"}</span>{"\ncurl -LO https://github.com/chamodshehanka/vibedj/releases/download/v__VERSION__/vibedj___VERSION___darwin_amd64.tar.gz\ntar xzf vibedj___VERSION___darwin_amd64.tar.gz vibedj\n./vibedj --music ~/Music/DJ".replaceAll('__VERSION__', version)}</pre>
      </div>
      </div>
      <div className="dl">
      <a href={`https://github.com/chamodshehanka/vibedj/releases/download/v${version}/vibedj_${version}_darwin_arm64.tar.gz`}>macOS, Apple silicon<small>M1 and later</small></a>
      <a href={`https://github.com/chamodshehanka/vibedj/releases/download/v${version}/vibedj_${version}_darwin_amd64.tar.gz`}>macOS, Intel<small>Older Macs</small></a>
      <a href={`https://github.com/chamodshehanka/vibedj/releases/download/v${version}/vibedj_${version}_windows_amd64.zip`}>Windows<small>64-bit</small></a>
      <a href={`https://github.com/chamodshehanka/vibedj/releases/download/v${version}/vibedj_${version}_linux_amd64.tar.gz`}>Linux<small>x86-64; arm64 on the <span style={{ textDecoration: "underline" }}>Releases page</span></small></a>
      </div>
      <h3>Already installed?</h3>
      <pre>{"vibedj version --check   "}<span className="c">{"# is there a newer version?"}</span>{"\nvibedj update            "}<span className="c">{"# install it in place, settings kept"}</span></pre>
      <p className="note">Coming from 0.2.0, which has no update command? Download once with the links above, or run <code>go install github.com/chamodshehanka/vibedj/cmd/vibedj@latest</code>. A Mac may block a binary downloaded in the browser once: run <code>xattr -d com.apple.quarantine ./vibedj</code>. Every version is on the <a href="https://github.com/chamodshehanka/vibedj/releases">Releases page</a>.</p>
      <p className="note">The console opens at http://localhost:4242. Save your folder with <code>vibedj config set music ~/Music/DJ</code>. Songs from Apple Music, Spotify or YouTube won't play, because they are locked.</p>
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
      <p className="note" style={{ fontSize: "17px" }}>VibeDJ is also an MCP server. Agents get <code>get_state</code>, <code>list_songs</code>, <code>load_song</code>, <code>run_plan</code>, <code>go</code>, <code>stop</code> and <code>auto_mix</code>. One <code>run_plan</code> call sends a whole timed move, so agents spend few tokens.</p>
      <pre><span className="c">{"# Claude Code"}</span>{"\nclaude mcp add vibedj -- vibedj mcp\n\n"}<span className="c">{"# Claude Desktop, Antigravity (~/.gemini/config/mcp_config.json), Cursor (~/.cursor/mcp.json)"}</span>{"\n{ \"mcpServers\": { \"vibedj\": { \"command\": \"vibedj\", \"args\": [\"mcp\"] } } }"}</pre>
      <p className="note">Then ask: "Look at my library and play a 20 minute warm-up set, starting around 120 BPM."</p>
      </section>
      <section id="keys">
      <h2>Keys</h2>
      <table><tbody>
      <tr><th></th><th>Deck A</th><th>Deck B</th></tr>
      <tr><td>Cue, Play</td><td><kbd>Z</kbd> <kbd>X</kbd></td><td><kbd>N</kbd> <kbd>M</kbd></td></tr>
      <tr><td>Sync, Loop</td><td><kbd>C</kbd> <kbd>V</kbd></td><td><kbd>,</kbd> <kbd>.</kbd></td></tr>
      <tr><td>Hot cues 1 to 4</td><td><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd></td><td><kbd>7</kbd> <kbd>8</kbd> <kbd>9</kbd> <kbd>0</kbd></td></tr>
      <tr><td>High, Mid, Low</td><td><kbd>Q</kbd><kbd>A</kbd> <kbd>W</kbd><kbd>S</kbd> <kbd>E</kbd><kbd>D</kbd></td><td><kbd>U</kbd><kbd>J</kbd> <kbd>I</kbd><kbd>K</kbd> <kbd>O</kbd><kbd>L</kbd></td></tr>
      <tr><td>Filter, Volume</td><td><kbd>R</kbd><kbd>F</kbd> <kbd>T</kbd><kbd>G</kbd></td><td><kbd>P</kbd><kbd>;</kbd> <kbd>Y</kbd><kbd>H</kbd></td></tr>
      <tr><td>Mixer</td><td colSpan={2}>Crossfader <kbd>←</kbd> <kbd>→</kbd>, <kbd>Space</kbd> Go, <kbd>Esc</kbd> stop, <kbd>Enter</kbd> auto mix, <kbd>B</kbd> prompt, <kbd>{"\\"}</kbd> library</td></tr>
      </tbody></table>
      </section>
      <footer>
      <span>MIT licensed. Made by <a href="https://github.com/chamodshehanka">Chamod Perera</a>.</span>
      <a href="https://github.com/chamodshehanka/vibedj">Source on GitHub</a>
      </footer>
      </div>
    </>
  );
}
