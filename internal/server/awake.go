package server

import (
	"encoding/json"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"sync"
	"time"
)

// Awake keeps the computer from sleeping while autopilot plays. It runs the system's own tool for that:
// caffeinate on macOS, systemd-inhibit on Linux. Both stop by themselves when VibeDJ exits.
// On Windows, and where neither is found, it does nothing; the README says which settings to change.
type Awake struct {
	mu  sync.Mutex
	cmd *exec.Cmd
}

func awakeCommand() *exec.Cmd {
	pid := strconv.Itoa(os.Getpid())
	switch runtime.GOOS {
	case "darwin":
		if p, err := exec.LookPath("caffeinate"); err == nil {
			return exec.Command(p, "-dims", "-w", pid)
		}
	case "linux":
		if p, err := exec.LookPath("systemd-inhibit"); err == nil {
			return exec.Command(p, "--what=idle:sleep", "--who=VibeDJ", "--why=Autopilot is playing a set", "--mode=block", "tail", "--pid="+pid, "-f", "/dev/null")
		}
	}
	return nil
}

// Set turns keeping awake on or off. It reports whether the computer is being kept awake.
func (a *Awake) Set(on bool) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if on && a.cmd == nil {
		c := awakeCommand()
		if c == nil || c.Start() != nil {
			return false
		}
		a.cmd = c
		go func() { _ = c.Wait() }()
	}
	if !on && a.cmd != nil {
		_ = a.cmd.Process.Kill()
		a.cmd = nil
	}
	return a.cmd != nil
}

// pilotState reads autopilot's state from what the console reports.
func pilotState(raw json.RawMessage) string {
	var b struct {
		Autopilot *struct {
			State string `json:"state"`
		} `json:"autopilot"`
	}
	if json.Unmarshal(raw, &b) != nil || b.Autopilot == nil {
		return "off"
	}
	return b.Autopilot.State
}

// watchAwake keeps the computer awake while the console says autopilot is on or paused, and lets it sleep again
// when autopilot stops or the console stops reporting for half a minute.
func (s *Server) watchAwake() {
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for range t.C {
		s.mu.Lock()
		on := s.state != nil && time.Since(s.stateAt) < 30*time.Second && pilotState(s.state) != "off"
		s.mu.Unlock()
		s.KeepAwake.Set(on)
	}
}
